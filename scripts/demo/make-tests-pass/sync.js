'use strict';

/*
 * Lining the keyboard track up with the picture (bw-vqgf). recording-meta.json's startedAt is stamped when ffmpeg is
 * spawned, and its grab delivers the first frame some 0.2s later (take 1 measured the clicks 0.22s late against the
 * glyphs), varying run to run. So the sync is taken from the frames: the session holds a still, empty prompt for two
 * seconds (the cursor does not blink: run.js's settings), and the first frame that changes near where startedAt puts
 * the first keystroke is that keystroke's glyph appearing.
 */

const { execFileSync } = require('node:child_process');

/**
 * The time (s) of the first frame in `frames` (raw 8-bit grey, `width` x `height`, `fps`, the first frame at
 * `start`) in which at least `minPixels` pixels moved by more than `delta` from the frame before. Throws if none did.
 */
function firstChange(frames, { width, height, fps, start, delta = 40, minPixels = 3 }) {
  const size = width * height;
  const n = Math.floor(frames.length / size);
  for (let f = 1; f < n; f++) {
    let moved = 0;
    for (let i = 0; i < size && moved < minPixels; i++) {
      if (Math.abs(frames[f * size + i] - frames[(f - 1) * size + i]) > delta) moved++;
    }
    if (moved >= minPixels) return start + f / fps;
  }
  throw new Error(`no change in the ${n} frames from ${start.toFixed(3)}s`);
}

/** firstChange over `recording` from `from` to `to` seconds, the frames scaled to 960 wide and grey. */
function firstChangeIn({ ffmpeg, ffprobe }, recording, { from, to, fps = 30 }) {
  const width = 960;
  const probe = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', recording], { encoding: 'utf8', windowsHide: true });
  const [w, h] = probe.trim().split(',').map(Number);
  const height = Math.round((h * width) / w / 2) * 2;
  const start = Math.max(0, from);
  const frames = execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', start.toFixed(3), '-t', (to - start).toFixed(3), '-i', recording, '-vf', `scale=${width}:${height},format=gray`, '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 1 << 30 });
  return firstChange(frames, { width, height, fps, start });
}

/**
 * The keystrokes re-timed to the recording: the first sounds half a frame before the frame its glyph is first seen
 * in (it appeared somewhere in the interval before), the rest keep their logged spacing from it.
 */
function alignKeys(keys, firstGlyphAt, fps) {
  const shift = firstGlyphAt - 0.5 / fps - keys[0].t;
  return keys.map((k) => ({ ...k, t: k.t + shift }));
}

module.exports = { firstChange, firstChangeIn, alignKeys };
