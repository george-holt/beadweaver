'use strict';
// Tests for scripts/demo/recorder.js (bw-zssc): the one shared recorder every scripts/demo/run-*-demo.js calls.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const rec = require('./recorder');

const { framesDir } = require('./recorder-fixtures');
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

test('the real tool probe (runsOk) hides its console window (bw-tkss, bw-vzhd.19): findTool runs it from inside the extension host during a promo capture, which has no console of its own on Windows', () => {
  const src = fs.readFileSync(path.join(__dirname, 'recorder.js'), 'utf8');
  const call = /spawnSync\(bin,\s*\['-version'\],\s*\{([^}]*)\}\)/.exec(src);
  assert.ok(call, "expected a spawnSync(bin, ['-version'], {...}) call in runsOk");
  assert.match(call[1], /windowsHide\s*:\s*true/);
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

/* ---------- audio-mix arguments (bw-dsnw, scripts/demo/run-narrate.js) ---------- */

test('buildAudioMixArgs needs at least one clip', () => {
  assert.throws(() => rec.buildAudioMixArgs({ output: 'o.mp4', video: 'v.mp4', clips: [] }), /at least one clip/);
});

test('buildAudioMixArgs: one adelay per clip at its own start time, mixed, muxed beside the existing subtitle track', () => {
  const args = rec.buildAudioMixArgs({
    output: 'narrated.mp4',
    video: 'recording.mp4',
    clips: [{ file: '01-a.wav', startSec: 0 }, { file: '02-b.wav', startSec: 20.5 }, { file: '03-c.wav', startSec: 65 }],
  });
  assert.deepStrictEqual(args, [
    '-y', '-loglevel', 'error',
    '-i', 'recording.mp4', '-i', '01-a.wav', '-i', '02-b.wav', '-i', '03-c.wav',
    '-filter_complex',
    '[1:a]adelay=0|0[a0];[2:a]adelay=20500|20500[a1];[3:a]adelay=65000|65000[a2];[a0][a1][a2]amix=inputs=3:dropout_transition=0:normalize=0[mix]',
    '-map', '0:v:0', '-map', '[mix]', '-map', '0:s:0?',
    '-c:v', 'copy', '-c:s', 'copy', '-c:a', 'aac', '-shortest',
    'narrated.mp4',
  ]);
});

test('buildAudioMixArgs with one clip still builds an amix (not a bare passthrough)', () => {
  const args = rec.buildAudioMixArgs({ output: 'o.mp4', video: 'v.mp4', clips: [{ file: 'a.wav', startSec: 3 }] });
  assert.ok(args.includes('[1:a]adelay=3000|3000[a0];[a0]amix=inputs=1:dropout_transition=0:normalize=0[mix]'));
});

test('buildAudioMixArgs falls back to -shortest when no videoDurationSec is given', () => {
  const args = rec.buildAudioMixArgs({ output: 'o.mp4', video: 'v.mp4', clips: [{ file: 'a.wav', startSec: 0 }] });
  assert.ok(args.includes('-shortest'));
  assert.ok(!args.includes('-t'));
});

test('buildAudioMixArgs trims to videoDurationSec with -t, not -shortest, when given (so a short clip does not shorten the picture)', () => {
  const args = rec.buildAudioMixArgs({ output: 'o.mp4', video: 'v.mp4', clips: [{ file: 'a.wav', startSec: 0 }], videoDurationSec: 20 });
  assert.ok(!args.includes('-shortest'));
  assert.strictEqual(args[args.indexOf('-t') + 1], '20');
});

test('mixAudio with ffmpeg unavailable throws the no-ffmpeg notice rather than an ENOENT', () => {
  assert.throws(() => rec.mixAudio({ ffmpeg: null, output: 'o.mp4', video: 'v.mp4', clips: [{ file: 'a.wav', startSec: 0 }] }), /ffmpeg not found on PATH or at the WinGet Links location/);
});

test('mixAudio: the muxed output keeps the original video stream, the subtitle track, and carries a new audio track at the clip\'s own start time', needTools, () => {
  const dir = framesDir('mix', 6, 64, 48);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-mix-out-'));
  try {
    const video = path.join(out, 'recording.mp4');
    const srt = path.join(out, 'recording.srt');
    fs.writeFileSync(srt, rec.toSrt(rec.buildCues([{ text: 'step', check: 'ok', start: 0, end: 3 }])));
    rec.encode({ ffmpeg, output: video, frames: { dir, pattern: '%05d.png', fps: 2 }, subtitle: { srtFile: srt } });

    // A short silent wav clip, 16-bit PCM mono at 24kHz (the rate kokoro renders at).
    const wav = path.join(out, 'clip.wav');
    const sampleRate = 24000, seconds = 1;
    const samples = sampleRate * seconds;
    const dataSize = samples * 2;
    const header = Buffer.alloc(44);
    header.write('RIFF', 0); header.writeUInt32LE(36 + dataSize, 4); header.write('WAVE', 8);
    header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
    header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
    header.write('data', 36); header.writeUInt32LE(dataSize, 40);
    fs.writeFileSync(wav, Buffer.concat([header, Buffer.alloc(dataSize)]));

    const narrated = path.join(out, 'narrated.mp4');
    rec.mixAudio({ ffmpeg, output: narrated, video, clips: [{ file: wav, startSec: 0.5 }], stdio: 'ignore' });

    const probe = rec.probeMedia(ffprobe, narrated);
    assert.strictEqual(probe.video.width, 64);
    assert.strictEqual(probe.video.frames, 6);
    assert.strictEqual(probe.subtitles.length, 1, 'the subtitle track survives the mux');
    const streams = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name', '-of', 'json', narrated], { encoding: 'utf8' })).streams;
    assert.ok(streams.some((s) => s.codec_type === 'audio'), 'the muxed file carries an audio stream');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('no demo runner defines its own ffmpeg finder or libx264 encode, and each requires the shared module (AC 7)', () => {
  const runners = ['run-beads-ui-demo.js', 'run-dispatch-graph-v4-demo.js', 'run-reliability-demo.js', 'run-dispatch-layout-demo.js', 'run-terminal-sessions-demo.js', 'run-review-demo.js', 'run-unattended-demo.js'];
  for (const f of runners) {
    const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
    assert.match(src, /require\('\.\/recorder(\.js)?'\)/, `${f} requires the shared recorder`);
    assert.doesNotMatch(src, /findFfmpeg|findTool\(|libx264/, `${f} has no private finder or encode`);
  }
});
