#!/usr/bin/env node
'use strict';

/*
 * Speed up the near-static waits in a demo recording (bw-whtk): detect them with ffmpeg's
 * freezedetect, let a human edit the resulting segments file, then render the sped-up result
 * with a visible 'N×' badge over every sped segment (never silent: a compressed agent wait that
 * looks untouched would misrepresent how slow agents are, per docs/demos/flagship/script.md).
 *
 * Usage:
 *   node scripts/demo/speedup.js detect <input.mp4> [--out <segments.json>] [--speed N]
 *       [--noise N] [--min-duration N] [--merge-gap N]
 *   node scripts/demo/speedup.js render <input.mp4> <segments.json> --out <output.mp4>
 *       [--srt-in <recording.srt> --srt-out <sped.srt>] [--font <path to a .ttf>]
 *
 * detect runs ffmpeg's freezedetect filter (n=noise, d=min-duration; defaults 0.003/3, measured
 * on docs/demos/flagship/take-8/recording.mp4 to find its waits -- Claude's own animated spinner
 * does not break a freeze, but slow typing and reading also register as frozen, so detection
 * alone cannot decide what should stay live; that is for the human editing step). Adjacent or
 * near-adjacent freezes (within --merge-gap seconds, default 10 -- short enough to not bridge the
 * ~20-30s gaps between take-8's three waits, long enough to bridge the ~1-9s gaps a freeze has
 * inside one) are merged into one segment, each written with the given --speed (default 8).
 *
 * The segments file is a plain JSON array of { start, end, speed, cut? } (seconds on the ORIGINAL
 * timeline). A human edits it: set speed to 1 to play a segment live, or add "cut": true to
 * remove it outright. Segments not listed play live (speed 1) by default -- the file only needs
 * entries for the parts that should NOT play at normal speed.
 *
 * render fills the gaps between the listed segments with implicit speed-1 segments (buildPartition),
 * then for every segment that is not cut: trims it, re-times it to its own speed (video: setpts;
 * audio: atempo, chained to stay within ffmpeg's per-filter [0.5, 2.0] range), and -- only when its
 * speed is not 1 -- draws the 'N×' badge over it. The sub-clips are concatenated with one
 * filter_complex (no intermediate files). A cut segment contributes nothing to the output.
 * --font must be a direct file (fontconfig segfaults here under Git Bash with no font loaded via
 * its own default config; an explicit fontfile= sidesteps it -- see this bead's description).
 * drawtext's fontfile value needs its own ':' escaped (`C\:/Windows/Fonts/arial.ttf`), independent
 * of the outer filter-graph escaping.
 *
 * --srt-in/--srt-out remap an existing .srt (recorder.js's parseSrt/toSrt) onto the new timeline
 * via the same partition: remapTime maps an old timestamp forward through every earlier segment's
 * own speed, and clamps a timestamp that falls inside a cut segment to where the cut begins.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const rec = require('./recorder');

/* ---------- pure: parsing freezedetect's stderr into raw freeze windows ---------- */

const FREEZE_RE = /lavfi\.freezedetect\.(freeze_start|freeze_end):\s*([\d.]+)/g;

/** ffmpeg freezedetect stderr -> [{start,end}], in the order the events were emitted. A trailing
 * freeze_start with no freeze_end (frozen through to the end of the stream) is closed at
 * `duration` if given, else dropped (there is no end to report). */
function parseFreezeEvents(text, { duration } = {}) {
  const windows = [];
  let pendingStart;
  for (const m of text.matchAll(FREEZE_RE)) {
    const [, key, value] = m;
    if (key === 'freeze_start') {
      pendingStart = Number(value);
    } else if (pendingStart !== undefined) {
      windows.push({ start: pendingStart, end: Number(value) });
      pendingStart = undefined;
    }
  }
  if (pendingStart !== undefined && duration !== undefined && duration > pendingStart) {
    windows.push({ start: pendingStart, end: duration });
  }
  return windows;
}

/* ---------- pure: merging freezes into segments ---------- */

/** Freeze windows -> merged windows, joining any two whose gap is at most `mergeGap` seconds. */
function mergeFreezes(windows, mergeGap = 10) {
  const sorted = [...windows].sort((a, b) => a.start - b.start);
  const merged = [];
  for (const w of sorted) {
    const last = merged[merged.length - 1];
    if (last && w.start - last.end <= mergeGap) last.end = Math.max(last.end, w.end);
    else merged.push({ start: w.start, end: w.end });
  }
  return merged;
}

/** Merged windows -> segments file entries, all at the given speed. */
function toSegments(windows, speed = 8) {
  return windows.map((w) => ({ start: w.start, end: w.end, speed }));
}

/* ---------- pure: the full timeline, segments plus the speed-1 gaps between them ---------- */

/** Segments (possibly only covering the waits) -> the full partition of [0, duration], filling
 * every gap with an implicit speed-1 segment. Throws if two segments overlap or are out of order. */
