'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { checkShotEvents, assertShotEvents, SHOT3_COUNT } = require('./shot-requirements.js');

const ev = (beadId, ...kinds) => kinds.map((kind, i) => ({ t: i, kind, beadId }));

test('shot 2: dispatched, running and verify-pass, in order, and nothing merged', () => {
  const r = checkShotEvents(2, ev('a', 'dispatched', 'running', 'verify-pass'));
  assert.strictEqual(r.ok, true, r.failures.join('; '));
  assert.deepStrictEqual(r.counts, { dispatched: 1, running: 1, 'verify-pass': 1 });
});

test('shot 2: a merged event fails it (agents never merge)', () => {
  const r = checkShotEvents(2, ev('a', 'dispatched', 'running', 'verify-pass', 'merged'));
  assert.strictEqual(r.ok, false);
  assert.match(r.failures.join('\n'), /must not merge/);
});

test('shot 2: verify-pass before dispatched fails it', () => {
  const r = checkShotEvents(2, ev('a', 'verify-pass', 'running', 'dispatched'));
  assert.strictEqual(r.ok, false);
  assert.match(r.failures.join('\n'), /dispatched comes before verify-pass/);
});

// Six, not twenty (human, 2026-10-22): the shot needs a batch landing smoothly, not many beads.
test('shot 3: at least SHOT3_COUNT (6) merged events, or the count it is given', () => {
  assert.strictEqual(SHOT3_COUNT, 6);
  const six = Array.from({ length: 6 }, (_, i) => ev(`b${i}`, 'dispatched', 'merged')).flat();
  assert.strictEqual(checkShotEvents(3, six).ok, true);
  const r = checkShotEvents(3, six.slice(0, 10));
  assert.strictEqual(r.ok, false);
  assert.match(r.failures[0], /expected >= 6 merged events; got 5/);
  assert.strictEqual(checkShotEvents(3, six.slice(0, 4), { merged: 2 }).ok, true);
});

test('shot 4: dispatched, running and verify-pass', () => {
  assert.strictEqual(checkShotEvents(4, ev('a', 'dispatched', 'running', 'verify-pass')).ok, true);
  const r = checkShotEvents(4, ev('a', 'dispatched', 'running'));
  assert.strictEqual(r.ok, false);
  assert.match(r.failures[0], /expected a verify-pass event for a/);
});

test('shot 5 (bw-eptd.8): one bead conflicts, its session fixes it, the fix is verified again, and it merges', () => {
  const ok = [...ev('a', 'dispatched', 'verify-pass', 'merged'), ...ev('b', 'dispatched', 'verify-pass', 'conflict', 'running', 'verify-pass', 'merged')];
  assert.strictEqual(checkShotEvents(5, ok).ok, true);
  // Landing straight from the conflict, with no verify after it, is exactly what the shot must not show.
  const r = checkShotEvents(5, [...ev('a', 'merged'), ...ev('b', 'verify-pass', 'conflict', 'merged')]);
  assert.strictEqual(r.ok, false);
  assert.match(r.failures[0], /conflict, then verify-pass, then merged/);
});

test('shot 7: verify-pass, then merged', () => {
  assert.strictEqual(checkShotEvents(7, ev('a', 'dispatched', 'verify-pass', 'merged')).ok, true);
  assert.strictEqual(checkShotEvents(7, ev('a', 'merged', 'verify-pass')).ok, false);
});

// A recorded take starts after the bead is Ready to merge, so its events.json (events since the recording started)
// has no verify-pass; the verify result is asserted on the decision screen instead (human, 2026-10-22).
test('shot 7: merged alone passes (a recorded take begins after verify); no merged fails', () => {
  assert.strictEqual(checkShotEvents(7, ev('a', 'merged')).ok, true);
  const r = checkShotEvents(7, ev('a', 'verify-pass'));
  assert.strictEqual(r.ok, false);
  assert.match(r.failures[0], /expected a merged event for a/);
});

test('shot 8: dispatched, never merged', () => {
  assert.strictEqual(checkShotEvents(8, ev('a', 'dispatched', 'running')).ok, true);
  assert.strictEqual(checkShotEvents(8, ev('a', 'dispatched', 'merged')).ok, false);
});

test('no events at all fails every shot', () => {
  for (const shot of [2, 3, 4, 5, 7, 8]) assert.strictEqual(checkShotEvents(shot, []).ok, false, `shot ${shot}`);
});

test('an unknown shot throws', () => {
  assert.throws(() => checkShotEvents(6, []), /no event requirements for shot 6/);
});

test('assertShotEvents throws with every failure named, and returns the counts when it passes', () => {
  assert.throws(() => assertShotEvents(8, ev('a', 'merged')), /expected a dispatched event for a.*must not merge/s);
  assert.deepStrictEqual(assertShotEvents(8, ev('a', 'dispatched')), { dispatched: 1 });
});
