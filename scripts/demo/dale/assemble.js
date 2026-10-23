'use strict';

/*
 * The Dale cut's film (bw-dbjw.8): docs/demos/flagship-dale/take-<n>/film.mp4 from the section takes run.js records
 * into that take -- sections 0 and 2 (sections02/), section 1 (section1/, the terminal-chaos take and its slide) and
 * section 3 with section 4's hold on the Dispatch panel at its end (section3/) -- plus the voiced narration
 * (docs/demos/flagship-dale/narration/, bw-dbjw.7), captions, the shared cursor overlay and a title card.
 *
 * The narration sets the pace (the human's call, 2026-10-23): read aloud it runs ~5:40 against the script's 4:00 of
 * windows, so each beat lasts as long as its footage or its clip plus TAIL, whichever is longer. A clip starts at its
 * beat's start; a beat whose footage runs out first holds its last frame (tpad clone) until the clip is done. Section 1
 * is the exception: its toast and slide are recomposed at the stretched lengths (section1.js compose), not frozen.
 *
 * Where a beat begins in its take: the take's beats.json (src/test/demo/clickLog.ts mark) when it logged one, else
 * the script's windows, which the takes hold each beat for. Pure: planFilm, filmArgs, captionCues, toastWindow.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseBeats, speechParts, captionText, cacheKey, loadManifest, DEFAULT_VOICE, ENGINE } = require('../run-narrate');
const { toSrt, findTool, probeMedia, NO_FFMPEG_NOTICE } = require('../recorder');

const DEMO_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'flagship-dale');
const SCRIPT = path.join(DEMO_DIR, 'script.md');
const NARRATION_DIR = path.join(DEMO_DIR, 'narration');

/** The film's frame: 1080p, whatever size the takes were recorded at (4K on the capture machine). */
const OUTPUT = { width: 1920, height: 1080, fps: 30 };
/** Seconds of picture after a clip ends, before the next beat starts. */
const TAIL = 0.8;
const TITLE_SECONDS = 6;
/** Characters per caption line; a cue is at most two lines. */
const CAPTION_LINE = 42;

/** The script's twelve narration beats, in film order: the take each is filmed in and its beat's mark there. */
const BEAT_SOURCES = [
  ['sections02', 'cold-open'],
  ['section1', 'terminals'],
  ['section1', 'slide'],
  ['sections02', 'epic'],
  ['sections02', 'sling'],
  ['sections02', 'drafts'],
  ['sections02', 'approve'],
  ['section3', 'sling'],
  ['section3', 'ask'],
  ['section3', 'verify'],
  ['section3', 'merge'],
  ['section3', 'ending'],
];
const SECTION_OF = { 'cold-open': 0, 'the-terminals': 1, 'the-drafts': 2, 'the-team': 3, ending: 4 };

/** The title card's three lines (the script's "name, one line, where to find the essay"). */
const TITLE = { title: 'Beadweaver', line: 'A cockpit for agent teams, inside VS Code.', essay: 'The essay behind it: george-holt.com' };

/** Where each beat starts in its take when the take logged none: the script's windows, laid end to end per take. */
function scriptedMarks(beats) {
  const marks = {};
  const at = {};
  beats.forEach((b, i) => {
    const [take, mark] = BEAT_SOURCES[i];
    at[take] ??= 0;
    (marks[take] ??= {})[mark] = at[take];
    at[take] += b.end - b.start;
  });
  return marks;
}

/**
 * The film's timeline. `beats`: parseBeats' twelve beats, each with its clip's `file` and `duration`. `takes`: per
 * take name, `{ duration, cursor, marks?, recompose? }` -- `marks` (beat name -> seconds into the take) from its
 * beats.json, `recompose` for section 1, whose source is rebuilt at the stretched lengths instead of held.
 *
 * Returns `{ segments, clips, title, duration, section1 }`: one segment per beat, `{ section, beat, take, from, to,
 * hold, start, duration }` (from/to in the take, start/duration in the film), one clip per beat starting with it, the
 * title card after the last, and section 1's two stretched lengths.
 */
