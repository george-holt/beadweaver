'use strict';
// Tests for the subtitle track of scripts/demo/recorder.js (bw-zssc AC 1, 3): steps -> cues -> .srt -> ffmpeg arguments.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const rec = require('./recorder');
const { framesDir } = require('./recorder-fixtures');

const ffmpeg = rec.findTool('ffmpeg');
const ffprobe = rec.findTool('ffprobe');
const needTools = ffmpeg && ffprobe ? {} : { skip: 'ffmpeg/ffprobe not found' };

const steps3 = [
  { text: '1. Graph first and default', check: 'ok', start: 0, end: 7.5 },
  { text: '7. One 7-state bar: labels move to hover when narrow', check: 'KNOWN DEFECT', known: 'bw-wnbc', note: 'the graph draws no cards at this width', start: 7.5, end: 14 },
  { text: '6. Drag an epic to another priority group', check: 'FAIL', note: 'P1 -> P1', start: 14, end: 20.25 },
];

test('buildCues makes one cue per step, numbered Step n/total, timed to the step span', () => {
  const cues = rec.buildCues(steps3);
  assert.strictEqual(cues.length, 3);
  assert.deepStrictEqual(cues.map((c) => [c.start, c.end]), [[0, 7.5], [7.5, 14], [14, 20.25]]);
  assert.ok(cues[0].text.startsWith('Step 1/3'), cues[0].text);
  assert.ok(cues[2].text.startsWith('Step 3/3'), cues[2].text);
  assert.ok(cues[0].text.includes('1. Graph first and default'));
});

test('a passing check says OK in words', () => {
  assert.match(rec.buildCues(steps3)[0].text, /CHECK OK/);
});

test('a failed check has the word FAIL in its cue, with the note', () => {
  const t = rec.buildCues(steps3)[2].text;
  assert.match(t, /CHECK FAIL/);
  assert.ok(t.includes('P1 -> P1'));
});

test('a known defect has the words KNOWN DEFECT and the bead in its cue, with the note', () => {
  const t = rec.buildCues(steps3)[1].text;
  assert.match(t, /CHECK KNOWN DEFECT bw-wnbc/);
  assert.ok(t.includes('the graph draws no cards at this width'));
});

test('a step with no check result carries no CHECK word', () => {
  assert.strictEqual(rec.buildCues([{ text: 'Look at the bar', start: 0, end: 1 }])[0].text, 'Step 1/1\nLook at the bar');
});

test('buildCues rejects a step that does not end after it starts, and an unknown check word', () => {
  assert.throws(() => rec.buildCues([{ text: 'x', start: 2, end: 2 }]), /end/);
  assert.throws(() => rec.buildCues([{ text: 'x', check: 'maybe', start: 0, end: 1 }]), /check/);
});

test('toSrt writes numbered cues with HH:MM:SS,mmm times and a blank line after each', () => {
  const srt = rec.toSrt([{ start: 0, end: 7.5, text: 'a\nb' }, { start: 3661.25, end: 3662, text: 'c' }]);
  assert.strictEqual(srt, '1\n00:00:00,000 --> 00:00:07,500\na\nb\n\n2\n01:01:01,250 --> 01:01:02,000\nc\n\n');
});

test('parseSrt reads back what toSrt wrote', () => {
  const cues = rec.buildCues(steps3);
  assert.deepStrictEqual(rec.parseSrt(rec.toSrt(cues)), cues);
});

test('buildEncodeArgs with a subtitle adds the srt input, a default-on mov_text track, and maps video then subtitle', () => {
  const args = rec.buildEncodeArgs({ output: 'o.mp4', frames: { dir: 'f', pattern: '%05d.png', fps: 2 }, subtitle: { srtFile: 'r.srt' } });
  assert.deepStrictEqual(args, [
    '-y', '-loglevel', 'error', '-framerate', '2', '-i', path.join('f', '%05d.png'), '-i', 'r.srt',
    '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20',
    '-map', '0:v:0', '-map', '1:0', '-c:s', 'mov_text', '-disposition:s:0', 'default', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=What to validate', 'o.mp4',
  ]);
});

test('the same subtitle option works on a concat build', () => {
  const args = rec.buildEncodeArgs({ output: 'o.mp4', concat: { listFile: 'l.txt', filters: ['a', 'b'], rate: 2 }, subtitle: { srtFile: 'r.srt' } });
  assert.deepStrictEqual(args.slice(0, 12), ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'l.txt', '-i', 'r.srt', '-vf']);
  assert.ok(args.includes('mov_text'));
});

test('captionSteps converts frame spans to seconds at the encode frame rate, and gives a step with no frames one frame', () => {
  const out = rec.captionSteps([{ text: 'a', check: 'ok', startFrame: 0, endFrame: 15 }, { text: 'b', startFrame: 15, endFrame: 15 }], 2);
  assert.deepStrictEqual(out.map((s) => [s.start, s.end]), [[0, 7.5], [7.5, 8]]);
  assert.strictEqual(out[0].check, 'ok');
});

test('recordFrames with captions embeds a default-on mov_text track, one cue per step, and writes the sidecar recording.srt', needTools, () => {
  const dir = framesDir('cap', 8, 120, 80);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rec-out-'));
  try {
    const captions = [{ text: 'first', check: 'ok', start: 0, end: 2 }, { text: 'second', check: 'KNOWN DEFECT', known: 'bw-wnbc', start: 2, end: 4 }];
    const result = rec.recordFrames({ framesDir: dir, outDir: out, fps: 2, captions, log: () => {} });
    assert.deepStrictEqual(result.probe.subtitles, [{ codec: 'mov_text', default: true, language: 'eng' }]);
    assert.strictEqual(result.probe.video.width, 120);
    assert.strictEqual(result.cues, 2);
    const sidecar = fs.readFileSync(path.join(out, 'recording.srt'), 'utf8');
    assert.strictEqual(sidecar, rec.toSrt(rec.buildCues(captions)));
    const embedded = rec.extractSubtitles(ffmpeg, path.join(out, 'recording.mp4'));
    assert.deepStrictEqual(rec.parseSrt(embedded), rec.parseSrt(sidecar));
    assert.strictEqual(rec.parseSrt(embedded).length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('recordFrames with captions leaves the video stream exactly as without them', needTools, () => {
  const dir = framesDir('capvid', 6, 121, 81);
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rec-out-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rec-out-'));
  try {
    const plain = rec.recordFrames({ framesDir: dir, outDir: a, fps: 2, log: () => {} });
    const capt = rec.recordFrames({ framesDir: dir, outDir: b, fps: 2, captions: [{ text: 'x', start: 0, end: 3 }], log: () => {} });
    assert.deepStrictEqual(capt.probe.video, plain.probe.video);
    assert.deepStrictEqual(plain.probe.subtitles, []);
    assert.strictEqual(fs.existsSync(path.join(a, 'recording.srt')), false);
  } finally {
    for (const d of [dir, a, b]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('recordFrames without ffmpeg but with captions still writes the sidecar recording.srt next to the gif', () => {
  const dir = framesDir('capgif', 2, 8, 6);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rec-out-'));
  try {
    rec.recordFrames({ framesDir: dir, outDir: out, fps: 2, gifFallback: { delayCs: 25, maxWidth: 900 }, tools: { ffmpeg: null, ffprobe: null }, captions: [{ text: 'x', start: 0, end: 1 }], log: () => {} });
    assert.ok(fs.existsSync(path.join(out, 'recording.srt')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});
