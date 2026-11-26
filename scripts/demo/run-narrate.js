#!/usr/bin/env node
'use strict';

/*
 * Voices a demo script's **Narration:** blocks with Kokoro, on the GPU when the tts venv has CUDA
 * (bw-dsnw). The script is the one source of truth for the narration text (docs/testing.md "Demo
 * narration"): parseBeats reads docs/demos/<demo>/script.md into one beat per Screen / Narration
 * pair, each with the window (seconds) its Screen names (or the section heading's own range, when the
 * Screen gives none) and the narration text as spoken. One clip per beat; editing one line re-renders
 * only that clip (cacheKey over text+voice+engine, kept in narration/manifest.json beside the clips).
 * A demo with no recorded take yet still renders and reports into <demo>/narration/, and skips the mix.
 *
 * Node runner, Python worker: this process parses, caches and reports; the actual model call is a
 * separate process (scripts/demo/tts/render.py) in the venv `npm run demo:tts-setup` builds, fed one
 * JSON line per clip to render and answering one JSON line per clip, so the model loads once per run
 * no matter how many clips changed.
 *
 *   npm run demo:narrate -- <demo> [--take <n>] [--voice <name>]
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const rec = require('./recorder');
const { venvPython } = require('./tts-setup');

const DEFAULT_VOICE = 'af_heart';
// Part of every clip's cache key: bump the suffix when render.py's output changes, so cached clips re-render
// (-2, bw-fzuj: {rate}/{gain} spans and their trimmed joins; -3, bw-fzuj: render.py reads its input as UTF-8;
// -4, bw-cubk: a (beat) is the whole gap, the speech's pads trimmed; -5, bw-byby: beats spliced into one call).
const ENGINE = 'kokoro-pytorch-gpu-5';
const RENDER_SCRIPT = path.join(__dirname, 'tts', 'render.py');
const DEMOS_DIR = path.join(__dirname, '..', '..', 'docs', 'demos');

/* ---------- script.md -> beats ---------- */

