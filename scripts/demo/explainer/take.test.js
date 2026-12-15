'use strict';
// The one-command explainer take (bw-kvgr): the step order and the reuse-versus-regenerate decision are pure.
const test = require('node:test');
const assert = require('node:assert');
const { planTake, describeStep, executeSteps, parseTakeArgs, STEP_ORDER } = require('./take');

const clip = (file, current = true, reason = 'script.md text, voice or engine changed') => ({ file, current, ...(current ? {} : { reason }) });
const current = {
  clips: [clip('01-a.wav'), clip('02-b.wav')],
  words: [{ file: '01-a.wav', current: true }, { file: '02-b.wav', current: true }],
  slides: { current: true },
  force: false,
};
const byId = (steps) => Object.fromEntries(steps.map((s) => [s.id, s]));

test('every step runs in the order narration, word timings, slides, the screen takes, the cold open, assembly, review film', () => {
  assert.deepStrictEqual(planTake(current).map((s) => s.id), ['narration', 'word-timings', 'slides', 'terminals', 'sections23', 'sections457', 'cold-open-scenes', 'cold-open', 'assemble', 'review']);
  assert.deepStrictEqual(STEP_ORDER, planTake(current).map((s) => s.id));
});

test('all current: narration, word timings and slides are reused, the screen takes are recorded fresh', () => {
  const s = byId(planTake(current));
  assert.strictEqual(s.narration.action, 'reuse');
  assert.strictEqual(s['word-timings'].action, 'reuse');
  assert.strictEqual(s.slides.action, 'reuse');
  for (const id of ['terminals', 'sections23', 'sections457', 'cold-open-scenes']) assert.strictEqual(s[id].action, 'record');
  assert.strictEqual(s['cold-open'].action, 'run');
  assert.strictEqual(s.assemble.action, 'run');
  assert.strictEqual(s.review.action, 'run');
});

test('one stale clip: only narration and that clip\'s word timings regenerate, and the line names the clip and why', () => {
  const plan = planTake({
    ...current,
    clips: [clip('01-a.wav'), clip('02-b.wav', false, 'script.md text, voice or engine changed')],
    words: [{ file: '01-a.wav', current: true }, { file: '02-b.wav', current: true }],
  });
  const s = byId(plan);
  assert.strictEqual(s.narration.action, 'regenerate');
  assert.deepStrictEqual(s.narration.files, ['02-b.wav']);
  assert.match(describeStep(s.narration), /regenerated.*02-b\.wav.*script\.md text, voice or engine changed/);
  // Its old words belong to the old clip, so they are stale although words.json still holds an entry.
  assert.strictEqual(s['word-timings'].action, 'regenerate');
  assert.deepStrictEqual(s['word-timings'].files, ['02-b.wav']);
  assert.strictEqual(s.slides.action, 'reuse');
  assert.match(describeStep(s.slides), /reused/);
});

test('a clip whose words.json entry no longer matches its bytes regenerates its timings only', () => {
  const s = byId(planTake({ ...current, words: [{ file: '01-a.wav', current: false, reason: 'words.json sha256 differs from the clip' }, { file: '02-b.wav', current: true }] }));
  assert.strictEqual(s.narration.action, 'reuse');
  assert.strictEqual(s['word-timings'].action, 'regenerate');
  assert.deepStrictEqual(s['word-timings'].files, ['01-a.wav']);
  assert.match(describeStep(s['word-timings']), /01-a\.wav.*sha256/);
});

test('missing slides: slides regenerate with the reason, everything else is reused', () => {
  const s = byId(planTake({ ...current, slides: { current: false, reason: 'slides.json missing' } }));
  assert.strictEqual(s.slides.action, 'regenerate');
  assert.match(describeStep(s.slides), /regenerated.*slides\.json missing/);
  assert.strictEqual(s.narration.action, 'reuse');
  assert.strictEqual(s['word-timings'].action, 'reuse');
});

test('--force regenerates every clip, every word timing and every slide, even when all are current', () => {
  const s = byId(planTake({ ...current, force: true }));
  assert.strictEqual(s.narration.action, 'regenerate');
  assert.deepStrictEqual(s.narration.files, ['01-a.wav', '02-b.wav']);
  assert.strictEqual(s['word-timings'].action, 'regenerate');
  assert.deepStrictEqual(s['word-timings'].files, ['01-a.wav', '02-b.wav']);
  assert.strictEqual(s.slides.action, 'regenerate');
  assert.match(describeStep(s.narration), /--force/);
  assert.strictEqual(s.terminals.action, 'record');
});

test('parseTakeArgs: no arguments is the default mode, --force is the one flag, --keep passes through, anything else is refused naming --assemble', () => {
  assert.deepStrictEqual(parseTakeArgs([]), { force: false, keep: false });
  assert.deepStrictEqual(parseTakeArgs(['--force', '--keep']), { force: true, keep: true });
  assert.throws(() => parseTakeArgs(['--wat']), /--assemble <take-dir>/);
});

