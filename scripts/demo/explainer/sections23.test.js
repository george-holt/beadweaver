'use strict';

// The explainer film's sections 2 and 3 take (bw-zdzd.4): `--section 2,3` is one take whose beats are held for the
// explainer script's own windows, and its clicks.json must hold one valid entry per scripted click. The take starts
// from an empty store, so the beads appear only on the planning chat's `yes`, as in Dale's section 2 (bw-vjtr).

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

test('each beat is held for its narration, as the film cuts it: the clip and its tail, less the recall before section 3 (bw-zdzd.7)', () => {
  const { footageHolds } = require('./assemble');
  const { voicedBeats } = require('./align');
  const holds = s.beatHolds();
  assert.deepStrictEqual(holds, footageHolds(voicedBeats().beats).sections23);
  assert.deepStrictEqual(Object.keys(holds), ['idea', 'plan', 'read', 'confirm']);
  for (const [mark, seconds] of Object.entries(holds)) assert.ok(seconds > 0, `${mark} ${seconds}`);
});

test('clicks.json is checked against clicks.js and against the number of scripted clicks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer-clicks-'));
  try {
    const click = (t) => ({ t, rect: { x: 10, y: 20, width: 30, height: 40 }, label: `c${t}` });
    const write = (clicks) => fs.writeFileSync(path.join(dir, 'clicks.json'), JSON.stringify({ version: 1, width: 3840, height: 2088, clicks }));
    // Open Dispatch and its Dispatch tab (section 2), `yes` typed into the planning chat and Open Dispatch (section 3).
    write(Array.from({ length: s.SCRIPTED_CLICKS }, (_, i) => click(i)));
    assert.strictEqual(s.checkClicks(dir).clicks.length, 4);
    write([click(0)]);
    assert.throws(() => s.checkClicks(dir), /1 clicks, the scenario scripts 4/);
    write([click(2), click(1)]);
    assert.throws(() => s.checkClicks(dir), /time order/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
