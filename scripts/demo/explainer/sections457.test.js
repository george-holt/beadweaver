'use strict';

// The explainer film's sections 4, 5 and 7 take (bw-zdzd.5): `--section 4,5,7` is one take whose beats are held for
// the explainer script's own windows, whose stand-in sessions keep the asking bead Working to the end, and whose
// clicks.json must hold one valid entry per scripted click.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const s = require('./sections457');
const run = require('./run');

test('--section 4,5,7 picks the sections 4-5-7 take and leaves the rest of the arguments for it', () => {
  assert.deepStrictEqual(run.parseSections(['--section', '4,5,7', '--record']), { sections: ['4', '5', '7'], rest: ['--record'] });
  assert.deepStrictEqual(run.parseSections(['--section', '2,3']).sections, ['2', '3']);
  assert.throws(() => run.parseSections(['--section', '4']), /4,5,7/);
});

test("each beat is held from its start in the script to the next filmed beat's: 3:25, 3:45, 4:05, 4:30, 4:50, then 6:15's close", () => {
  assert.deepStrictEqual(s.beatHolds(), { sling: 20, pilot: 20, ask: 25, verify: 20, decide: 35, close: 30 });
});

test('the asking bead raises its question after the Slings and stays Working to the end; the merged bead hands off as it goes up', () => {
  const holds = s.beatHolds();
  const dry = s.sessionEnv({ record: false, holds });
  assert.strictEqual(dry.BW_FAKE_TERMINAL_ASK, s.ASK_BEAD);
  assert.match(dry.BW_FAKE_TERMINAL_ASK_INPUT, /farewell\(\)/);
  assert.ok(!('BW_FAKE_OUTPUT' in dry), 'no broken farewell: nothing in this take fails the gate');
  const lingers = (env) => Object.fromEntries(env.BW_FAKE_LINGERS.split(',').map((p) => p.split(':')).map(([id, n]) => [id, Number(n)]));
  assert.ok(lingers(dry)[s.ASK_BEAD] >= 3600, 'the asking bead is still Working at the close');
  assert.ok(lingers(dry)[s.MERGE_BEAD] > Number(dry.BW_FAKE_TERMINAL_ASK_AFTER), 'the merged bead is still Working when the question goes up');
  const rec = s.sessionEnv({ record: true, holds });
  assert.strictEqual(Number(rec.BW_FAKE_TERMINAL_ASK_AFTER), holds.sling + holds.pilot);
  assert.strictEqual(lingers(rec)[s.MERGE_BEAD], holds.sling + holds.pilot, 'it hands off as the question goes up, so its verify runs under the ask');
  assert.strictEqual(s.answerKey(), '1', 'Just goodbye is the first option');
  assert.strictEqual(dry.BW_FAKE_STAYS, s.MERGE_BEAD, 'the merged bead idles at its prompt after its handoff, so Merge can close its terminal');
});

test('clicks.json is checked against clicks.js and against the number of scripted clicks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-explainer457-clicks-'));
  try {
    const click = (t) => ({ t, rect: { x: 10, y: 20, width: 30, height: 40 }, label: `c${t}` });
    const write = (clicks) => fs.writeFileSync(path.join(dir, 'clicks.json'), JSON.stringify({ version: 1, width: 3840, height: 2088, clicks }));
    write(Array.from({ length: s.SCRIPTED_CLICKS }, (_, i) => click(i)));
    assert.strictEqual(s.checkClicks(dir).clicks.length, 8);
    write([click(0)]);
    assert.throws(() => s.checkClicks(dir), /1 clicks, the scenario scripts 8/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