test('a failing step stops the run, names the step and runs nothing after it', async () => {
  const ran = [];
  const steps = planTake(current);
  const runners = Object.fromEntries(STEP_ORDER.map((id) => [id, async () => {
    ran.push(id);
    if (id === 'sections23') throw new Error('the bead panel never lit');
  }]));
  await assert.rejects(executeSteps(steps, runners, () => {}), (e) => {
    assert.strictEqual(e.step, 'sections23');
    assert.match(e.message, /sections23.*the bead panel never lit/);
    return true;
  });
  assert.deepStrictEqual(ran, ['narration', 'word-timings', 'slides', 'terminals', 'sections23']);
});

/** A demo folder holding script.md and, when `recorded`, the user's recording cut into voiceover/ (clips, voiceover.json and the cold open's line). */
function recordedDemoDir({ recorded = true, coldOpen = true, changedText = false } = {}) {
  const fs = require('node:fs');
  const path = require('node:path');
  const { textKey } = require('./align');
  const dir = demoDirWith({ 'script.md': '## 0. Open (0:00-0:04)\n\n**Screen:** a slide.\n\n**Narration:**\n\n> First line.\n\n## 1. Close (0:04-0:07)\n\n**Screen:** another slide.\n\n**Narration:**\n\n> Second line.\n' });
  if (!recorded) return dir;
  fs.mkdirSync(path.join(dir, 'voiceover'));
  fs.writeFileSync(path.join(dir, 'voiceover', '01-a.wav'), 'x');
  fs.writeFileSync(path.join(dir, 'voiceover', '02-b.wav'), 'x');
  if (coldOpen) fs.writeFileSync(path.join(dir, 'voiceover', '00-cold-open.wav'), 'x');
  fs.writeFileSync(path.join(dir, 'voiceover.json'), JSON.stringify({ beats: [
    { file: '01-a.wav', textKey: textKey('First line.'), cutStart: 0, cutEnd: 1 },
    { file: '02-b.wav', textKey: textKey(changedText ? 'Second line, as first written.' : 'Second line.'), cutStart: 1, cutEnd: 2 },
  ] }));
  return dir;
}

