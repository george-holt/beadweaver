#!/usr/bin/env node
'use strict';
/**
 * The File, Edit, Selection menu strip must not be in a recorded take (bw-eudp). Electron draws a native menu bar *inside* the
 * client area, which is no part of the page: the page-side check (promoUi.ts TITLE_BAR_HIDDEN) cannot see it and the recorder
 * films it. So this check reads the recording: `node scripts/demo/explainer/menu-strip.js <take>/recording.mp4 [...]` samples
 * frames across each file and exits 1 when the top rows of any are the strip (a white band on the dark screen), 0 when none is.
 * assemble.js runs it on each screen take before the take goes into a film.
 */
const { spawnSync } = require('node:child_process');

/** How many rows from the top of a frame are examined (the strip is about 40 of a 4K frame's 1776 rows). */
const ROWS = 8;
/** The frame is scaled to this many rows before the top ROWS are cut: 1776 4K rows become 444, so ROWS cover 32 of the strip's ~39. */
const TALL = 444;
/** Mean luminance (0-255) above which a row of the top of a dark screen is the strip's white. */
const WHITE = 200;
/** Frames sampled across a take. */
const SAMPLES = 6;

/**
 * Whether a frame's top rows are the menu strip: `gray` is the first `rows` rows of the frame, one luminance byte per pixel,
 * `width` pixels a row. True when every row's mean is above WHITE.
 */
function topIsMenuStrip(gray, width, rows = ROWS) {
  if (!width || gray.length < width * rows) throw new Error(`expected ${rows} rows of ${width} pixels, got ${gray.length} bytes`);
  for (let r = 0; r < rows; r++) {
    let sum = 0;
    for (let x = 0; x < width; x++) sum += gray[r * width + x];
    if (sum / width <= WHITE) return false;
  }
  return true;
}

/** The sample times (seconds) across a take of `duration`: evenly spaced, none at the very end. */
function sampleTimes(duration, n = SAMPLES) {
  return Array.from({ length: n }, (_, i) => Number(((duration * (i + 0.5)) / n).toFixed(3)));
}

/** The first `ROWS` rows of the frame at `at` seconds in `file`, as one luminance byte per pixel scaled to `width` across. */
function topRows(ffmpeg, file, at, width = 256) {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', `scale=${width}:${TALL},crop=${width}:${ROWS}:0:0,format=gray`, '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 1 << 20 });
  if (r.status !== 0 || r.stdout.length < width * ROWS) throw new Error(`could not read a frame at ${at}s of ${file}: ${String(r.stderr).trim()}`);
  return { gray: r.stdout, width };
}

/** `{ file, strips: [seconds the strip was seen at] }`; ffprobe supplies the duration. */
function checkRecording(file, { ffmpeg, ffprobe }) {
  const p = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8', windowsHide: true });
  const duration = Number(String(p.stdout).trim());
  if (!(duration > 0)) throw new Error(`could not read the duration of ${file}`);
  const strips = sampleTimes(duration).filter((at) => {
    const { gray, width } = topRows(ffmpeg, file, at);
    return topIsMenuStrip(gray, width);
  });
  return { file, strips };
}

/** Throws, naming the file and the times, when a recording shows the strip: a take with it never goes into a film. */
function assertNoMenuStrip(file, tools) {
  const { strips } = checkRecording(file, tools);
  if (strips.length) {
    throw new Error(`${file} shows the File, Edit, Selection menu strip along its top at ${strips.join(', ')}s (window.menuBarVisibility must be "toggle": docs/demos/explainer/README.md, "The window title")`);
  }
}

if (require.main === module) {
  const { findTool } = require('../recorder');
  const tools = { ffmpeg: findTool('ffmpeg'), ffprobe: findTool('ffprobe') };
  const files = process.argv.slice(2);
  if (!tools.ffmpeg || !tools.ffprobe || files.length === 0) {
    console.error('usage: menu-strip.js <recording.mp4> [...] (ffmpeg and ffprobe on PATH)');
    process.exit(2);
  }
  let bad = 0;
  for (const f of files) {
    const { strips } = checkRecording(f, tools);
    console.log(`${f}: ${strips.length ? `menu strip at ${strips.join(', ')}s` : 'no menu strip'}`);
    if (strips.length) bad++;
  }
  process.exit(bad ? 1 : 0);
}

module.exports = { topIsMenuStrip, sampleTimes, checkRecording, assertNoMenuStrip, ROWS, WHITE };
