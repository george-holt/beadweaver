'use strict';

/*
 * Real-time screen capture for promo footage (bw-vzhd.11): 30fps, encoded straight to recording.mp4 as it is
 * captured. Unlike recorder.js's recordFrames (which encodes a frames directory captured at ~2fps, too choppy for a
 * promo), this drives a live ffmpeg process started and stopped by the caller, so the promo shots carry real motion.
 *
 * A region (the promo path) is captured GPU-only (bw-vzhd.20): ddagrab (Desktop Duplication) into h264_nvenc, frames
 * never leaving the GPU. gdigrab, used before, cannot sustain 4K: a 3840x2100 take tagged 30fps held 19.96fps
 * effective, and libx264 ultrafast measured the same, so the grab, not the encode, was the bottleneck; ddagrab held
 * 29.9fps. ddagrab picks a monitor by DXGI output index and takes offsets relative to that output, not the virtual
 * desktop: toOutputRegion maps a physical rect onto screen-helper.js getDxgiOutputs()'s list. No libx264 fallback:
 * an ffmpeg that cannot open NVENC exits at once, and stop() then rejects with its stderr rather than resolving.
 * A window (title=) has no ddagrab equivalent and stays on gdigrab/libx264; the promo path never uses it.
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

function checkKind(source) {
  if (!source || !['window', 'region'].includes(source.kind)) throw new Error('needs source.kind of "window" or "region"');
}

/** The encoder a source is recorded with (recording-meta.json's `encoder`). */
function encoderFor(source) {
  checkKind(source);
  return source.kind === 'region' ? 'h264_nvenc' : 'libx264';
}

/**
 * The DXGI output wholly containing physical virtual-desktop `rect`, and `rect`'s offset within it: ddagrab's
 * `output_idx`/`offset_x`/`offset_y`. `outputs` is getDxgiOutputs()'s list ({ index, x, y, width, height }).
 */
function toOutputRegion(outputs, rect) {
  const o = outputs.find((d) => rect.x >= d.x && rect.y >= d.y && rect.x + rect.width <= d.x + d.width && rect.y + rect.height <= d.y + d.height);
  if (!o) throw new Error(`no single DXGI output contains ${rect.width}x${rect.height}+${rect.x}+${rect.y} (outputs: ${JSON.stringify(outputs)})`);
  return { output: o.index, x: rect.x - o.x, y: rect.y - o.y };
}

/**
 * The ffmpeg command line for a real-time capture straight to `output`. A region (`{ output, x, y }`, from
 * toOutputRegion) is ddagrab -> h264_nvenc: NVENC converts the BGRA desktop texture to 4:2:0 itself (a software
 * `-pix_fmt yuv420p` would need the frames downloaded first), `-profile:v high` pins 8-bit 4:2:0. NVENC writes BT.601
 * limited YUV, but the frames still carry the desktop's RGB matrix and full range, which ffmpeg copies into the mp4's
 * colr box over any `-colorspace`/`-color_range` output flag; setparams relabels the frames so the box matches the
 * bitstream. A window stays on gdigrab/libx264.
 */
function buildCaptureArgs({ output, source, fps, width, height }) {
  checkKind(source);
  if (source.kind === 'window') {
    return ['-y', '-loglevel', 'error', '-f', 'gdigrab', '-framerate', String(fps), '-video_size', `${width}x${height}`, '-i', `title=${source.title}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', output];
  }
  if (!Number.isInteger(source.output)) throw new Error('a region needs source.output (a DXGI output index; map a desktop rect with toOutputRegion)');
  const grab = `ddagrab=output_idx=${source.output}:framerate=${fps}:video_size=${width}x${height}:offset_x=${source.x}:offset_y=${source.y}:draw_mouse=0`;
  return [
    '-y', '-loglevel', 'warning', '-init_hw_device', 'd3d11va', '-filter_complex', `${grab},setparams=range=tv:colorspace=bt470bg`,
    '-c:v', 'h264_nvenc', '-rc', 'vbr', '-cq', '19', '-profile:v', 'high',
    output,
  ];
}

/** recording-meta.json's shape: the wall-clock time the capture started, the captured size/rate, its source and encoder. */
function buildMeta({ startedAt, width, height, fps, source, encoder }) {
  return { startedAt, width, height, fps, source, encoder };
}

/**
 * Starts an ffmpeg capture into outDir/recording.mp4. `startedAt` is taken right here, at capture start, not when
 * stop() resolves -- so a slow encode flush on stop never skews the meta against events.json's `t` values. stop()
 * asks ffmpeg to finish cleanly (writes 'q' to its stdin, ffmpeg's graceful-stop key) and resolves once the process
 * exits, having written recording-meta.json next to recording.mp4. If ffmpeg already exited on its own (it could
 * not open the grab or the encoder), stop() rejects with the tail of its stderr instead.
 */
function startCapture({ outDir, source, fps = 30, width = 3840, height = 2100, ffmpeg = findTool('ffmpeg'), spawn = nodeSpawn, now = () => new Date() }) {
  if (!ffmpeg) throw new Error(`${NO_FFMPEG_NOTICE}: cannot record`);
  const output = path.join(outDir, 'recording.mp4');
  const metaFile = path.join(outDir, 'recording-meta.json');
  const encoder = encoderFor(source);
  const startedAt = now().toISOString();
  // windowsHide (bw-tkss): this runs inside the extension host, which has no console of its own on Windows, so a
  // spawn without it pops a visible console window over the very screen region being captured (bw-vzhd.19).
  const proc = spawn(ffmpeg, buildCaptureArgs({ output, source, fps, width, height }), { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  let stderr = '';
  if (proc.stderr) proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  let earlyExit;
  const onEarlyExit = (code) => { earlyExit = code; };
  proc.once('exit', onEarlyExit);
  return {
    output,
    metaFile,
    stop() {
      if (earlyExit !== undefined) {
        return Promise.reject(new Error(`ffmpeg exited (code ${earlyExit}) before stop(): ${stderr.trim()}`));
      }
      proc.removeListener('exit', onEarlyExit);
      return new Promise((resolve, reject) => {
        proc.once('error', reject);
        proc.once('exit', () => {
          fs.writeFileSync(metaFile, JSON.stringify(buildMeta({ startedAt, width, height, fps, source, encoder }), null, 2));
          resolve({ output, metaFile });
        });
        proc.stdin.write('q');
      });
    },
  };
}

/**
 * Run `run` (a capture's stop()); when it fails because ffmpeg could not duplicate the desktop (the merge check's
 * environment has none to capture, bw-zwaa), call `t.skip(reason)` and resolve undefined. Any other failure rethrows.
 */
async function skipWhenNoDesktop(t, run) {
  try {
    return await run();
  } catch (err) {
    if (/desktop duplication[^\n]*access (is )?denied/i.test(String(err && err.message))) {
      t.skip('no desktop to capture here: ffmpeg reported Desktop duplication access denied');
      return undefined;
    }
    throw err;
  }
}

module.exports = { encoderFor, toOutputRegion, buildCaptureArgs, buildMeta, startCapture, skipWhenNoDesktop };
