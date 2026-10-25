'use strict';

// The Dale cut's section runner (bw-dbjw.5): `--section 1` goes to section1.js, `--section 0,2` is one take whose beats
// are held for the script's own windows, and its clicks.json must hold one valid entry per scripted click. Section 2's
// take starts from an empty store, so the beads appear only on the planning chat's `yes` (bw-vjtr).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const s = require('./sections');

test('--section picks the runner and leaves the rest of the arguments for it', () => {
  assert.deepStrictEqual(s.parseSections(['--section', '0,2', '--record', '--out', 'x']), { sections: ['0', '2'], rest: ['--record', '--out', 'x'] });
  assert.deepStrictEqual(s.parseSections(['--section', '1']).sections, ['1']);
  assert.deepStrictEqual(s.parseSections(['--section', '3', '--record']), { sections: ['3'], rest: ['--record'] });
  assert.throws(() => s.parseSections(['--section', '2']), /1, 0,2 or 3/);
  assert.throws(() => s.parseSections(['--section', '0,1,2']), /1, 0,2 or 3/);
  assert.throws(() => s.parseSections(['--record']), /usage/);
});

test("each beat is held for its window in the script: 0:00-0:20, then section 2's 1:15-1:38-1:52-2:10", () => {
  assert.deepStrictEqual(s.beatHolds(), { coldOpen: 20, plan: 23, read: 14, confirm: 18 });
});

test("section 3's beats are held for 2:10-2:25-2:45-3:05-3:25, then section 4's for 3:25-4:00", () => {
  assert.deepStrictEqual(s.section3Holds(), { sling: 15, ask: 20, verify: 20, merge: 20, ending: 35 });
});

test("section 3's clicks.json is held to its own scripted count", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-dale-clicks3-'));
  try {
    const click = (t) => ({ t, rect: { x: 1, y: 2, width: 3, height: 4 }, label: `c${t}` });
    fs.writeFileSync(path.join(dir, 'clicks.json'), JSON.stringify({ version: 1, width: 3840, height: 2088, clicks: Array.from({ length: s.SECTION3_CLICKS }, (_, i) => click(i)) }));
    assert.strictEqual(s.checkClicks(dir, s.SECTION3_CLICKS).clicks.length, 9);
    assert.throws(() => s.checkClicks(dir), /9 clicks, the scenario scripts 3/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clicks.json is checked against clicks.js and against the number of scripted clicks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-dale-clicks-'));
  try {
    const click = (t) => ({ t, rect: { x: 10, y: 20, width: 30, height: 40 }, label: `c${t}` });
    const write = (clicks) => fs.writeFileSync(path.join(dir, 'clicks.json'), JSON.stringify({ version: 1, width: 3840, height: 2088, clicks }));
    write(Array.from({ length: s.SCRIPTED_CLICKS }, (_, i) => click(i)));
    // Section 2's three: `yes` typed into the planning chat, Open Dispatch, the panel's Dispatch tab.
    assert.strictEqual(s.checkClicks(dir).clicks.length, 3);
    write([click(0)]);
    assert.throws(() => s.checkClicks(dir), /1 clicks, the scenario scripts 3/);
    write([click(2), click(1)]);
    assert.throws(() => s.checkClicks(dir), /time order/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