function buildPartition(segments, duration) {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const partition = [];
  let cursor = 0;
  for (const s of sorted) {
    if (s.start < cursor - 1e-6) throw new Error(`segments overlap or are out of order at ${s.start}`);
    if (s.start > cursor) partition.push({ start: cursor, end: s.start, speed: 1, cut: false });
    partition.push({ start: s.start, end: s.end, speed: s.speed, cut: Boolean(s.cut) });
    cursor = s.end;
  }
  if (cursor < duration) partition.push({ start: cursor, end: duration, speed: 1, cut: false });
  return partition;
}

/** Total output duration: the sum of length/speed over every non-cut segment. */
function segmentsDuration(partition) {
  return partition.filter((s) => !s.cut).reduce((sum, s) => sum + (s.end - s.start) / s.speed, 0);
}

/* ---------- pure: mapping a timestamp from the original timeline to the rendered one ---------- */

/** Where `oldTime` (seconds, original timeline) lands on the rendered timeline. A time inside a
 * cut segment clamps to where that cut begins (its content no longer exists); a time at or past
 * the end of the original video clamps to the full new duration. */
function remapTime(oldTime, partition) {
  let acc = 0;
  for (const s of partition) {
    if (oldTime <= s.start) return acc;
    if (oldTime >= s.end) {
      if (!s.cut) acc += (s.end - s.start) / s.speed;
      continue;
    }
    return s.cut ? acc : acc + (oldTime - s.start) / s.speed;
  }
  return acc;
}

/** Subtitle cues ({start,end,text}, recorder.js's cue shape) remapped onto the rendered timeline.
 * Order and positive length are preserved: a cue entirely inside a cut collapses to zero length at
 * the cut's boundary, so it is nudged open by 1ms rather than left empty. */
function remapSrtCues(cues, partition) {
  return cues.map((c) => {
    const start = remapTime(c.start, partition);
    let end = remapTime(c.end, partition);
    if (end <= start) end = start + 0.001;
    return { ...c, start, end };
  });
}

/* ---------- pure: an arbitrary speed factor as a chain of ffmpeg atempo filters ---------- */

/** `speed` as a list of factors, each within atempo's own [0.5, 2.0] range, multiplying back to
 * `speed`. [] for speed 1 (no audio retiming needed). */
function decomposeAtempo(speed) {
  if (speed === 1) return [];
  const factors = [];
  let remaining = speed;
  while (remaining > 2) {
    factors.push(2);
    remaining /= 2;
  }
  while (remaining < 0.5) {
    factors.push(0.5);
    remaining /= 0.5;
  }
  factors.push(remaining);
  return factors;
}

/* ---------- pure-ish: building the render filter_complex ---------- */

/** Escapes a value for use inside an ffmpeg drawtext option (its own ':'/'\\'/"'" delimiters,
 * independent of the outer filter-graph escaping already applied to the whole filter string). */
function escapeDrawtextValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/** The filter_complex string and output labels for rendering `partition` from inputs [0:v]/[0:a].
 * One trim+retime(+badge) chain per non-cut segment, concatenated in order. */
function buildFilterGraph(partition, { fontFile, badgeText = (s) => `${s}\u00d7` } = {}) {
  const kept = partition.filter((s) => !s.cut);
  if (kept.length === 0) throw new Error('every segment is cut; nothing to render');
  const parts = [];
  kept.forEach((s, i) => {
    const vLabel = `v${i}`;
    const aLabel = `a${i}`;
    let v = `[0:v]trim=start=${s.start}:end=${s.end},setpts=PTS-STARTPTS`;
    if (s.speed !== 1) v += `,setpts=PTS/${s.speed}`;
    if (s.speed !== 1) {
      const text = escapeDrawtextValue(badgeText(s.speed));
      const font = escapeDrawtextValue(fontFile);
      v += `,drawtext=fontfile='${font}':text='${text}':x=w-tw-20:y=20:fontsize=36:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=10`;
    }
    parts.push(`${v}[${vLabel}]`);
    let a = `[0:a]atrim=start=${s.start}:end=${s.end},asetpts=PTS-STARTPTS`;
    for (const f of decomposeAtempo(s.speed)) a += `,atempo=${f}`;
    parts.push(`${a}[${aLabel}]`);
  });
  const concatInputs = kept.map((_, i) => `[v${i}][a${i}]`).join('');
  parts.push(`${concatInputs}concat=n=${kept.length}:v=1:a=1[outv][outa]`);
  return { filterComplex: parts.join(';'), videoLabel: '[outv]', audioLabel: '[outa]' };
}

/* ---------- process-driving: finding tools, running ffmpeg/ffprobe ---------- */

const findTool = rec.findTool;

/** Runs ffmpeg's freezedetect over `videoPath` and returns the raw freeze windows. */
function detectFreezes(ffmpeg, videoPath, { noise = 0.003, minDuration = 3, duration } = {}) {
  const r = spawnSync(ffmpeg, ['-i', videoPath, '-vf', `freezedetect=n=${noise}:d=${minDuration}`, '-map', '0:v:0', '-f', 'null', '-'], { encoding: 'utf8' });
  return parseFreezeEvents(r.stderr || '', { duration });
}

