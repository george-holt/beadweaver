#!/usr/bin/env node
'use strict';

/*
 * The explainer film's recorded voiceover, cut into the script's beats (bw-zdzd.8). The author read the whole
 * script in one take (Explainer.wav); this finds where each beat starts and stops in it, reports each beat's
 * recorded length against its window the way `npm run demo:narrate` reports the Kokoro clips, and writes one clip
 * per beat. The film speaks in the narrator's voice with the take's timing (scripts/demo/guide-read.js writes the
 * take's pauses into script.md as marks); these clips are for listening against it, and voicedBeats' 'voiceover'
 * source can still put the recording itself in the assembly (bw-zdzd.7) in place of the Kokoro clips.
 *
 * How beats are found: ffmpeg's silencedetect lists the pauses in the take; the 16 boundaries between 17 beats
 * are the long pauses that keep every beat's length in proportion to its Kokoro reference
 * (docs/demos/explainer/narration/manifest.json) at the take's own pace (chooseBoundaries). The Kokoro clips only
 * shape the guess; every reported time is the recording's own.
 *
 * The take is referenced in place, never copied into the repo: D:\OneDrive is the author's own copy and is
 * 50 MB. docs/demos/explainer/voiceover.json (tracked) holds the timings and the take's sha256; the clips go to
 * docs/demos/explainer/voiceover/ (gitignored), rebuilt from the take by rerunning this.
 *
 *   npm run demo:align-voiceover [-- --wav <path>] [--noise <dB>] [--min-pause <s>]
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const rec = require('../recorder');
const { parseBeats, loadManifest, timingReport, formatTimingReport, cacheKey, speechParts, DEFAULT_VOICE, ENGINE } = require('../run-narrate');

const DEMO_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer');
const DEFAULT_WAV = 'D:\\OneDrive\\Documents\\VoiceOver\\Explainer.wav';
/** The cold open's own Kokoro clip: its length is the reference for the read's first segment under --cold-open. */
const COLD_OPEN_REFERENCE = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'cold-open', 'narration', '01-cold-open.wav');
const DEFAULT_NOISE_DB = -35;
const DEFAULT_MIN_PAUSE = 0.25;
// Kept either side of a beat's speech when cutting its clip, inside the pause, so no breath-in or tail is clipped.
const CLIP_PAD_SECONDS = 0.15;
// How much a beat read faster or slower than the take's own pace costs, against the bonus for a longer pause.
const RATIO_WEIGHT = 5;
// A pause at least this long is listed in voiceover.json's detect.longPauses.
const LONG_PAUSE_SECONDS = 1.0;

/* ---------- silences ---------- */

/** ffmpeg silencedetect stderr -> [{ start, end }] in order; a silence still open at the end runs to `total`. */
function parseSilences(stderr, total) {
  const silences = [];
  let open = null;
  for (const line of stderr.split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) { open = Math.max(0, Number(s[1])); continue; }
    const e = /silence_end:\s*([\d.]+)/.exec(line);
    if (e && open != null) { silences.push({ start: open, end: Number(e[1]) }); open = null; }
  }
  if (open != null && total != null) silences.push({ start: open, end: total });
  return silences;
}

/**
 * Silences over a take `total` seconds long -> { speechStart, speechEnd, gaps }: where speech first starts and last
 * ends, and the pauses strictly inside that span (the candidates for a beat boundary).
 */
function speechSpan(silences, total) {
  let speechStart = 0;
  let speechEnd = total;
  const inner = [];
  for (const s of silences) {
    if (s.start <= 0.001) speechStart = s.end;
    else if (s.end >= total - 0.001) speechEnd = s.start;
    else inner.push(s);
  }
  return { speechStart, speechEnd, gaps: inner.filter((g) => g.start > speechStart && g.end < speechEnd) };
}

/**
 * The take's pauses, the reference (Kokoro) length of each beat and the take's speech span -> the gap index of each
 * of the n-1 boundaries, ascending. A dynamic program over (boundary, gap) minimising, summed over every beat,
 * RATIO_WEIGHT * ln(beat's recorded/reference ratio over the take's overall ratio)^2, minus ln(pause length /
 * shortest pause) per boundary: the reader pauses longest between beats, but a long pause inside a beat (a breath
 * before the last paragraph) loses to a shorter one that keeps both beats' pace near the take's own.
 */
