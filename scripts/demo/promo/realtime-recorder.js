'use strict';

/*
 * Real-time screen capture for promo footage (bw-vzhd.11): ffmpeg gdigrab of a fixed desktop region or a named
 * window, 30fps, libx264/yuv420p, encoded straight to recording.mp4 as it is captured. Unlike recorder.js's
 * recordFrames (which encodes a frames directory captured at ~2fps, too choppy for a promo), this drives a live
 * ffmpeg process started and stopped by the caller, so the promo shots carry real motion.
 *
 * recording-meta.json carries the wall-clock time the *capture* started (not when the encode finishes closing it
 * out), so events.json's `t` values (seconds since recording start) line up with the footage.
 *
 * buildCaptureArgs and buildMeta are pure; startCapture is the thin process wrapper (spawn and the clock are both
 * injectable, so it is testable without a real screen or ffmpeg).
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn: nodeSpawn } = require('node:child_process');
const { findTool, NO_FFMPEG_NOTICE } = require('../recorder');

/** The gdigrab input for a capture source: a fixed desktop region (offset) or a named window. */
function captureInput(source) {
  if (!source || !['window', 'region'].includes(source.kind)) throw new Error('needs source.kind of "window" or "region"');
  if (source.kind === 'window') return ['-i', `title=${source.title}`];
  return ['-offset_x', String(source.x), '-offset_y', String(source.y), '-i', 'desktop'];
}

/** The ffmpeg command line for a real-time gdigrab capture: 30fps, the given size, libx264/yuv420p, straight to `output`. */
function buildCaptureArgs({ output, source, fps, width, height }) {
  return ['-y', '-loglevel', 'error', '-f', 'gdigrab', '-framerate', String(fps), '-video_size', `${width}x${height}`, ...captureInput(source), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', output];
}

/** recording-meta.json's shape: the wall-clock time the capture started, the captured size/rate, and its source. */
function buildMeta({ startedAt, width, height, fps, source }) {
  return { startedAt, width, height, fps, source };
}

/**
 * Starts an ffmpeg gdigrab capture into outDir/recording.mp4. `startedAt` is taken right here, at capture start,
 * not when stop() resolves -- so a slow encode flush on stop never skews the meta against events.json's `t` values.
 * stop() asks ffmpeg to finish cleanly (writes 'q' to its stdin, gdigrab's documented graceful-stop key) and
 * resolves once the process exits, having written recording-meta.json next to recording.mp4.
 */
function startCapture({ outDir, source, fps = 30, width = 3840, height = 2100, ffmpeg = findTool('ffmpeg'), spawn = nodeSpawn, now = () => new Date() }) {
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot record`);
  const output = path.join(outDir, 'recording.mp4');
  const metaFile = path.join(outDir, 'recording-meta.json');
  const startedAt = now().toISOString();
  // windowsHide (bw-tkss): this runs inside the extension host, which has no console of its own on Windows, so a
  // spawn without it pops a visible console window over the very screen region being captured (bw-vzhd.19).
  const proc = spawn(ffmpeg, buildCaptureArgs({ output, source, fps, width, height }), { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  return {
    output,
    metaFile,
    stop() {
      return new Promise((resolve, reject) => {
        proc.once('error', reject);
        proc.once('exit', () => {
          fs.writeFileSync(metaFile, JSON.stringify(buildMeta({ startedAt, width, height, fps, source }), null, 2));
          resolve({ output, metaFile });
        });
        proc.stdin.write('q');
      });
    },
  };
}

module.exports = { captureInput, buildCaptureArgs, buildMeta, startCapture };