test('a film run with no recording stops before filming, says how to fix it and how to ask for the generated voice, and never falls back (bw-teyu)', () => {
  const fs = require('node:fs');
  const { currentState } = require('./take');
  for (const [what, opts, fix] of [
    ['missing', { recorded: false }, /no voiceover\.json; run: npm run demo:align-voiceover/],
    ['stale against script.md', { changedText: true }, /beat 2's text changed since the voiceover was aligned; re-record it or re-align/],
    ['without the cold open\'s line', { coldOpen: false }, /00-cold-open\.wav is missing.*npm run demo:align-voiceover -- --cold-open/],
  ]) {
    const dir = recordedDemoDir(opts);
    try {
      assert.throws(() => currentState({ demoDir: dir, source: 'voiceover' }), (e) => {
        assert.match(e.message, /recorded voice is the default, and it cannot be used|recorded voice is the default, and the cold open/, what);
        assert.match(e.message, fix, what);
        assert.match(e.message, /BW_NARRATION=kokoro/, what);
        return true;
      });
      assert.strictEqual(fs.existsSync(`${dir}/narration`), false, `${what}: nothing was generated`);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('a film run with the recorded voice generates no Kokoro clip, even with --force (bw-teyu)', () => {
  const fs = require('node:fs');
  const { currentState } = require('./take');
  const dir = recordedDemoDir();
  try {
    const state = currentState({ demoDir: dir, source: 'voiceover' });
    assert.strictEqual(state.source, 'voiceover');
    assert.deepStrictEqual(state.clips, [], 'no Kokoro clip is a candidate');
    assert.deepStrictEqual(state.words.map((w) => w.file), ['01-a.wav', '02-b.wav', 'cold-open/00-cold-open.wav']);
    for (const force of [false, true]) {
      const s = byId(planTake({ ...state, force }));
      assert.strictEqual(s.narration.action, 'reuse', `force ${force}`);
      assert.deepStrictEqual(s.narration.files, []);
      assert.match(describeStep(s.narration), /reused.*recorded voice.*no clip is generated/);
    }
    // --force still re-reads the timings of the recording, which is transcription, not generation.
    assert.deepStrictEqual(byId(planTake({ ...state, force: true }))['word-timings'].files, ['01-a.wav', '02-b.wav', 'cold-open/00-cold-open.wav']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('BW_NARRATION=kokoro keeps the generated voice for the take: its clips are planned and --force regenerates them (bw-teyu)', () => {
  const { currentState } = require('./take');
  const s = currentState({ source: 'kokoro' });
  assert.strictEqual(s.source, 'kokoro');
  assert.ok(s.clips.length > 0);
  assert.strictEqual(byId(planTake({ ...current, force: true, source: 'kokoro' })).narration.action, 'regenerate');
});

test('currentState reads the committed narration, word timings and slides without writing anything', () => {
  const { currentState } = require('./take');
  const s = currentState({ source: 'kokoro' });
  assert.ok(s.clips.length > 0);
  assert.strictEqual(s.clips.length, s.words.length);
  assert.strictEqual(typeof s.slides.current, 'boolean');
  for (const c of [...s.clips, ...s.words]) assert.ok(c.current || c.reason, `${c.file} is stale with no reason`);
  if (!s.slides.current) assert.ok(s.slides.reason);
  assert.deepStrictEqual(s.clips.map((c) => c.file).filter((f) => f.startsWith('cold-open/')), ['cold-open/01-cold-open.wav'], 'the cold open\'s clip is checked with the explainer\'s');
});

test('a take that finished without its cold open as a video of its own is a failure naming it (bw-djga)', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { OUTPUTS, runTake } = require('./take');
  assert.ok(OUTPUTS.includes('cold-open/film.mp4'));
  const dir = demoDirWith({ 'take-1/a.log': 'x' });
  try {
    const take = path.join(dir, 'take-1');
    const runners = Object.fromEntries(STEP_ORDER.map((id) => [id, async () => {}]));
    runners.assemble = async () => { for (const f of OUTPUTS.filter((o) => !o.startsWith('cold-open'))) fs.writeFileSync(path.join(take, f), 'x'); };
    await assert.rejects(runTake({ steps: planTake(current), runners, take, log: () => {} }), /without cold-open\/film\.mp4/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('slidesState: no slides.json is missing slides, a manifest equal to the plan with every png is current, any drift is stale', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { slidesState } = require('./take');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-slides-state-'));
  const deps = { planSlides: () => 'plan', manifestOf: () => [{ id: 'a', file: '01-a.png' }], SCRIPT: __filename, slidesDir: dir };
  try {
    assert.deepStrictEqual(slidesState(deps), { current: false, reason: 'slides.json missing' });
    fs.writeFileSync(path.join(dir, 'slides.json'), JSON.stringify({ slides: [{ id: 'a', file: '01-a.png' }] }));
    assert.match(slidesState(deps).reason, /1 slide\(s\) missing/);
    fs.writeFileSync(path.join(dir, '01-a.png'), 'x');
    assert.deepStrictEqual(slidesState(deps), { current: true });
    fs.writeFileSync(path.join(dir, 'slides.json'), JSON.stringify({ slides: [{ id: 'b', file: '01-a.png' }] }));
    assert.match(slidesState(deps).reason, /other slides/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('executeSteps logs one line per input saying reused or regenerated and why', async () => {
  const lines = [];
  await executeSteps(planTake({ ...current, slides: { current: false, reason: 'slides.json missing' } }), Object.fromEntries(STEP_ORDER.map((id) => [id, async () => {}])), (l) => lines.push(l));
  assert.ok(lines.some((l) => /^explainer take: narration reused/.test(l)));
  assert.ok(lines.some((l) => /^explainer take: slides regenerated: slides\.json missing/.test(l)));
});

function demoDirWith(files) {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-failedtake-'));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}

test('a failed take keeps its logs and recordings in take-failed-<n>, the message names it, and the next take gets the same number (bw-crxk)', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { runTake } = require('./take');
  const { nextTake } = require('./run');
  const dir = demoDirWith({ 'take-3/sections457/console.log': 'log', 'take-3/terminals/part.mp4': 'x', 'take-2/film.mp4': 'x' });
  try {
    const take = nextTake(dir);
    assert.strictEqual(take, path.join(dir, 'take-4'));
    const runners = Object.fromEntries(STEP_ORDER.map((id) => [id, async () => {
      if (id === 'sections23') { fs.mkdirSync(path.join(take, 'sections23'), { recursive: true }); fs.writeFileSync(path.join(take, 'sections23', 'console.log'), 'kept'); }
      if (id === 'assemble') throw new Error('the check failed');
    }]));
    await assert.rejects(runTake({ steps: planTake(current), runners, take, log: () => {} }), (e) => {
      const kept = path.join(dir, 'take-failed-4');
      assert.strictEqual(e.kept, kept);
      assert.match(e.message, /step assemble failed: the check failed/);
      assert.ok(e.message.includes(kept), e.message);
      assert.ok(e.message.includes(`--assemble ${kept}`), e.message);
      return true;
    });
    assert.strictEqual(fs.readFileSync(path.join(dir, 'take-failed-4', 'sections23', 'console.log'), 'utf8'), 'kept');
    assert.strictEqual(fs.existsSync(path.join(dir, 'take-4')), false);
    assert.strictEqual(nextTake(dir), path.join(dir, 'take-4'), 'the failed take did not use up take-4');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('keepFailedTake: a folder with no file is removed, and a second failure of the same number gets its own folder', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { keepFailedTake } = require('./take');
  const dir = demoDirWith({ 'take-1/a.log': 'x', 'take-failed-1/b.log': 'y' });
  try {
    assert.strictEqual(keepFailedTake(path.join(dir, 'take-1')), path.join(dir, 'take-failed-1-2'));
    fs.mkdirSync(path.join(dir, 'take-2', 'film-work'), { recursive: true });
    assert.strictEqual(keepFailedTake(path.join(dir, 'take-2')), undefined);
    assert.strictEqual(fs.existsSync(path.join(dir, 'take-2')), false);
    assert.strictEqual(keepFailedTake(path.join(dir, 'take-9')), undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