function chooseBoundaries(gaps, durations, speechStart, speechEnd, { weight = RATIO_WEIGHT } = {}) {
  const k = durations.length - 1;
  const m = gaps.length;
  if (k <= 0) return [];
  if (m < k) throw new Error(`only ${m} pause(s) in the take for ${k} beat boundaries; lower --min-pause or raise --noise`);
  const pace = (speechEnd - speechStart) / durations.reduce((a, b) => a + b, 0);
  const shortest = Math.min(...gaps.map((g) => g.end - g.start));
  const beatCost = (beat, from, to) => {
    if (to <= from) return Infinity;
    const r = Math.log((to - from) / durations[beat] / pace);
    return weight * r * r;
  };
  const bonus = (g) => Math.log((gaps[g].end - gaps[g].start) / shortest);
  // best[b][g]: lowest cost of beats 0..b with boundary b (after beat b) at gap g; from[b][g]: the gap boundary b-1 used.
  const best = Array.from({ length: k }, () => new Array(m).fill(Infinity));
  const from = Array.from({ length: k }, () => new Array(m).fill(-1));
  for (let g = 0; g < m; g++) best[0][g] = beatCost(0, speechStart, gaps[g].start) - bonus(g);
  for (let b = 1; b < k; b++) {
    for (let g = b; g < m; g++) {
      for (let p = b - 1; p < g; p++) {
        const c = best[b - 1][p] + beatCost(b, gaps[p].end, gaps[g].start) - bonus(g);
        if (c < best[b][g]) { best[b][g] = c; from[b][g] = p; }
      }
    }
  }
  let g = -1;
  let total = Infinity;
  for (let j = 0; j < m; j++) {
    const c = best[k - 1][j] + beatCost(k, gaps[j].end, speechEnd);
    if (c < total) { total = c; g = j; }
  }
  const picks = new Array(k);
  for (let b = k - 1; b >= 0; b--) { picks[b] = g; g = from[b][g]; }
  return picks;
}

/** Beats, the take's span and the chosen boundary gaps -> each beat's { speechStart, speechEnd, duration } in the take. */
function beatSpans(beats, { speechStart, speechEnd, gaps }, picks) {
  return beats.map((b, i) => {
    const start = i === 0 ? speechStart : gaps[picks[i - 1]].end;
    const end = i === beats.length - 1 ? speechEnd : gaps[picks[i]].start;
    return { ...b, speechStart: round3(start), speechEnd: round3(end), duration: round3(end - start) };
  });
}

/**
 * Where to cut each beat's clip: its speech, padded by `pad` into the pauses either side, never past the middle
 * of a pause (so neighbouring clips never share audio) nor outside the take.
 */
function clipCuts(spans, total, pad = CLIP_PAD_SECONDS) {
  return spans.map((s, i) => {
    const floor = i === 0 ? 0 : (spans[i - 1].speechEnd + s.speechStart) / 2;
    const ceiling = i === spans.length - 1 ? total : (s.speechEnd + spans[i + 1].speechStart) / 2;
    return { cutStart: round3(Math.max(s.speechStart - pad, floor)), cutEnd: round3(Math.min(s.speechEnd + pad, ceiling)) };
  });
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/* ---------- the assembly's input (bw-zdzd.7) ---------- */

function clipFile(beat) {
  return `${String(beat.index).padStart(2, '0')}-${beat.slug}.wav`;
}

/**
 * sha256 of a beat's words: voiceover.json keeps one per beat, so a script edit after the take is caught. Its `(beat)`
 * marks are left out, since they are timing that `npm run demo:guide-read` writes from this very take.
 */
function textKey(text) {
  return crypto.createHash('sha256').update(text.replace(/\*?\(beat(?:\s+[^)]*)?\)\*?/gi, ' ').replace(/\s+/g, ' ').trim()).digest('hex');
}