function planFilm({ beats, takes }) {
  if (beats.length !== BEAT_SOURCES.length) throw new Error(`expected ${BEAT_SOURCES.length} narration beats in the script, got ${beats.length}`);
  const scripted = scriptedMarks(beats);
  const markOf = (take, mark) => takes[take].marks?.[mark] ?? scripted[take][mark];
  const recomposedAt = {};
  const segments = [];
  const clips = [];
  let start = 0;
  beats.forEach((b, i) => {
    const [take, mark] = BEAT_SOURCES[i];
    const source = takes[take];
    if (!source) throw new Error(`no take ${take} for beat ${b.index} (${mark})`);
    const nextInTake = BEAT_SOURCES.slice(i + 1).find(([t]) => t === take);
    const from = markOf(take, mark);
    const to = nextInTake ? markOf(take, nextInTake[1]) : source.duration;
    if (!(to > from)) throw new Error(`${take}: beat ${mark} has no footage (${from}s to ${to}s)`);
    const duration = Math.max(to - from, b.duration + TAIL);
    let seg = { from, to, hold: duration - (to - from) };
    if (source.recompose) {
      recomposedAt[take] ??= 0;
      seg = { from: recomposedAt[take], to: recomposedAt[take] + duration, hold: 0 };
      recomposedAt[take] += duration;
    }
    const section = SECTION_OF[b.slug];
    if (section === undefined) throw new Error(`beat ${b.index}: no section for ${b.slug}`);
    segments.push({ section, beat: b.index, take, ...seg, start, duration });
    clips.push({ beat: b.index, file: b.file, start, duration: b.duration, text: b.text });
    start += duration;
  });
  const [terminals, slide] = segments.filter((s) => s.section === 1);
  return { segments, clips, title: { start, duration: TITLE_SECONDS }, duration: start + TITLE_SECONDS, section1: { terminals: terminals.duration, slide: slide.duration } };
}

/** When section 1's toast shows: from the co-worker line, at an even pace through `duration`, to the cut to the slide. */
function toastWindow(text, duration, terminals) {
  const words = (s) => s.split(/\s+/).filter(Boolean).length;
  const at = text.indexOf('His co-workers');
  if (at < 0) throw new Error("section 1's narration has no co-worker line ('His co-workers')");
  return { start: Math.min(terminals - 1, Math.round(((duration * words(text.slice(0, at))) / words(text)) * 10) / 10), end: terminals };
}

/** A take's frame scaled to fit OUTPUT, even-sized. */
function fit(width, height) {
  const f = Math.min(OUTPUT.width / width, OUTPUT.height / height);
  const even = (n) => 2 * Math.round((n * f) / 2);
  return { width: even(width), height: even(height) };
}

/** ffmpeg's filter-graph quoting for a path: forward slashes, the drive colon escaped, inside single quotes. */
const filterPath = (p) => `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`;

/**
 * ffmpeg's arguments for film.mp4. `inputs`: per take name, `{ file, width, height, overlay? }` -- `overlay` the take's
 * cursor (a VP9-with-alpha WebM at the take's fitted size, overlay.js), given only where the take has a clicks.json.
 * Each take is fitted to the frame, gets its cursor, and is cut into its beats; the beats and the title card are
 * joined, the captions in `srt` burned in, and the clips in `narrationDir` delayed to their beats and mixed.
 */