/** "1:05" -> 65 seconds. */
function parseTimecode(text) {
  const m = /^(\d+):(\d{2})$/.exec(text.trim());
  if (!m) throw new Error(`bad timecode: ${text}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** A section heading or Screen title -> a short filename fragment: lowercase, alnum words, first four, hyphenated. */
function kebab(text) {
  const words = text.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 4).join('-') || 'beat';
}

const HEADING_RE = /^##\s+\d+\.\s+(.+?)\s*\((\d+:\d\d)[–-](\d+:\d\d)\)\s*$/;
const SCREEN_RE = /^\*\*Screen(?:\s*\((\d+:\d\d)[–-](\d+:\d\d)\))?:\*\*/;
const NARRATION_RE = /^\*\*Narration:\*\*/;
const VOICE_LINE_RE = /^voice:\s*(\S+)/i;

/**
 * script.md text -> { voice: string|null, beats: [{ index, slug, start, end, text }] }. A beat is one
 * **Screen** / **Narration:** pair: the window is the Screen's own `(m:ss–m:ss)`, or the enclosing section
 * heading's range when the Screen names none (section 0's `**Screen:**`). A Screen with no Narration
 * right after it (a title card) produces no beat. An optional `voice: <name>` line before the first
 * heading sets the script's own voice.
 */
function parseBeats(markdown) {
  const lines = markdown.split(/\r?\n/);
  let voice = null;
  let sectionRange = null;
  let sectionSlug = 'beat';
  let pendingWindow = null;
  const beats = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const v = VOICE_LINE_RE.exec(line);
    if (v && !sectionRange) { voice = v[1]; continue; }
    const heading = HEADING_RE.exec(line);
    if (heading) {
      sectionRange = [parseTimecode(heading[2]), parseTimecode(heading[3])];
      sectionSlug = kebab(heading[1]);
      pendingWindow = null;
      continue;
    }
    const screen = SCREEN_RE.exec(line);
    if (screen) {
      pendingWindow = screen[1] ? [parseTimecode(screen[1]), parseTimecode(screen[2])] : sectionRange;
      continue;
    }
    if (NARRATION_RE.test(line) && pendingWindow) {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j++;
      const quote = [];
      while (j < lines.length && lines[j].startsWith('>')) {
        quote.push(lines[j].replace(/^>\s?/, ''));
        j++;
      }
      if (quote.length) {
        const text = quote.join(' ').replace(/\s+/g, ' ').trim();
        beats.push({ index: beats.length + 1, slug: sectionSlug, start: pendingWindow[0], end: pendingWindow[1], text });
      }
      pendingWindow = null;
      i = j - 1;
    }
  }
  return { voice, beats };
}

/*
 * A `(beat)` in the narration (written `*(beat)*` in the Dale script, bw-dbjw.7) is a held pause, not a word;
 * `(beat 0.4)` holds 0.4s (bw-cubk). Kokoro has no pause markup, so the text is split around it and render.py
 * puts exactly that much silence between the pieces.
 */
const BEAT_PAUSE_SECONDS = 1.5;
const BEAT_MARKER_RE = /\*?\(beat(?:\s+([^)]*))?\)\*?/gi;

/*
 * Directing the voice (bw-fzuj, docs/testing.md "Demo narration"). Stress is misaki's own markup and passes
 * through untouched: `[word](+1)`/`(+2)` raises it, `(-1)`/`(-2)` lowers it, `[word](/phonemes/)` sets the exact
 * pronunciation with ˈ/ˌ on the chosen syllable. Rate and loudness have no markup in Kokoro, so a span
 * `{rate 0.8: phrase}`, `{gain -6: phrase}` or `{rate 0.8, gain +3: phrase}` becomes its own part, which
 * render.py voices at that speed and scales by that many dB. The gain is carried by the words, not by a time
 * range, so re-rendering an edited line keeps it on the same phrase.
 */
const SPAN_RE = /\{([^{}:]*):([^{}]*)\}/g;
const SPAN_SETTING_RE = /^(rate|gain)\s+([+-]?\d+(?:\.\d+)?)$/i;

function badMarker(text, why) {
  return new Error(`bad narration marker in "${text}": ${why} (expected {rate <multiplier>: ...}, {gain <dB>: ...} or both, comma-separated)`);
}

/** "rate 0.8, gain -3" -> { speed: 0.8, gain_db: -3 }. */
function spanSettings(spec, text) {
  const settings = {};
  for (const item of spec.split(',')) {
    const m = SPAN_SETTING_RE.exec(item.trim());
    if (!m) throw badMarker(text, `"${item.trim()}" is not a setting`);
    const value = Number(m[2]);
    if (m[1].toLowerCase() === 'rate') {
      if (!(value > 0)) throw badMarker(text, 'rate must be above 0');
      settings.speed = value;
    } else {
      settings.gain_db = value;
    }
  }
  return settings;
}

/** "0.4" -> 0.4: a `(beat <seconds>)` length, a plain positive number of seconds. */
function beatSeconds(spec, text) {
  const seconds = /^(\d+(?:\.\d*)?|\.\d+)$/.test(spec.trim()) ? Number(spec) : NaN;
  if (!(seconds > 0)) throw new Error(`bad narration marker in "${text}": "(beat ${spec})" (expected (beat) or (beat <seconds>), e.g. (beat 0.4))`);
  return seconds;
}

/** Pushes one stretch of narration onto `parts`: its `(beat)` pauses as seconds, its speech as strings, or as `{ text, ...settings }` inside a span. */
function pushSpeech(parts, piece, settings) {
  const push = (chunk) => {
    const speech = chunk.replace(/\*([^*]+)\*/g, '$1').replace(/\s+/g, ' ').trim();
    if (speech) parts.push(settings ? { text: speech, ...settings } : speech);
  };
  let last = 0;
  for (const m of piece.matchAll(BEAT_MARKER_RE)) {
    push(piece.slice(last, m.index));
    parts.push(m[1] === undefined ? BEAT_PAUSE_SECONDS : beatSeconds(m[1], piece));
    last = m.index + m[0].length;
  }
  push(piece.slice(last));
}

/**
 * A beat's text -> what render.py voices: speech strings, with a number of seconds of silence at each `(beat)`,
 * markdown emphasis dropped, and `{ text, speed?, gain_db? }` for each `{rate/gain ...: phrase}` span.
 */
function speechParts(text) {
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(SPAN_RE)) {
    if (/[{}]/.test(text.slice(last, m.index))) throw badMarker(text, 'unmatched brace');
    pushSpeech(parts, text.slice(last, m.index), null);
    pushSpeech(parts, m[2], spanSettings(m[1], text));
    last = m.index + m[0].length;
  }
  if (/[{}]/.test(text.slice(last))) throw badMarker(text, 'unmatched brace');
  pushSpeech(parts, text.slice(last), null);
  return parts;
}

/** A speech part (string or span) -> the words as a caption shows them: misaki's `[word](...)` markup reduced to the word. */
function captionText(part) {
  return (typeof part === 'string' ? part : part.text)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // An ellipsis not attached to the end of a word is a delivery mark, not text (bw-eapt): "main. ... It" -> "main. It".
    .replace(/(^|\s)\.{3,}(?:\s*\.{3,})*/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/* ---------- cache ---------- */

/** sha256 over the clip's identity: its text (and the parts voiced from it), the voice reading it and the engine that rendered it. */
function cacheKey({ text, parts, voice, engine }) {
  return crypto.createHash('sha256').update(JSON.stringify({ text, parts, voice, engine })).digest('hex');
}

function manifestPath(narrationDir) {
  return path.join(narrationDir, 'manifest.json');
}

function loadManifest(narrationDir) {
  try {
    return JSON.parse(fs.readFileSync(manifestPath(narrationDir), 'utf8'));
  } catch {
    return {};
  }
}

function saveManifest(narrationDir, manifest) {
  fs.mkdirSync(narrationDir, { recursive: true });
  fs.writeFileSync(manifestPath(narrationDir), JSON.stringify(manifest, null, 2));
}

/** `beats` carrying `.voice`/`.engine`, against a loaded manifest and the files on disk -> which need rendering. */
function clipsNeedingRender(beats, manifest, narrationDir) {
  return beats.filter((b) => {
    const entry = manifest[b.file];
    return !entry || entry.key !== b.key || !fs.existsSync(path.join(narrationDir, b.file));
  });
}

/* ---------- timing report ---------- */

function round1(n) {
  return Math.round(n * 10) / 10;
}

/** `beats` carrying `.duration` -> one row per beat with its window, duration and (if over) the overrun. */
function timingReport(beats) {
  return beats.map((b) => {
    const windowSeconds = b.end - b.start;
    const overrunSeconds = Math.max(0, round1(b.duration - windowSeconds));
    return { index: b.index, slug: b.slug, start: b.start, end: b.end, windowSeconds, duration: round1(b.duration), overrun: overrunSeconds > 0, overrunSeconds };
  });
}

function formatTimingReport(rows) {
  const lines = rows.map((r) => {
    const label = `${String(r.index).padStart(2, '0')} ${r.slug}`.padEnd(28);
    const flag = r.overrun ? `  OVERRUN +${r.overrunSeconds.toFixed(1)}s` : '';
    return `  ${label}${r.duration.toFixed(1)}s / ${r.windowSeconds.toFixed(1)}s window${flag}`;
  });
  return lines.join('\n');
}

/* ---------- rendering (python worker protocol) ---------- */

/** Spawns the tts venv's python on render.py, one JSON line per request in, one JSON line per result out, in order. */
function defaultRun(input) {
  const python = venvPython();
  if (!fs.existsSync(python)) throw new Error(`tts venv not found; run: npm run demo:tts-setup`);
  return spawnSync(python, [RENDER_SCRIPT], { input, encoding: 'utf8', maxBuffer: 1024 * 1024 * 64 });
}

/** `requests`: [{ text | parts, voice, out }] -> [{ out, duration, phonemes }], in the same order. Loads the model once for the whole batch. */
function renderClips(requests, { run = defaultRun } = {}) {
  if (requests.length === 0) return [];
  const input = requests.map((r) => JSON.stringify(r)).join('\n') + '\n';
  const result = run(input);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`render.py exited ${result.status}: ${(result.stderr || '').trim()}`);
  const lines = result.stdout.trim().split('\n').filter(Boolean);
  return lines.map((l) => {
    const r = JSON.parse(l);
    if (r.error) throw new Error(`render.py: ${r.error}`);
    return r;
  });
}

/* ---------- CLI ---------- */

function parseArgs(argv) {
  const args = { demo: null, take: null, voice: null, force: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--force') args.force = true;
    else if (argv[i] === '--take') args.take = argv[++i];
    else if (argv[i] === '--voice') args.voice = argv[++i];
    else rest.push(argv[i]);
  }
  args.demo = rest[0];
  return args;
}

function latestTake(demoDir) {
  const nums = fs.readdirSync(demoDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^take-\d+$/.test(e.name))
    .map((e) => Number(e.name.slice('take-'.length)));
  if (nums.length === 0) throw new Error(`no take-N directory under ${demoDir}; record one first (npm run demo:capture or the demo's own runner)`);
  return Math.max(...nums);
}

/**
 * Where a run's clips go and what they are mixed onto: the given (or latest) take's narration/ and its
 * recording.mp4; or, for a demo with no take-N yet (the script voiced before any filming, bw-dbjw.7),
 * <demo>/narration/ and no video, so the run renders and reports but does not mix. The same holds when
 * no take-N has a recording.mp4 (bw-hdqt): those takes are not screen recordings to mix onto but
 * something else, e.g. the explainer's assembled films (take-N/film.mp4), whose assembler reads its
 * clips from <demo>/narration/ (explainer/align.js voicedBeats). An explicit --take stays strict.
 */
function narrationTarget(demoDir, takeArg) {
  const takes = fs.existsSync(demoDir)
    ? fs.readdirSync(demoDir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^take-\d+$/.test(e.name))
    : [];
  const anyRecording = takes.some((e) => fs.existsSync(path.join(demoDir, e.name, 'recording.mp4')));
  if (takeArg == null && !anyRecording) return { narrationDir: path.join(demoDir, 'narration'), videoPath: null };
  const takeDir = path.join(demoDir, `take-${takeArg ?? latestTake(demoDir)}`);
  const videoPath = path.join(takeDir, 'recording.mp4');
  if (!fs.existsSync(videoPath)) throw new Error(`no recording.mp4 in ${takeDir}; this take has not been captured yet`);
  return { narrationDir: path.join(takeDir, 'narration'), videoPath };
}

/**
 * A demo's narration against its script: the clips its beats call for and where they live, each beat carrying the
 * file, cache key and parts it is voiced from. `stale` lists the beats whose clip is missing or was voiced from other
 * text, voice or engine (the reason names which). Reads only; `main` and the one-command take (explainer/take.js) share it.
 */
function narrationState(demo, { take: takeArg = null, voice: voiceOverride = null, demosDir = DEMOS_DIR } = {}) {
  const demoDir = path.join(demosDir, demo);
  const scriptPath = path.join(demoDir, 'script.md');
  if (!fs.existsSync(scriptPath)) throw new Error(`no script.md for demo "${demo}": ${scriptPath}`);
  const { narrationDir, videoPath } = narrationTarget(demoDir, takeArg);
  const parsed = parseBeats(fs.readFileSync(scriptPath, 'utf8'));
  const voice = voiceOverride ?? parsed.voice ?? DEFAULT_VOICE;
  const beats = parsed.beats.map((b) => {
    const parts = speechParts(b.text);
    return {
      ...b,
      parts,
      file: `${String(b.index).padStart(2, '0')}-${b.slug}.wav`,
      key: cacheKey({ text: b.text, parts, voice, engine: ENGINE }),
    };
  });
  if (beats.length === 0) throw new Error(`no Narration beats found in ${scriptPath}`);
  const manifest = loadManifest(narrationDir);
  const stale = clipsNeedingRender(beats, manifest, narrationDir).map((b) => ({
    ...b,
    reason: !fs.existsSync(path.join(narrationDir, b.file)) ? 'clip missing' : !manifest[b.file] ? 'not in manifest.json' : 'script.md text, voice or engine changed',
  }));
  return { demoDir, narrationDir, videoPath, voice, beats, manifest, stale };
}

function main(argv, log = console.log, demosDir = DEMOS_DIR, { run } = {}) {
  const { demo, take: takeArg, voice: voiceOverride, force } = parseArgs(argv);
  if (!demo) throw new Error('usage: demo:narrate -- <demo> [--take <n>] [--voice <name>] [--force]');
  const { narrationDir, videoPath, voice, beats, manifest, stale } = narrationState(demo, { take: takeArg, voice: voiceOverride, demosDir });

  // --force voices every clip again, whatever the cache says (the one-command take's --force, bw-kvgr).
  const toRender = force ? beats : stale;
  log(`${beats.length} beat(s); ${toRender.length} clip(s) to render, ${beats.length - toRender.length} cache hit`);

  const rendered = renderClips(
    toRender.map((b) => ({ parts: b.parts, voice, out: path.join(narrationDir, b.file) })),
    run ? { run } : undefined,
  );
  rendered.forEach((r, i) => {
    const b = toRender[i];
    manifest[b.file] = { key: b.key, duration: r.duration, phonemes: r.phonemes };
  });
  saveManifest(narrationDir, manifest);

  const withDurations = beats.map((b) => ({ ...b, duration: manifest[b.file].duration }));
  const rows = timingReport(withDurations);
  log('Timing report:');
  log(formatTimingReport(rows));

  if (!videoPath) {
    log(`no take yet: clips in ${narrationDir}, nothing mixed`);
    return { beats: withDurations, rows, narratedPath: null };
  }
  const narratedPath = path.join(path.dirname(videoPath), 'recording-narrated.mp4');
  rec.mixAudio({
    output: narratedPath,
    video: videoPath,
    clips: withDurations.map((b) => ({ file: path.join(narrationDir, b.file), startSec: b.start })),
  });
  log(`wrote ${narratedPath}`);
  return { beats: withDurations, rows, narratedPath };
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
  parseTimecode, kebab, parseBeats, speechParts, captionText, cacheKey, loadManifest, saveManifest, manifestPath,
  clipsNeedingRender, narrationState, timingReport, formatTimingReport, renderClips, defaultRun,
  parseArgs, latestTake, narrationTarget, main, DEFAULT_VOICE, ENGINE, BEAT_PAUSE_SECONDS,
};