/**
 * Seconds of a narration clip's own silence kept after its last word. The TTS clips end on ~0.5 s of silence and open on
 * ~0.3 s; with HARD_TAIL that made every hard cut about 1.1 s of silence, over gaps.js's 0.8 s bound (bw-jxua). Only the
 * trailing silence is trimmed, since a word's time inside the clip (cues, captions) is measured from its start.
 */
const KEEP_TRAILING = 0.1;
/** `beats` with each clip's duration cut back to its last word plus KEEP_TRAILING; `trails[file]` is the clip's trailing silence. */
function trimTrailing(beats, trails, keep = KEEP_TRAILING) {
  return beats.map((b) => {
    const cut = Math.max(0, (trails[b.file] ?? 0) - keep);
    return cut > 0 ? { ...b, duration: Math.round((b.duration - cut) * 1000) / 1000 } : b;
  });
}
/** Seconds of silence at the end of `file`, by ffmpeg's silencedetect (0 when it ends on speech). */
function trailingSilence(ffmpeg, file) {
  const r = spawnSync(ffmpeg, ['-nostats', '-hide_banner', '-i', file, '-vn', '-af', 'silencedetect=noise=-40dB:d=0.2', '-f', 'null', '-'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
  if (r.error) throw r.error;
  const total = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(r.stderr);
  if (!total) return 0;
  const length = Number(total[1]) * 3600 + Number(total[2]) * 60 + Number(total[3]);
  const starts = [...r.stderr.matchAll(/silence_start:\s*(-?[\d.]+)/g)];
  const ends = [...r.stderr.matchAll(/silence_end:\s*(-?[\d.]+)/g)];
  if (!starts.length) return 0;
  const lastStart = Math.max(0, Number(starts.at(-1)[1]));
  // A silence that runs to the end of the file: ffmpeg closes it at the file's length.
  const open = ends.length < starts.length || Number(ends.at(-1)[1]) >= length - 0.05;
  return open ? Math.max(0, length - lastStart) : 0;
}
/** `{ file: seconds }` of trailing silence for each of `beats`' clips in `dir`. */
function trailsOf(dir, beats) {
  const ffmpeg = rec.findTool('ffmpeg');
  if (!ffmpeg) throw new Error('ffmpeg not found: cannot trim the narration clips');
  return Object.fromEntries(beats.map((b) => [b.file, trailingSilence(ffmpeg, path.join(dir, b.file))]));
}

/**
 * The narration the assembly (bw-zdzd.7) mixes, in the shape Dale's assembler takes from its narratedBeats
 * (scripts/demo/dale/assemble.js): `{ narrationDir, beats }`, each beat parseBeats' own plus the `file` of its clip in
 * `narrationDir` and that clip's `duration`. `source: 'kokoro'` (the default, the author's call 2026-10-26) is the
 * narrator's voice in narration/, voiced from script.md with the take's pauses as marks (scripts/demo/guide-read.js);
 * `'voiceover'` is the author's recording itself, cut by this script into voiceover/. Either refuses clips that no
 * longer match script.md: a Kokoro clip rendered from other text, a recorded beat whose words changed after alignment.
 */
/** `kokoro` unless BW_NARRATION=voiceover puts the author's recording (voiceover/, npm run demo:align-voiceover) in the film. */
function narrationSource() {
  return process.env.BW_NARRATION || 'kokoro';
}

function voicedBeats(demoDir = DEMO_DIR, { source = narrationSource(), trimmed = false } = {}) {
  const parsed = parseBeats(fs.readFileSync(path.join(demoDir, 'script.md'), 'utf8'));
  const { beats } = parsed;
  if (source === 'kokoro') {
    const narrationDir = path.join(demoDir, 'narration');
    const manifest = loadManifest(narrationDir);
    const voice = parsed.voice ?? DEFAULT_VOICE;
    const voiced = beats.map((b) => {
      const file = clipFile(b);
      const entry = manifest[file];
      const key = cacheKey({ text: b.text, parts: speechParts(b.text), voice, engine: ENGINE });
      if (!entry || entry.key !== key || !fs.existsSync(path.join(narrationDir, file))) {
        throw new Error(`${file} is missing or stale against script.md; re-voice it with npm run demo:narrate -- explainer`);
      }
      return { ...b, file, duration: entry.duration };
    });
    return { narrationDir, beats: trimmed ? trimTrailing(voiced, trailsOf(narrationDir, voiced)) : voiced };
  }
  if (source !== 'voiceover') throw new Error(`unknown narration source "${source}" (voiceover or kokoro)`);
  const narrationDir = path.join(demoDir, 'voiceover');
  const alignmentFile = path.join(demoDir, 'voiceover.json');
  if (!fs.existsSync(alignmentFile)) throw new Error('no voiceover.json; run: npm run demo:align-voiceover');
  const aligned = JSON.parse(fs.readFileSync(alignmentFile, 'utf8')).beats;
  if (aligned.length !== beats.length) throw new Error(`voiceover.json has ${aligned.length} beat(s), script.md ${beats.length}; re-record or re-align`);
  return {
    narrationDir,
    beats: beats.map((b, i) => {
      const a = aligned[i];
      if (a.textKey !== textKey(b.text)) throw new Error(`beat ${b.index}'s text changed since the voiceover was aligned; re-record it or re-align`);
      if (!fs.existsSync(path.join(narrationDir, a.file))) throw new Error(`no voiceover clip ${a.file}; run: npm run demo:align-voiceover`);
      return { ...b, file: a.file, duration: round3(a.cutEnd - a.cutStart) };
    }),
  };
}

/** Seconds a stand-in narration spends per character of a beat's text (about 15 characters a second, a natural read). */
const STAND_IN_SECONDS_PER_CHAR = 1 / 15;

/**
 * The script's beats as `voicedBeats` shapes them, but with a duration estimated from each beat's text and no clip
 * behind it (bw-vbsy.5): for checking how the takes are wired to script.md -- every phrase a take acts on is in its
 * beat, in order; every take has its beats -- with no generated audio on disk. The film itself is cut from the real
 * clips (`voicedBeats`); a change to the product the take drives is caught by the takes' own checks, not by audio.
 */
function scriptBeats(demoDir = DEMO_DIR) {
  const { beats } = parseBeats(fs.readFileSync(path.join(demoDir, 'script.md'), 'utf8'));
  return {
    narrationDir: null,
    beats: beats.map((b) => {
      const parts = speechParts(b.text);
      const pauses = parts.reduce((n, p) => n + (typeof p === 'number' ? p : 0), 0);
      const chars = b.text.length;
      return { ...b, file: clipFile(b), duration: round3(chars * STAND_IN_SECONDS_PER_CHAR + pauses) };
    }),
  };
}

/* ---------- CLI ---------- */

function parseArgs(argv) {
  const args = { wav: DEFAULT_WAV, noise: DEFAULT_NOISE_DB, minPause: DEFAULT_MIN_PAUSE, coldOpen: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--wav') args.wav = argv[++i];
    else if (argv[i] === '--cold-open') args.coldOpen = true;
    else if (argv[i] === '--noise') args.noise = Number(argv[++i]);
    else if (argv[i] === '--min-pause') args.minPause = Number(argv[++i]);
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  return args;
}

function detectSilences(ffmpeg, wav, noise, minPause) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-i', wav, '-af', `silencedetect=noise=${noise}dB:d=${minPause}`, '-f', 'null', '-'],
    { encoding: 'utf8', maxBuffer: 1024 * 1024 * 64 });
  if (r.status !== 0) throw new Error(`ffmpeg silencedetect exited ${r.status}: ${(r.stderr || '').trim().slice(-400)}`);
  return r.stderr;
}

/** An audio file's length in seconds (recorder.probeMedia wants a video stream). */
function audioDuration(ffprobe, file) {
  return Number(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim());
}

function cutClip(ffmpeg, wav, out, cutStart, cutEnd) {
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-ss', String(cutStart), '-to', String(cutEnd), '-i', wav, '-c:a', 'pcm_s16le', out]);
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function main(argv, log = console.log, demoDir = DEMO_DIR, coldOpenReference = COLD_OPEN_REFERENCE) {
  const args = parseArgs(argv);
  if (!fs.existsSync(args.wav)) throw new Error(`no recording at ${args.wav}; pass --wav <path>`);
  const ffmpeg = rec.findTool('ffmpeg');
  const ffprobe = rec.findTool('ffprobe');
  if (!ffmpeg || !ffprobe) throw new Error('ffmpeg/ffprobe not found on PATH or at the WinGet Links location');

  const { beats } = parseBeats(fs.readFileSync(path.join(demoDir, 'script.md'), 'utf8'));
  const reference = voicedBeats(demoDir, { source: 'kokoro' }).beats.map((c) => c.duration);
  // --cold-open: the read starts with the cold open's own line (docs/demos/cold-open), which is not a beat of script.md.
  // It is cut as clip 00 and kept out of `beats`, so the 20 beats still line up with the script.
  const lead = args.coldOpen ? [{ index: 0, slug: 'cold-open', text: '' }] : [];
  if (lead.length) {
    if (!fs.existsSync(coldOpenReference)) throw new Error(`the cold open's narrator clip ${coldOpenReference} is the ruler for cutting your read; make it with: npm run demo:narrate -- cold-open`);
    reference.unshift(audioDuration(ffprobe, coldOpenReference));
  }
  const total = audioDuration(ffprobe, args.wav);
  const silences = parseSilences(detectSilences(ffmpeg, args.wav, args.noise, args.minPause), total);
  const span = speechSpan(silences, total);
  const picks = chooseBoundaries(span.gaps, reference, span.speechStart, span.speechEnd);
  const spans = beatSpans([...lead, ...beats], span, picks);
  const cuts = clipCuts(spans, total);

  const clipsDir = path.join(demoDir, 'voiceover');
  fs.mkdirSync(clipsDir, { recursive: true });
  const refOf = (i) => reference[i];
  const outAll = spans.map((s, i) => {
    const file = clipFile(s);
    cutClip(ffmpeg, args.wav, path.join(clipsDir, file), cuts[i].cutStart, cuts[i].cutEnd);
    return {
      index: s.index, slug: s.slug, file, textKey: textKey(s.text), start: s.start, end: s.end,
      speechStart: s.speechStart, speechEnd: s.speechEnd, duration: s.duration, ...cuts[i],
      pauseBefore: i === 0 ? null : round3(s.speechStart - spans[i - 1].speechEnd),
      kokoroDuration: refOf(i),
    };
  });
  const coldOpen = lead.length ? outAll[0] : undefined;
  const out = outAll.slice(lead.length);
  const alignment = {
    source: { path: args.wav, bytes: fs.statSync(args.wav).size, sha256: sha256File(args.wav), duration: round3(total) },
    detect: {
      noiseDb: args.noise, minPause: args.minPause, pauses: span.gaps.length,
      // The pauses long enough to be a beat boundary, so a misplaced one can be spotted (and pinned) by eye.
      longPauses: span.gaps.filter((g) => g.end - g.start >= LONG_PAUSE_SECONDS).map((g) => [round3(g.start), round3(g.end)]),
    },
    ...(coldOpen ? { coldOpen } : {}),
    beats: out,
  };
  fs.writeFileSync(path.join(demoDir, 'voiceover.json'), JSON.stringify(alignment, null, 2) + '\n');

  const rows = timingReport(out);
  log(`${path.basename(args.wav)}: ${round3(total)}s, ${span.gaps.length} pause(s) of ${args.minPause}s+ under ${args.noise}dB`);
  log('Timing report (recorded voiceover):');
  log(formatTimingReport(rows));
  const spoken = out.reduce((a, b) => a + b.duration, 0);
  log(`speech ${spoken.toFixed(1)}s across ${out.length} beat(s); ${rows.filter((r) => r.overrun).length} overrun(s); clips in ${clipsDir}`);
  return { alignment, rows };
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = {
  parseSilences, speechSpan, chooseBoundaries, beatSpans, clipCuts, voicedBeats, scriptBeats, clipFile, textKey,
  parseArgs, main, narrationSource, DEFAULT_WAV, CLIP_PAD_SECONDS, KEEP_TRAILING, trimTrailing, trailingSilence,
};
