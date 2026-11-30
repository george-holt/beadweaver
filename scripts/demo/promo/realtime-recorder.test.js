'use strict';
// Tests for scripts/demo/promo/realtime-recorder.js (bw-vzhd.11): real-time capture for promo footage (ddagrab/NVENC for a region since bw-vzhd.20).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const rec = require('./realtime-recorder');
const { findTool, probeMedia } = require('../recorder');

const ffmpeg = findTool('ffmpeg');
const ffprobe = findTool('ffprobe');
const needTools = ffmpeg && ffprobe ? {} : { skip: 'ffmpeg/ffprobe not found' };

/* ---------- buildCaptureArgs (AC 1) ---------- */

test('buildCaptureArgs for a region (bw-vzhd.20): GPU-only ddagrab of one DXGI output at output-local offsets, no cursor, h264_nvenc High (4:2:0) tagged BT.601 limited', () => {
  const args = rec.buildCaptureArgs({ output: 'out.mp4', source: { kind: 'region', output: 1, x: 10, y: 20 }, fps: 30, width: 3840, height: 2100 });
  assert.deepStrictEqual(args, [
    '-y', '-loglevel', 'warning',
    '-init_hw_device', 'd3d11va',
    '-filter_complex', 'ddagrab=output_idx=1:framerate=30:video_size=3840x2100:offset_x=10:offset_y=20:draw_mouse=0,setparams=range=tv:colorspace=bt470bg',
    '-c:v', 'h264_nvenc', '-rc', 'vbr', '-cq', '19', '-profile:v', 'high',
    'out.mp4',
  ]);
});

test('buildCaptureArgs for a region without an output index rejects it (a virtual-desktop rect must be mapped by toOutputRegion first)', () => {
  assert.throws(() => rec.buildCaptureArgs({ output: 'o.mp4', source: { kind: 'region', x: 0, y: 0 }, fps: 30, width: 1, height: 1 }), /source\.output/);
});

test('encoderFor: a region records h264_nvenc, a window (still gdigrab) libx264', () => {
  assert.strictEqual(rec.encoderFor({ kind: 'region', output: 0, x: 0, y: 0 }), 'h264_nvenc');
  assert.strictEqual(rec.encoderFor({ kind: 'window', title: 'x' }), 'libx264');
});

/* ---------- toOutputRegion: virtual-desktop rect -> (DXGI output, output-local offset) (bw-vzhd.20 AC 2) ---------- */

// The capture machine as getDxgiOutputs reports it: DXGI output 0 is the primary 4K monitor at the origin, output 1
// the 1080p monitor to its left -- the reverse of Screen.AllScreens' order.
const DXGI_OUTPUTS = [
  { index: 0, device: '\\\\.\\DISPLAY7', x: 0, y: 0, width: 3840, height: 2160 },
  { index: 1, device: '\\\\.\\DISPLAY6', x: -1920, y: 0, width: 1920, height: 1080 },
];

test('toOutputRegion: a rect on the primary monitor maps to its output with unchanged offsets', () => {
  assert.deepStrictEqual(rec.toOutputRegion(DXGI_OUTPUTS, { x: 0, y: 0, width: 3840, height: 2100 }), { output: 0, x: 0, y: 0 });
});

test('toOutputRegion: a rect on a non-primary monitor at a non-zero (negative) origin maps to that output with offsets relative to it', () => {
  assert.deepStrictEqual(rec.toOutputRegion(DXGI_OUTPUTS, { x: -1900, y: 12, width: 1600, height: 900 }), { output: 1, x: 20, y: 12 });
  const right = [{ index: 0, x: 0, y: 0, width: 3840, height: 2160 }, { index: 1, x: 3840, y: 0, width: 1920, height: 1080 }];
  assert.deepStrictEqual(rec.toOutputRegion(right, { x: 3840, y: 0, width: 1920, height: 1008 }), { output: 1, x: 0, y: 0 });
});

test('toOutputRegion: a rect that no single output contains throws (ddagrab captures one output only)', () => {
  assert.throws(() => rec.toOutputRegion(DXGI_OUTPUTS, { x: -100, y: 0, width: 400, height: 300 }), /no single DXGI output contains/);
});

