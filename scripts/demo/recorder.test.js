'use strict';
// Tests for scripts/demo/recorder.js (bw-zssc): the one shared recorder every scripts/demo/run-*-demo.js calls.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const rec = require('./recorder');

/* ---------- helpers ---------- */

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** A solid-colour 8-bit RGBA PNG. */
function solidPng(width, height, [r, g, b]) {
  const row = Buffer.alloc(width * 4 + 1);
  for (let x = 0; x < width; x++) { row[1 + x * 4] = r; row[2 + x * 4] = g; row[3 + x * 4] = b; row[4 + x * 4] = 255; }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function framesDir(prefix, count, width, height, digits = 5) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `bw-rec-${prefix}-`));
  for (let i = 0; i < count; i++) {
    fs.writeFileSync(path.join(dir, `${String(i).padStart(digits, '0')}.png`), solidPng(width, height, [(i * 40) % 256, (i * 90) % 256, 200]));
  }
  return dir;
}
const ffmpeg = rec.findTool('ffmpeg');
const ffprobe = rec.findTool('ffprobe');
const needTools = ffmpeg && ffprobe ? {} : { skip: 'ffmpeg/ffprobe not found' };

/* The encode exactly as the runners spelled it before bw-zssc (copied from run-beads-ui-demo.js:80 and run-reliability-demo.js:180). */
const legacyFramesArgs = (dir, out, fps = '2', pattern = '%05d.png') =>
  ['-y', '-loglevel', 'error', '-framerate', fps, '-i', path.join(dir, pattern), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', out];
const legacyConcatArgs = (list, filters, out) =>
  ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', filters.join(','), '-r', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', out];

/* ---------- tool finding ---------- */

