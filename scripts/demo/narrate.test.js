'use strict';
// Tests for scripts/demo/run-narrate.js (bw-dsnw): parsing script.md into beats, the clip cache key, the
// timing report, and the render.py JSON-lines protocol. The end-to-end render+mux pipeline (AC 3, 4) is
// covered separately, gated on the tts venv existing (see the bottom of this file).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const narrate = require('./run-narrate');
const rec = require('./recorder');
const { venvPython } = require('./tts-setup');

const FLAGSHIP_SCRIPT = path.join(__dirname, '..', '..', 'docs', 'demos', 'flagship', 'script.md');

/* ---------- parseTimecode / kebab ---------- */

test('parseTimecode reads m:ss as seconds', () => {
  assert.strictEqual(narrate.parseTimecode('0:00'), 0);
  assert.strictEqual(narrate.parseTimecode('1:05'), 65);
  assert.strictEqual(narrate.parseTimecode('3:25'), 205);
});

test('parseTimecode rejects a malformed timecode', () => {
  assert.throws(() => narrate.parseTimecode('bad'), /bad timecode/);
});

test('kebab makes a short lowercase hyphenated fragment from a heading', () => {
  assert.strictEqual(narrate.kebab('Elevator pitch'), 'elevator-pitch');
  assert.strictEqual(narrate.kebab('State of affairs, part two!'), 'state-of-affairs-part');
});

/* ---------- parseBeats, against the real flagship script ---------- */

test('parseBeats reads the flagship script into 11 beats, one per Screen/Narration pair (1 + 2 + 3 + 4 + 1 across sections 0-4)', () => {
  const { voice, beats } = narrate.parseBeats(fs.readFileSync(FLAGSHIP_SCRIPT, 'utf8'));
  assert.strictEqual(voice, null, 'the flagship script sets no voice: line, so the caller applies the default');
  assert.strictEqual(beats.length, 11);
});