test('buildCaptureArgs for a named window: gdigrab title input, same size and codec args', () => {
  const args = rec.buildCaptureArgs({ output: 'out.mp4', source: { kind: 'window', title: 'Visual Studio Code' }, fps: 30, width: 3840, height: 2100 });
  assert.deepStrictEqual(args, [
    '-y', '-loglevel', 'error',
    '-f', 'gdigrab', '-framerate', '30', '-video_size', '3840x2100',
    '-i', 'title=Visual Studio Code',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
    'out.mp4',
  ]);
});

test('buildCaptureArgs rejects a source without a recognised kind', () => {
  assert.throws(() => rec.buildCaptureArgs({ output: 'o.mp4', source: { kind: 'bogus' }, fps: 30, width: 1, height: 1 }), /kind of "window" or "region"/);
  assert.throws(() => rec.buildCaptureArgs({ output: 'o.mp4', source: undefined, fps: 30, width: 1, height: 1 }), /kind of "window" or "region"/);
});

/* ---------- buildMeta / recording-meta.json shape (AC 2) ---------- */

test('buildMeta returns exactly startedAt, width, height, fps, source, encoder', () => {
  const source = { kind: 'region', output: 0, x: 0, y: 0 };
  const meta = rec.buildMeta({ startedAt: '2026-10-18T00:00:00.000Z', width: 3840, height: 2100, fps: 30, source, encoder: 'h264_nvenc' });
  assert.deepStrictEqual(meta, { startedAt: '2026-10-18T00:00:00.000Z', width: 3840, height: 2100, fps: 30, source, encoder: 'h264_nvenc' });
});