test('toolCandidates lists the bare name (PATH) then the WinGet Links location', () => {
  const c = rec.toolCandidates('ffmpeg', { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' });
  assert.strictEqual(c[0], 'ffmpeg');
  assert.strictEqual(c[1], path.join('C:\\Users\\x\\AppData\\Local', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'));
  assert.strictEqual(c.length, 2);
});

test('findTool returns the first candidate that runs; PATH wins over Links', () => {
  const tried = [];
  const runs = (bin) => { tried.push(bin); return true; };
  assert.strictEqual(rec.findTool('ffprobe', { env: { LOCALAPPDATA: 'L' }, runs }), 'ffprobe');
  assert.deepStrictEqual(tried, ['ffprobe']);
});

test('findTool falls back to the Links path when the bare name does not run', () => {
  const links = path.join('L', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
  assert.strictEqual(rec.findTool('ffmpeg', { env: { LOCALAPPDATA: 'L' }, runs: (b) => b === links }), links);
});

test('findTool returns null when neither runs', () => {
  assert.strictEqual(rec.findTool('ffmpeg', { env: {}, runs: () => false }), null);
});

/* ---------- encode arguments ---------- */

test('buildEncodeArgs for a frames directory equals the arguments the runners used to spell out', () => {
  const args = rec.buildEncodeArgs({ output: 'out.mp4', frames: { dir: 'f', pattern: '%05d.png', fps: 2 } });
  assert.deepStrictEqual(args, legacyFramesArgs('f', 'out.mp4'));
});

test('buildEncodeArgs honours the frame rate and pattern (the unattended runner: %04d at 4 fps)', () => {
  const args = rec.buildEncodeArgs({ output: 'o.mp4', frames: { dir: 'f', pattern: '%04d.png', fps: 4 } });
  assert.deepStrictEqual(args, legacyFramesArgs('f', 'o.mp4', '4', '%04d.png'));
});

test('buildEncodeArgs for a concat list equals the reliability runner arguments', () => {
  const filters = ['scale=10:10:force_original_aspect_ratio=decrease', 'pad=10:10:(ow-iw)/2:(oh-ih)/2'];
  const args = rec.buildEncodeArgs({ output: 'o.mp4', concat: { listFile: 'l.txt', filters, rate: 2 } });
  assert.deepStrictEqual(args, legacyConcatArgs('l.txt', filters, 'o.mp4'));
});

test('buildEncodeArgs needs exactly one input', () => {
  assert.throws(() => rec.buildEncodeArgs({ output: 'o.mp4' }), /frames or concat/);
  assert.throws(() => rec.buildEncodeArgs({ output: 'o.mp4', frames: { dir: 'f', fps: 2 }, concat: { listFile: 'l', filters: [], rate: 2 } }), /frames or concat/);
});

/* ---------- ffprobe parsing ---------- */

test('parseProbe reads the video stream and counts subtitle streams', () => {
  const json = JSON.stringify({
    streams: [
      { codec_type: 'video', codec_name: 'h264', width: 3840, height: 2100, r_frame_rate: '2/1', nb_frames: '53', duration: '26.500000' },
    ],
    format: { duration: '26.500000', size: '1839423' },
  });
  assert.deepStrictEqual(rec.parseProbe(json), {
    video: { codec: 'h264', width: 3840, height: 2100, frameRate: 2, frames: 53, duration: 26.5 },
    subtitles: [],
    duration: 26.5,
  });
});

test('parseProbe reports a fractional frame rate and a default-on subtitle stream', () => {
  const json = JSON.stringify({
    streams: [
      { codec_type: 'video', codec_name: 'h264', width: 10, height: 20, r_frame_rate: '30000/1001', nb_frames: '3', duration: '0.1' },
      { codec_type: 'subtitle', codec_name: 'mov_text', disposition: { default: 1 }, tags: { language: 'eng' } },
    ],
    format: { duration: '0.1' },
  });
  const p = rec.parseProbe(json);
  assert.ok(Math.abs(p.video.frameRate - 29.97) < 0.01);
  assert.deepStrictEqual(p.subtitles, [{ codec: 'mov_text', default: true, language: 'eng' }]);
});

test('parseProbe throws a clear error when there is no video stream', () => {
  assert.throws(() => rec.parseProbe(JSON.stringify({ streams: [] })), /no video stream/);
});

/* ---------- old encode versus the module (AC 8) ---------- */

test('old encode and the module encode give the same ffprobe width, height, frame rate and duration', needTools, () => {
  const dir = framesDir('cmp', 6, 641, 361); // odd size: exercises the pad
  try {
    const oldOut = path.join(dir, 'old.mp4');
    const newOut = path.join(dir, 'new.mp4');
    execFileSync(ffmpeg, legacyFramesArgs(dir, oldOut), { stdio: 'ignore' });
    rec.encode({ ffmpeg, output: newOut, frames: { dir, pattern: '%05d.png', fps: 2 }, stdio: 'ignore' });
    const a = rec.probeMedia(ffprobe, oldOut);
    const b = rec.probeMedia(ffprobe, newOut);
    assert.deepStrictEqual(b.video, a.video);
    assert.strictEqual(b.video.width, 642);
    assert.strictEqual(b.video.height, 362);
    assert.strictEqual(b.video.frameRate, 2);
    assert.strictEqual(b.video.frames, 6);
    assert.strictEqual(b.video.duration, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- reliability's concat build (AC 9) ---------- */

test('a concat build through the module matches the old concat encode', needTools, () => {
  const dir = framesDir('concat', 4, 100, 60);
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
    const list = files.map((f) => `file '${path.join(dir, f).replace(/\\/g, '/')}'\nduration 0.5`).join('\n') + `\nfile '${path.join(dir, files[files.length - 1]).replace(/\\/g, '/')}'\n`;
    const listFile = path.join(dir, 'list.txt');
    fs.writeFileSync(listFile, list);
    const filters = ['scale=100:60:force_original_aspect_ratio=decrease', 'pad=100:60:(ow-iw)/2:(oh-ih)/2'];
    const oldOut = path.join(dir, 'old.mp4');
    const newOut = path.join(dir, 'new.mp4');
    execFileSync(ffmpeg, legacyConcatArgs(listFile, filters, oldOut), { stdio: 'ignore' });
    rec.encode({ ffmpeg, output: newOut, concat: { listFile, filters, rate: 2 }, stdio: 'ignore' });
    const a = rec.probeMedia(ffprobe, oldOut);
    const b = rec.probeMedia(ffprobe, newOut);
    assert.deepStrictEqual(b.video, a.video);
    assert.strictEqual(b.video.width, 100);
    assert.strictEqual(b.video.frameRate, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- recordFrames: mp4, and the GIF fallback with its notice (AC 4, AC 9) ---------- */

test('recordFrames without ffmpeg falls back to recording.gif and prints the existing notice', () => {
  const dir = framesDir('gif', 2, 8, 6, 4);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rec-out-'));
  try {
    const lines = [];
    const result = rec.recordFrames({
      framesDir: dir, outDir: out, fps: 4, framePattern: '%04d.png',
      gifFallback: { delayCs: 25, maxWidth: 900 },
      tools: { ffmpeg: null, ffprobe: null },
      log: (l) => lines.push(l),
    });
    assert.strictEqual(result.file, 'recording.gif');
    assert.ok(fs.statSync(path.join(out, 'recording.gif')).size > 0);
    assert.ok(lines.includes('ffmpeg not found on PATH or at the WinGet Links location; falling back to recording.gif'), lines.join('\n'));
    assert.ok(lines.some((l) => /^recording\.gif: 2 frames, [\d.]+ MB$/.test(l)), lines.join('\n'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('recordFrames without ffmpeg and no GIF fallback throws a clear error instead of an ENOENT', () => {
  const dir = framesDir('nogif', 1, 8, 6);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rec-out-'));
  try {
    assert.throws(() => rec.recordFrames({ framesDir: dir, outDir: out, fps: 2, tools: { ffmpeg: null, ffprobe: null }, log: () => {} }), /ffmpeg not found on PATH or at the WinGet Links location/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('recordFrames with ffmpeg writes recording.mp4 at the frames own size and returns its probe', needTools, () => {
  const dir = framesDir('mp4', 4, 120, 80);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rec-out-'));
  try {
    const lines = [];
    const result = rec.recordFrames({ framesDir: dir, outDir: out, fps: 2, log: (l) => lines.push(l) });
    assert.strictEqual(result.file, 'recording.mp4');
    assert.strictEqual(result.probe.video.width, 120);
    assert.strictEqual(result.probe.video.height, 80);
    assert.strictEqual(result.probe.video.frames, 4);
    assert.ok(lines.some((l) => /^recording\.mp4: 4 frames, [\d.]+ MB$/.test(l)), lines.join('\n'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('encode with ffmpeg unavailable throws the no-ffmpeg notice rather than an ENOENT', () => {
  assert.throws(() => rec.encode({ ffmpeg: null, output: 'o.mp4', frames: { dir: 'f', fps: 2 } }), /ffmpeg not found on PATH or at the WinGet Links location/);
});

test('no demo runner defines its own ffmpeg finder or libx264 encode, and each requires the shared module (AC 7)', () => {
  const runners = ['run-beads-ui-demo.js', 'run-dispatch-graph-v4-demo.js', 'run-reliability-demo.js', 'run-dispatch-layout-demo.js', 'run-terminal-sessions-demo.js', 'run-review-demo.js', 'run-unattended-demo.js'];
  for (const f of runners) {
    const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
    assert.match(src, /require\('\.\/recorder(\.js)?'\)/, `${f} requires the shared recorder`);
    assert.doesNotMatch(src, /findFfmpeg|findTool\(|libx264/, `${f} has no private finder or encode`);
  }
});