function filmArgs({ plan, inputs, narrationDir, srt, title, out }) {
  const args = ['-y', '-loglevel', 'error'];
  const chains = [];
  let n = 0;
  const takes = [...new Set(plan.segments.map((s) => s.take))];
  const labels = {};
  for (const take of takes) {
    const input = inputs[take];
    if (!input) throw new Error(`no input for take ${take}`);
    const size = fit(input.width, input.height);
    args.push('-i', input.file);
    const v = n++;
    let chain = `[${v}:v]fps=${OUTPUT.fps},scale=${size.width}:${size.height},setsar=1`;
    if (input.overlay) {
      args.push('-c:v', 'libvpx-vp9', '-i', input.overlay);
      chains.push(`${chain}[${take}_fit]`);
      chain = `[${take}_fit][${n++}:v]overlay=0:0:format=auto:eof_action=pass`;
    }
    const uses = plan.segments.filter((s) => s.take === take);
    labels[take] = uses.map((s) => `${take}_b${s.beat}`);
    chains.push(`${chain},pad=${OUTPUT.width}:${OUTPUT.height}:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p,split=${uses.length}${labels[take].map((l) => `[${l}]`).join('')}`);
  }
  for (const s of plan.segments) {
    const hold = s.hold > 0 ? `,tpad=stop_mode=clone:stop_duration=${s.hold.toFixed(3)}` : '';
    chains.push(`[${s.take}_b${s.beat}]trim=start=${s.from}:end=${s.to},setpts=PTS-STARTPTS${hold}[s${s.beat}]`);
  }
  args.push('-f', 'lavfi', '-i', `color=c=0x15171b:s=${OUTPUT.width}x${OUTPUT.height}:r=${OUTPUT.fps}:d=${plan.title.duration}`);
  const text = (font, file, size, color, y) => `drawtext=fontfile=${filterPath(font)}:textfile=${filterPath(file)}:fontsize=${size}:fontcolor=${color}:x=(w-text_w)/2:y=${y}`;
  chains.push(
    `[${n++}:v]${[
      text(title.fonts.bold, title.files.title, 96, '0xf2f3f5', '(h/2)-170'),
      text(title.fonts.regular, title.files.line, 48, '0xd0d3d8', '(h/2)-20'),
      text(title.fonts.regular, title.files.essay, 36, '0x9a9ea6', '(h/2)+90'),
    ].join(',')},format=yuv420p,setsar=1[title]`,
  );
  const joined = [...plan.segments.map((s) => `[s${s.beat}]`), '[title]'].join('');
  chains.push(`${joined}concat=n=${plan.segments.length + 1}:v=1:a=0[cat]`);
  chains.push(`[cat]subtitles=filename=${filterPath(srt)}:force_style='FontName=Segoe UI,FontSize=15,Outline=1,Shadow=0,MarginV=22'[v]`);
  plan.clips.forEach((c, i) => {
    args.push('-i', path.join(narrationDir, c.file).replace(/\\/g, '/'));
    const ms = Math.round(c.start * 1000);
    chains.push(`[${n++}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}:all=1[a${i}]`);
  });
  chains.push(`${plan.clips.map((_, i) => `[a${i}]`).join('')}amix=inputs=${plan.clips.length}:dropout_transition=0:normalize=0[a]`);
  args.push(
    '-filter_complex', chains.join(';'),
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(OUTPUT.fps),
    '-c:a', 'aac', '-b:a', '192k',
    '-t', String(plan.duration), out,
  );
  return args;
}

/** `text` broken into lines of at most CAPTION_LINE characters (a longer word stands alone). */
function wrap(text) {
  const lines = [];
  for (const word of text.split(' ')) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= CAPTION_LINE) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/**
 * Caption cues for the clips: each clip's spoken parts (speechParts, so a `(beat)` is a silent gap, not a word) split
 * into sentences, a sentence too long for two lines split again, each timed by its share of the clip's characters.
 */
function captionCues(clips) {
  const cues = [];
  for (const c of clips) {
    const parts = speechParts(c.text);
    const silence = parts.filter((p) => typeof p === 'number').reduce((x, y) => x + y, 0);
    const pieces = parts.map((p) => {
      if (typeof p === 'number') return p;
      return captionText(p).split(/(?<=[.!?—])\s+/).flatMap((sentence) => {
        const lines = wrap(sentence);
        const out = [];
        for (let i = 0; i < lines.length; i += 2) out.push(lines.slice(i, i + 2).join('\n'));
        return out;
      });
    });
    const chars = pieces.flat().filter((p) => typeof p === 'string').reduce((x, p) => x + p.length, 0);
    const perChar = Math.max(0, c.duration - silence) / chars;
    let t = c.start;
    for (const p of pieces.flat()) {
      if (typeof p === 'number') {
        t += p;
        continue;
      }
      const end = t + p.length * perChar;
      cues.push({ start: t, end, text: p });
      t = end;
    }
  }
  return cues;
}

// --- Running it --------------------------------------------------------------------------------------------------

/** The script's beats with their voiced clips, refusing clips that no longer match the script's text or voice. */
function narratedBeats(narrationDir = NARRATION_DIR) {
  const parsed = parseBeats(fs.readFileSync(SCRIPT, 'utf8'));
  const voice = parsed.voice ?? DEFAULT_VOICE;
  const manifest = loadManifest(narrationDir);
  return parsed.beats.map((b) => {
    const file = `${String(b.index).padStart(2, '0')}-${b.slug}.wav`;
    const entry = manifest[file];
    const key = cacheKey({ text: b.text, parts: speechParts(b.text), voice, engine: ENGINE });
    if (!entry || entry.key !== key || !fs.existsSync(path.join(narrationDir, file))) {
      throw new Error(`${file} is missing or stale against script.md; re-voice it with npm run demo:narrate -- flagship-dale`);
    }
    return { ...b, file, duration: entry.duration };
  });
}

