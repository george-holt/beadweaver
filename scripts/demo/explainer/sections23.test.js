'use strict';

// The explainer film's Intent and State take (bw-zdzd.4; draft 1.3's sections 3 and 4, bw-zdzd.9): `--section 2,3` is
// one take whose beats are held for the narration, and its clicks.json must hold one valid entry per scripted click. The
// take starts from an empty store, so the beads appear only on the planning chat's `yes`, as in Dale's section 2 (bw-vjtr).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const s = require('./sections23');
const run = require('./run');

test('--section 2,3 picks the sections 2-3 take and leaves the rest of the arguments for it', () => {
  assert.deepStrictEqual(run.parseSections(['--section', '2,3', '--record', '--out', 'x']), { sections: ['2', '3'], rest: ['--record', '--out', 'x'] });
  assert.throws(() => run.parseSections(['--section', '2']), /2,3/);
  assert.throws(() => run.parseSections(['--section', '4']), /2,3/);
  assert.throws(() => run.parseSections(['--record']), /usage/);
});

test('each beat is held for its narration, as the film cuts it: the clip and its tail, less the recall before it (bw-zdzd.7)', () => {
  const { footageHolds } = require('./assemble');
  const { voicedBeats } = require('./align');
  const holds = s.beatHolds();
  assert.deepStrictEqual(holds, footageHolds(voicedBeats().beats).sections23);
  assert.deepStrictEqual(Object.keys(holds), ['request', 'questions', 'spec', 'review', 'plan', 'blocks', 'state'], 'the spec-driven sequence (bw-yhez), the plan beat split in two (bw-kcmp)');
  for (const [mark, seconds] of Object.entries(holds)) assert.ok(seconds > 0, `${mark} ${seconds}`);
});

test('clicks.json is checked against clicks.js and against the number of scripted clicks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer-clicks-'));
  try {
    const click = (t) => ({ t, rect: { x: 10, y: 20, width: 30, height: 40 }, label: `c${t}` });
    const write = (clicks) => fs.writeFileSync(path.join(dir, 'clicks.json'), JSON.stringify({ version: 1, width: 3840, height: 2088, clicks }));
    // The request, four answers, the preview, the user's line and its save, /plan-epic, the Blocks lines, yes, Open Dispatch
    // (typed, then picked), its Dependencies tab and the bead panel (bw-ccnp, bw-kcmp).
    write(Array.from({ length: s.SCRIPTED_CLICKS }, (_, i) => click(i)));
    assert.strictEqual(s.checkClicks(dir).clicks.length, 15);
    write([click(0)]);
    assert.throws(() => s.checkClicks(dir), /1 clicks, the scenario scripts 15/);
    write([click(2), click(1)]);
    assert.throws(() => s.checkClicks(dir), /time order/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every phrase the take acts on is spoken in its beat, in the order the take acts (bw-zdzd.9)', () => {
  const { cueAt } = require('./cues');
  const cues = s.beatCues();
  assert.deepStrictEqual(Object.keys(s.CUES), Object.keys(s.beatHolds()));
  for (const [mark, phrases] of Object.entries(s.CUES)) {
    const at = Object.values(phrases).map((p) => cueAt(cues[mark], p));
    for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], `${mark}: "${Object.values(phrases)[i]}" comes after "${Object.values(phrases)[i - 1]}"`);
  }
});

test('"spec-driven development" is the lower third, shown for four seconds on the words that say it (bw-yhez AC1)', () => {
  const script = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'script.md'), 'utf8');
  assert.strictEqual(s.LOWER_THIRD_TEXT, 'Spec-driven development');
  assert.ok(script.includes(`**${s.LOWER_THIRD_TEXT}**`), 'the script directs it');
  assert.strictEqual(s.LOWER_THIRD_SECONDS, 4);
  assert.match(s.CUES.spec.lower, /^spec-driven development$/i, 'and it lands as the narration says it');
});

test('the take empties the store and has no spec: the session writes the spec and its yes creates the eight-piece epic (bw-yhez AC2, bw-kcmp)', () => {
  assert.deepStrictEqual(s.CHILDREN, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `demo-hello.${n}`));
  assert.strictEqual(s.README_BEAD, 'demo-hello.8');
});

test('the plan beat is split: the printed plan, then its Blocks lines held before yes, both spoken in that one beat (bw-kcmp AC3)', () => {
  const { cueAt } = require('./cues');
  const cues = s.beatCues();
  assert.deepStrictEqual(Object.keys(s.CUES.plan), ['plan', 'line']);
  assert.deepStrictEqual(Object.keys(s.CUES.blocks), ['blocks', 'yes'], 'yes is typed after the Blocks lines, not before');
  // The second mark's cues are timed from where its footage starts, so it never asks for a word the plan mark already passed.
  assert.ok(cueAt(cues.blocks, s.CUES.blocks.blocks) >= 0 && cueAt(cues.blocks, s.CUES.blocks.yes) > cueAt(cues.blocks, s.CUES.blocks.blocks));
  const holds = s.beatHolds();
  assert.ok(holds.blocks >= 3, `the Blocks lines are on screen at least 3 s: ${holds.blocks}`);
});