/** detect: writes the segments file for `videoPath`; returns { out, segments }. */
function runDetect(videoPath, { ffmpeg = findTool('ffmpeg'), ffprobe = findTool('ffprobe'), out, speed = 8, noise = 0.003, minDuration = 3, mergeGap = 10 } = {}) {
  if (!ffmpeg) throw new Error('ffmpeg not found on PATH or at the WinGet Links location');
  const outFile = out ?? path.join(path.dirname(videoPath), 'segments.json');
  const duration = ffprobe ? rec.probeMedia(ffprobe, videoPath).duration : undefined;
  const windows = detectFreezes(ffmpeg, videoPath, { noise, minDuration, duration });
  const segments = toSegments(mergeFreezes(windows, mergeGap), speed);
  fs.writeFileSync(outFile, `${JSON.stringify(segments, null, 2)}\n`);
  return { out: outFile, segments };
}

/** A single still, as raw RGB24 bytes, at `atSeconds` into `videoPath` (sized width*height*3). */
function extractStillPixels(ffmpeg, videoPath, atSeconds, width, height) {
  const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-ss', String(Math.max(atSeconds, 0)), '-i', videoPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-'], { encoding: 'buffer', maxBuffer: 1024 * 1024 * 64 });
  if (r.status !== 0) throw new Error(`ffmpeg still extraction failed: ${r.stderr}`);
  return r.stdout;
}

/** render: writes the sped-up output (and, with srtIn/srtOut, the remapped .srt). Returns { out, duration, partition }. */
function runRender(videoPath, segmentsPath, { ffmpeg = findTool('ffmpeg'), ffprobe = findTool('ffprobe'), out, fontFile = 'C:/Windows/Fonts/arial.ttf', srtIn, srtOut } = {}) {
  if (!ffmpeg) throw new Error('ffmpeg not found on PATH or at the WinGet Links location');
  if (!ffprobe) throw new Error('ffprobe not found on PATH or at the WinGet Links location');
  const segments = JSON.parse(fs.readFileSync(segmentsPath, 'utf8'));
  const duration = rec.probeMedia(ffprobe, videoPath).duration;
  const partition = buildPartition(segments, duration);
  const { filterComplex, videoLabel, audioLabel } = buildFilterGraph(partition, { fontFile });
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', videoPath, '-filter_complex', filterComplex, '-map', videoLabel, '-map', audioLabel, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-c:a', 'aac', out], { stdio: 'inherit' });
  if (srtIn && srtOut) {
    const cues = rec.parseSrt(fs.readFileSync(srtIn, 'utf8'));
    fs.writeFileSync(srtOut, rec.toSrt(remapSrtCues(cues, partition)));
  }
  return { out, duration: segmentsDuration(partition), partition };
}

/* ---------- CLI ---------- */

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const positional = [];
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith('--')) opts[a.slice(2)] = rest[++i];
    else positional.push(a);
  }
  return { command, positional, opts };
}

function main(argv) {
  const { command, positional, opts } = parseArgs(argv);
  if (command === 'detect') {
    const [input] = positional;
    if (!input) throw new Error('usage: detect <input.mp4> [--out <segments.json>] [--speed N] [--noise N] [--min-duration N] [--merge-gap N]');
    const r = runDetect(input, {
      out: opts.out,
      speed: opts.speed !== undefined ? Number(opts.speed) : undefined,
      noise: opts.noise !== undefined ? Number(opts.noise) : undefined,
      minDuration: opts['min-duration'] !== undefined ? Number(opts['min-duration']) : undefined,
      mergeGap: opts['merge-gap'] !== undefined ? Number(opts['merge-gap']) : undefined,
    });
    process.stdout.write(`wrote ${r.out}: ${r.segments.length} segment(s)\n`);
    return 0;
  }
  if (command === 'render') {
    const [input, segmentsPath] = positional;
    if (!input || !segmentsPath || !opts.out) throw new Error('usage: render <input.mp4> <segments.json> --out <output.mp4> [--srt-in <in.srt> --srt-out <out.srt>] [--font <path>]');
    const r = runRender(input, segmentsPath, { out: opts.out, fontFile: opts.font, srtIn: opts['srt-in'], srtOut: opts['srt-out'] });
    process.stdout.write(`wrote ${r.out}: ${r.duration.toFixed(2)}s\n`);
    return 0;
  }
  throw new Error(`usage: speedup.js detect|render ...`);
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = {
  parseFreezeEvents, mergeFreezes, toSegments, buildPartition, segmentsDuration, remapTime, remapSrtCues,
  decomposeAtempo, escapeDrawtextValue, buildFilterGraph, findTool, detectFreezes, runDetect,
  extractStillPixels, runRender, parseArgs, main,
};