/** A take folder's beat marks (beats.json, clickLog.ts), or undefined when it logged none. */
function readMarks(dir) {
  const file = path.join(dir, 'beats.json');
  if (!fs.existsSync(file)) return undefined;
  return Object.fromEntries(JSON.parse(fs.readFileSync(file, 'utf8')).beats.map((b) => [b.name, b.t]));
}

/**
 * film.mp4 (with film.srt and film-plan.json) in `takeDir` from its sections02/, section1/ and section3/ takes. Renders
 * each take's cursor from its clicks.json at the film's size, recomposes section 1 at its stretched lengths, writes the
 * title card's text, then runs filmArgs.
 */
async function assemble(takeDir, { log = console.log } = {}) {
  const ffmpeg = findTool('ffmpeg');
  const ffprobe = findTool('ffprobe');
  if (!ffmpeg || !ffprobe) throw new Error(`${NO_FFMPEG_NOTICE} (or ffprobe missing): cannot assemble the film`);
  const { renderOverlay } = require('../shared/cursor/overlay');
  const section1 = require('./section1');
  const work = path.join(takeDir, 'film-work');
  fs.mkdirSync(work, { recursive: true });

  const beats = narratedBeats();
  const takes = {};
  const inputs = {};
  for (const take of ['sections02', 'section3']) {
    const dir = path.join(takeDir, take);
    const file = path.join(dir, 'recording.mp4');
    const { video, duration } = probeMedia(ffprobe, file);
    const clicksFile = path.join(dir, 'clicks.json');
    takes[take] = { duration: duration || video.duration, cursor: fs.existsSync(clicksFile), marks: readMarks(dir) };
    inputs[take] = { file, width: video.width, height: video.height };
    if (takes[take].cursor) {
      const doc = JSON.parse(fs.readFileSync(clicksFile, 'utf8'));
      const size = fit(video.width, video.height);
      const k = size.width / doc.width;
      const scaled = { ...doc, ...size, clicks: doc.clicks.map((c) => ({ ...c, rect: { x: c.rect.x * k, y: c.rect.y * k, width: c.rect.width * k, height: c.rect.height * k } })) };
      inputs[take].overlay = path.join(work, `${take}-cursor.webm`);
      log(`film: drawing ${take}'s cursor (${doc.clicks.length} clicks)`);
      await renderOverlay({ clicks: scaled, fps: OUTPUT.fps, duration: takes[take].duration, out: inputs[take].overlay, ffmpeg });
    }
  }
  const chaos = path.join(takeDir, 'section1');
  takes.section1 = { duration: section1.SEGMENTS.terminals + section1.SEGMENTS.slide, cursor: false, recompose: true };
  const plan = planFilm({ beats, takes });

  const window = toastWindow(beats[1].text, beats[1].duration, plan.section1.terminals);
  log(`film: section 1 at ${plan.section1.terminals.toFixed(1)}s + ${plan.section1.slide.toFixed(1)}s, the toast at ${window.start}-${window.end}s`);
  const s1 = section1.compose({ from: chaos, out: work, window, terminals: plan.section1.terminals, slideSeconds: plan.section1.slide });
  const meta = JSON.parse(fs.readFileSync(path.join(chaos, 'recording-meta.json'), 'utf8'));
  inputs.section1 = { file: s1, width: meta.width, height: meta.height };

  const srt = path.join(takeDir, 'film.srt');
  fs.writeFileSync(srt, toSrt(captionCues(plan.clips)));
  const files = {};
  for (const [key, line] of Object.entries(TITLE)) {
    files[key] = path.join(work, `title-${key}.txt`);
    fs.writeFileSync(files[key], line);
  }
  const out = path.join(takeDir, 'film.mp4');
  fs.writeFileSync(path.join(takeDir, 'film-plan.json'), `${JSON.stringify({ ...plan, toast: window, inputs }, null, 2)}\n`);
  log(`film: ${plan.segments.length} beats and the title card, ${plan.duration.toFixed(1)}s`);
  execFileSync(ffmpeg, filmArgs({ plan, inputs, narrationDir: NARRATION_DIR, srt, title: { files, fonts: section1.toastFonts() }, out }), { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
  return { out, plan };
}

module.exports = { OUTPUT, TAIL, TITLE_SECONDS, CAPTION_LINE, TITLE, BEAT_SOURCES, scriptedMarks, planFilm, toastWindow, fit, filmArgs, captionCues, narratedBeats, readMarks, assemble };