test('startCapture takes startedAt from capture start, not from when stop() resolves (encode end)', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rt-meta-'));
  try {
    const times = ['2026-10-18T00:00:00.000Z', '2026-10-18T00:05:00.000Z']; // start, then a much later "now" at exit
    const now = () => new Date(times.shift());
    let proc;
    const spawn = () => {
      proc = new EventEmitter();
      proc.stdin = { write: () => {} };
      return proc;
    };
    const capture = rec.startCapture({ outDir: out, source: { kind: 'region', output: 0, x: 0, y: 0 }, ffmpeg: 'ffmpeg-fake', spawn, now });
    const stopped = capture.stop();
    proc.emit('exit', 0); // simulate ffmpeg finishing the encode well after capture started
    const result = await stopped;
    const meta = JSON.parse(fs.readFileSync(result.metaFile, 'utf8'));
    assert.deepStrictEqual(meta, { startedAt: '2026-10-18T00:00:00.000Z', width: 3840, height: 2100, fps: 30, source: { kind: 'region', output: 0, x: 0, y: 0 }, encoder: 'h264_nvenc' });
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('startCapture hides the ffmpeg console window (bw-tkss, bw-vzhd.19): maybeStartCapture runs it from inside the extension host, which has no console of its own on Windows', () => {
  let opts;
  const spawn = (cmd, args, options) => {
    opts = options;
    const proc = new EventEmitter();
    proc.stdin = { write: () => {} };
    return proc;
  };
  rec.startCapture({ outDir: '.', source: { kind: 'region', output: 0, x: 0, y: 0 }, ffmpeg: 'ffmpeg-fake', spawn, now: () => new Date('2026-01-01T00:00:00.000Z') });
  assert.strictEqual(opts.windowsHide, true);
});

test('startCapture: an ffmpeg that exits before stop() (e.g. NVENC unavailable) makes stop() reject with its stderr, not hang or pass silently', async () => {
  let proc;
  const spawn = () => {
    proc = new EventEmitter();
    proc.stdin = { write: () => {} };
    proc.stderr = new EventEmitter();
    return proc;
  };
  const capture = rec.startCapture({ outDir: '.', source: { kind: 'region', output: 0, x: 0, y: 0 }, ffmpeg: 'ffmpeg-fake', spawn, now: () => new Date('2026-01-01T00:00:00.000Z') });
  proc.stderr.emit('data', Buffer.from('[h264_nvenc] OpenEncodeSessionEx failed: unsupported device\n'));
  proc.emit('exit', 1);
  await assert.rejects(capture.stop(), /ffmpeg exited \(code 1\) before stop\(\).*OpenEncodeSessionEx failed/s);
});

test('startCapture throws the no-ffmpeg notice instead of an ENOENT when ffmpeg is unavailable', () => {
  assert.throws(() => rec.startCapture({ outDir: '.', source: { kind: 'region', x: 0, y: 0 }, ffmpeg: null }), /ffmpeg not found on PATH or at the WinGet Links location/);
});

test('startCapture writes 2 stdin to ask ffmpeg to stop cleanly, then resolves once the process exits', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rt-stop-'));
  try {
    let wrote;
    let proc;
    const spawn = () => {
      proc = new EventEmitter();
      proc.stdin = { write: (s) => { wrote = s; } };
      return proc;
    };
    const capture = rec.startCapture({ outDir: out, source: { kind: 'window', title: 'x' }, ffmpeg: 'ffmpeg-fake', spawn, now: () => new Date('2026-01-01T00:00:00.000Z') });
    const stopped = capture.stop();
    assert.strictEqual(wrote, 'q');
    proc.emit('exit', 0);
    const result = await stopped;
    assert.strictEqual(result.output, capture.output);
    assert.strictEqual(result.metaFile, capture.metaFile);
    assert.ok(fs.existsSync(result.metaFile));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

/* ---------- no desktop to capture (bw-zwaa): the merge check's environment denies desktop duplication ---------- */

// Drives a capture whose fake ffmpeg exits at once with `stderrText`, through the same guard the real test uses.
async function guardedFakeCapture(stderrText) {
  let proc;
  const spawn = () => {
    proc = new EventEmitter();
    proc.stdin = { write: () => {} };
    proc.stderr = new EventEmitter();
    return proc;
  };
  const skips = [];
  const result = await rec.skipWhenNoDesktop({ skip: (reason) => skips.push(reason) }, async () => {
    const capture = rec.startCapture({ outDir: '.', source: { kind: 'region', output: 0, x: 0, y: 0 }, ffmpeg: 'ffmpeg-fake', spawn, now: () => new Date('2026-01-01T00:00:00.000Z') });
    proc.stderr.emit('data', Buffer.from(stderrText));
    proc.emit('exit', 1);
    return capture.stop();
  });
  return { skips, result };
}

test('the real-capture guard skips, naming desktop duplication access denied, when ffmpeg reports it (AC 1)', async () => {
  const { skips, result } = await guardedFakeCapture('[ddagrab @ 000001] Desktop duplication access denied\nError initializing filters\n');
  assert.strictEqual(skips.length, 1);
  assert.match(skips[0], /Desktop duplication access denied/);
  assert.strictEqual(result, undefined);
});

test('the real-capture guard still fails on any other ffmpeg failure (AC 2)', async () => {
  await assert.rejects(guardedFakeCapture('[h264_nvenc] OpenEncodeSessionEx failed: unsupported device\n'), /OpenEncodeSessionEx failed/);
});

/* ---------- a real capture (AC 3, manual/dev-machine; AC 4 covers the rest of this file) ---------- */

test('a real 10s ddagrab/NVENC capture plays back at 3840x2100, ~30fps, ~10s', { ...needTools, timeout: 20000 }, async (t) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rt-real-'));
  try {
    const capture = rec.startCapture({ outDir: out, source: { kind: 'region', output: 0, x: 0, y: 0 }, ffmpeg, width: 3840, height: 2100, fps: 30 });
    await new Promise((resolve) => setTimeout(resolve, 10000));
    const stopped = await rec.skipWhenNoDesktop(t, () => capture.stop());
    if (!stopped) return;
    const { output } = stopped;
    const probe = probeMedia(ffprobe, output);
    console.log('ffprobe (bw-vzhd.11 AC3):', JSON.stringify(probe.video));
    assert.strictEqual(probe.video.width, 3840);
    assert.strictEqual(probe.video.height, 2100);
    assert.ok(Math.abs(probe.video.frameRate - 30) < 2, `frameRate ${probe.video.frameRate}`);
    assert.ok(Math.abs(probe.video.duration - 10) < 2, `duration ${probe.video.duration}`);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