test('parseBeats: beat 1 (section 0) has no explicit Screen range, so it takes the heading\'s own window', () => {
  const { beats } = narrate.parseBeats(fs.readFileSync(FLAGSHIP_SCRIPT, 'utf8'));
  const b = beats[0];
  assert.strictEqual(b.start, 0);
  assert.strictEqual(b.end, 20);
  assert.match(b.text, /^Today's developers are becoming dev managers/);
  assert.match(b.text, /start to finish\.$/);
});

test('parseBeats: section 1 has two beats with their own explicit Screen windows', () => {
  const { beats } = narrate.parseBeats(fs.readFileSync(FLAGSHIP_SCRIPT, 'utf8'));
  assert.strictEqual(beats[1].start, 20);
  assert.strictEqual(beats[1].end, 35);
  assert.match(beats[1].text, /four terminals/);
  assert.strictEqual(beats[2].start, 35);
  assert.strictEqual(beats[2].end, 65);
  assert.match(beats[2].text, /priced for a large one|product management is somebody else/);
});

test('parseBeats: the last beat (section 4\'s belief narration) stops before the un-narrated title-card Screen', () => {
  const { beats } = narrate.parseBeats(fs.readFileSync(FLAGSHIP_SCRIPT, 'utf8'));
  const last = beats[beats.length - 1];
  assert.strictEqual(last.start, 205);
  assert.strictEqual(last.end, 240);
  assert.match(last.text, /^Three things I believe/);
  assert.match(last.text, /cockpit should look like\.$/);
});

test('parseBeats reads an optional voice: line before the first heading', () => {
  const md = 'voice: af_sky\n\n## 0. Intro (0:00–0:10)\n\n**Screen:** x\n\n**Narration:**\n\n> hello\n';
  assert.strictEqual(narrate.parseBeats(md).voice, 'af_sky');
});

test('parseBeats skips a Screen with no Narration right after it (a title card)', () => {
  const md = '## 0. Intro (0:00–0:10)\n\n**Screen:** a\n\n**Narration:**\n\n> hi\n\n**Screen:** title card\n';
  assert.strictEqual(narrate.parseBeats(md).beats.length, 1);
});

/* ---------- cacheKey ---------- */

test('cacheKey changes when the text changes, voice and engine held fixed', () => {
  const a = narrate.cacheKey({ text: 'hello', voice: 'af_heart', engine: 'e1' });
  const b = narrate.cacheKey({ text: 'hello there', voice: 'af_heart', engine: 'e1' });
  assert.notStrictEqual(a, b);
});

test('cacheKey changes when the voice changes, text and engine held fixed', () => {
  const a = narrate.cacheKey({ text: 'hello', voice: 'af_heart', engine: 'e1' });
  const b = narrate.cacheKey({ text: 'hello', voice: 'af_sky', engine: 'e1' });
  assert.notStrictEqual(a, b);
});

test('cacheKey changes when the engine changes, text and voice held fixed', () => {
  const a = narrate.cacheKey({ text: 'hello', voice: 'af_heart', engine: 'e1' });
  const b = narrate.cacheKey({ text: 'hello', voice: 'af_heart', engine: 'e2' });
  assert.notStrictEqual(a, b);
});

test('cacheKey is stable for the same inputs', () => {
  const a = narrate.cacheKey({ text: 'hello', voice: 'af_heart', engine: 'e1' });
  const b = narrate.cacheKey({ text: 'hello', voice: 'af_heart', engine: 'e1' });
  assert.strictEqual(a, b);
});

/* ---------- manifest / clipsNeedingRender ---------- */

test('clipsNeedingRender: a beat with no manifest entry needs rendering', () => {
  const beats = [{ file: 'a.wav', key: 'k1' }];
  assert.deepStrictEqual(narrate.clipsNeedingRender(beats, {}, os.tmpdir()), beats);
});

test('clipsNeedingRender: a beat whose key matches the manifest and whose file exists is skipped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.wav'), '');
    const beats = [{ file: 'a.wav', key: 'k1' }];
    assert.deepStrictEqual(narrate.clipsNeedingRender(beats, { 'a.wav': { key: 'k1' } }, dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clipsNeedingRender: a changed key needs rendering even though the old file is still there', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.wav'), '');
    const beats = [{ file: 'a.wav', key: 'k2' }];
    assert.deepStrictEqual(narrate.clipsNeedingRender(beats, { 'a.wav': { key: 'k1' } }, dir), beats);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clipsNeedingRender: a matching key but a missing file still needs rendering', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-'));
  try {
    const beats = [{ file: 'a.wav', key: 'k1' }];
    assert.deepStrictEqual(narrate.clipsNeedingRender(beats, { 'a.wav': { key: 'k1' } }, dir), beats);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('saveManifest then loadManifest round-trips', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-'));
  try {
    narrate.saveManifest(dir, { 'a.wav': { key: 'k1', duration: 3.2 } });
    assert.deepStrictEqual(narrate.loadManifest(dir), { 'a.wav': { key: 'k1', duration: 3.2 } });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadManifest returns {} for a missing or unreadable manifest', () => {
  assert.deepStrictEqual(narrate.loadManifest(path.join(os.tmpdir(), 'bw-narrate-does-not-exist')), {});
});

/* ---------- timing report ---------- */

test('timingReport flags a clip longer than its window, with the overrun in seconds', () => {
  const beats = [{ index: 1, slug: 'elevator-pitch', start: 0, end: 20, duration: 25.4 }];
  const [row] = narrate.timingReport(beats);
  assert.strictEqual(row.overrun, true);
  assert.strictEqual(row.overrunSeconds, 5.4);
});

test('timingReport does not flag a clip that fits its window', () => {
  const beats = [{ index: 2, slug: 'state-of-affairs', start: 20, end: 35, duration: 12 }];
  const [row] = narrate.timingReport(beats);
  assert.strictEqual(row.overrun, false);
  assert.strictEqual(row.overrunSeconds, 0);
});

test('timingReport does not flag a clip exactly as long as its window', () => {
  const beats = [{ index: 3, slug: 'x', start: 0, end: 10, duration: 10 }];
  assert.strictEqual(narrate.timingReport(beats)[0].overrun, false);
});

test('formatTimingReport prints OVERRUN with the seconds over for a flagged beat, and nothing for one that fits', () => {
  const rows = narrate.timingReport([
    { index: 1, slug: 'elevator-pitch', start: 0, end: 20, duration: 25.4 },
    { index: 2, slug: 'fits', start: 20, end: 35, duration: 12 },
  ]);
  const text = narrate.formatTimingReport(rows);
  assert.match(text, /01 elevator-pitch.*OVERRUN \+5\.4s/);
  assert.doesNotMatch(text.split('\n')[1], /OVERRUN/);
});

/* ---------- renderClips (the render.py JSON-lines protocol, with an injected fake process) ---------- */

test('renderClips sends one JSON line per request and parses one JSON line per result, in order', () => {
  const requests = [{ text: 'a', voice: 'af_heart', out: 'a.wav' }, { text: 'b', voice: 'af_heart', out: 'b.wav' }];
  let sentInput;
  const run = (input) => {
    sentInput = input;
    return { status: 0, stdout: '{"out":"a.wav","duration":1.2}\n{"out":"b.wav","duration":2.3}\n', stderr: '' };
  };
  const results = narrate.renderClips(requests, { run });
  assert.strictEqual(sentInput, '{"text":"a","voice":"af_heart","out":"a.wav"}\n{"text":"b","voice":"af_heart","out":"b.wav"}\n');
  assert.deepStrictEqual(results, [{ out: 'a.wav', duration: 1.2 }, { out: 'b.wav', duration: 2.3 }]);
});

test('renderClips returns [] without spawning anything when there is nothing to render', () => {
  let called = false;
  narrate.renderClips([], { run: () => { called = true; return { status: 0, stdout: '' }; } });
  assert.strictEqual(called, false);
});

test('renderClips throws on a non-zero exit, with stderr in the message', () => {
  const run = () => ({ status: 1, stdout: '', stderr: 'CUDA out of memory' });
  assert.throws(() => narrate.renderClips([{ text: 'a', voice: 'v', out: 'a.wav' }], { run }), /exited 1.*CUDA out of memory/s);
});

test('renderClips throws when a result line itself carries an error', () => {
  const run = () => ({ status: 0, stdout: '{"error":"unknown voice af_bogus"}\n', stderr: '' });
  assert.throws(() => narrate.renderClips([{ text: 'a', voice: 'af_bogus', out: 'a.wav' }], { run }), /unknown voice af_bogus/);
});

test('defaultRun throws a clear error naming demo:tts-setup when the venv is missing', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-home-'));
  const prev = process.env.BEADWEAVER_HOME;
  process.env.BEADWEAVER_HOME = home;
  try {
    assert.throws(() => narrate.defaultRun('{}\n'), /npm run demo:tts-setup/);
  } finally {
    if (prev === undefined) delete process.env.BEADWEAVER_HOME; else process.env.BEADWEAVER_HOME = prev;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/* ---------- CLI arg parsing / take resolution ---------- */

test('parseArgs reads the demo, --take and --voice', () => {
  assert.deepStrictEqual(narrate.parseArgs(['flagship', '--take', '2', '--voice', 'af_sky']), { demo: 'flagship', take: '2', voice: 'af_sky', force: false });
});

test('parseArgs defaults take and voice to null when not given', () => {
  assert.deepStrictEqual(narrate.parseArgs(['flagship']), { demo: 'flagship', take: null, voice: null, force: false });
});

test('parseArgs reads --force: every clip is voiced again whatever the cache says (bw-kvgr)', () => {
  assert.deepStrictEqual(narrate.parseArgs(['explainer', '--force']), { demo: 'explainer', take: null, voice: null, force: true });
});

test('latestTake picks the highest take-N directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-takes-'));
  try {
    for (const n of [1, 3, 2]) fs.mkdirSync(path.join(dir, `take-${n}`));
    fs.mkdirSync(path.join(dir, 'narration')); // not a take-N dir; must be ignored
    assert.strictEqual(narrate.latestTake(dir), 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('latestTake throws a clear message when there is no take yet', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-notakes-'));
  try {
    assert.throws(() => narrate.latestTake(dir), /no take-N directory/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- end-to-end: render + mux + cache + timing, on a fixture demo (AC 3, 4) ---------- */

const ffmpeg = rec.findTool('ffmpeg');
const ffprobe = rec.findTool('ffprobe');
function kokoroImportable() {
  const python = venvPython();
  if (!fs.existsSync(python)) return false;
  const { spawnSync } = require('node:child_process');
  return spawnSync(python, ['-c', 'import kokoro'], { stdio: 'ignore' }).status === 0;
}
const haveVenv = kokoroImportable();
const e2e = ffmpeg && ffprobe && haveVenv ? {} : { skip: 'needs ffmpeg/ffprobe and a tts venv with kokoro installed (npm run demo:tts-setup)' };

test('demo:narrate end to end: renders one wav per beat, reports timing, muxes recording-narrated.mp4, leaves recording.mp4 untouched, and the second run is a full cache hit', e2e, async (t) => {
  t.timeout = 300000;
  const crypto = require('node:crypto');
  const demosRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-narrate-e2e-'));
  const demoDir = path.join(demosRoot, 'docs', 'demos', 'fixture-demo');
  const takeDir = path.join(demoDir, 'take-1');
  fs.mkdirSync(takeDir, { recursive: true });
  fs.writeFileSync(path.join(demoDir, 'script.md'), [
    '## 0. Only beat (0:00–0:03)',
    '',
    '**Screen:** a blank frame.',
    '',
    '**Narration:**',
    '',
    '> Hi.',
    '',
  ].join('\n'));
  const { framesDir } = require('./recorder-fixtures');
  const frames = framesDir('narrate-e2e', 6, 64, 48);
  try {
    rec.encode({ ffmpeg, output: path.join(takeDir, 'recording.mp4'), frames: { dir: frames, pattern: '%05d.png', fps: 2 } });
    const before = crypto.createHash('sha256').update(fs.readFileSync(path.join(takeDir, 'recording.mp4'))).digest('hex');

    const demosDirOverride = path.join(demosRoot, 'docs', 'demos');
    const run1 = narrate.main(['fixture-demo', '--take', '1'], () => {}, demosDirOverride);
    assert.strictEqual(run1.beats.length, 1);
    assert.ok(fs.existsSync(path.join(takeDir, 'narration', '01-only-beat.wav')));
    assert.ok(fs.existsSync(run1.narratedPath));
    const probe = rec.probeMedia(ffprobe, run1.narratedPath);
    assert.ok(probe.video, 'has a video stream');
    assert.ok(probe.duration > 0, 'has an audio/stream duration');

    const after = crypto.createHash('sha256').update(fs.readFileSync(path.join(takeDir, 'recording.mp4'))).digest('hex');
    assert.strictEqual(before, after, 'recording.mp4 must be byte-identical after narration');

    const lines = [];
    const run2 = narrate.main(['fixture-demo', '--take', '1'], (l) => lines.push(l), demosDirOverride);
    assert.ok(lines.some((l) => l.includes('1 beat(s); 0 clip(s) to render, 1 cache hit')), lines.join('\n'));
    assert.strictEqual(run2.beats[0].duration, run1.beats[0].duration);
  } finally {
    fs.rmSync(demosRoot, { recursive: true, force: true });
    fs.rmSync(frames, { recursive: true, force: true });
  }
});
