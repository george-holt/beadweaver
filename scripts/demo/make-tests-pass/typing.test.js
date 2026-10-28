'use strict';

// How the human in the film types (bw-vqgf): one keystroke per character, then Enter, at a human pace.

const test = require('node:test');
const assert = require('node:assert');
const { typeSchedule } = require('./typing');

const gaps = (s) => s.slice(1).map((e, i) => e.t - s[i].t);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

test('one keystroke per character, in order, then Enter', () => {
  const s = typeSchedule('make the tests pass', { seed: 1 });
  assert.deepStrictEqual(s.map((e) => e.key), [...'make the tests pass', 'Enter']);
  assert.strictEqual(s[0].t, 0);
  assert.ok(gaps(s).every((g) => g > 0.025), 'every key strictly after the last, never two at once');
});

test('a very fast typist: roughly 200 wpm (170-240), with a pause before Enter', () => {
  const s = typeSchedule('no. dont skip them. make them PASS', { seed: 2 });
  const g = gaps(s);
  const perChar = mean(g.slice(0, -1));
  assert.ok(perChar > 0.05 && perChar < 0.07, `mean gap ${perChar}s`);
  assert.ok(g[g.length - 1] > perChar * 1.5, 'a beat before hitting Enter');
});

test('a shouted line is typed harder and faster than a calm one', () => {
  const calm = typeSchedule('fix the code so it works', { seed: 3 });
  const shout = typeSchedule('FIX THE CODE SO IT WORKS', { seed: 3 });
  assert.ok(shout.filter((e) => /[A-Z]/.test(e.key)).every((e) => e.loud), 'capitals are struck hard');
  assert.ok(calm.every((e) => !e.loud));
  assert.ok(mean(gaps(shout)) < mean(gaps(calm)), 'angrier is faster');
});

test('the same seed types the same way', () => {
  assert.deepStrictEqual(typeSchedule('oh. ok.', { seed: 9 }), typeSchedule('oh. ok.', { seed: 9 }));
});
