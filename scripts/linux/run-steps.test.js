'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runSteps, formatSummary, exitCode } = require('./run-steps.js');

test('runSteps times each step, keeps going after a failure', () => {
  let t = 0;
  const now = () => t;
  const out = runSteps([{ name: 'a' }, { name: 'b' }, { name: 'c' }], (s) => {
    t += s.name === 'a' ? 1500 : 500;
    return s.name === 'b' ? 2 : 0;
  }, now);
  assert.deepStrictEqual(out, [
    { name: 'a', status: 0, ms: 1500 },
    { name: 'b', status: 2, ms: 500 },
    { name: 'c', status: 0, ms: 500 },
  ]);
  assert.strictEqual(exitCode(out), 1);
});

test('formatSummary shows status and seconds per step plus a total', () => {
  const s = formatSummary([{ name: 'a', status: 0, ms: 1500 }, { name: 'bb', status: 1, ms: 500 }]);
  assert.match(s, /^a {2}\s*PASS {2}1\.5s$/m);
  assert.match(s, /^bb {2}FAIL\(1\) {2}0\.5s$/m);
  assert.match(s, /^total {2}FAIL {2}2\.0s$/m);
});

test('exitCode is 0 only when every step passed', () => {
  assert.strictEqual(exitCode([{ name: 'a', status: 0, ms: 1 }]), 0);
});

test('STEPS has no runtime npm ci: dependencies are an image layer', () => {
  const { STEPS } = require('./run-steps.js');
  assert.deepStrictEqual(STEPS.map((s) => s.name), ['integration', 'test:scripts', 'test:kit']);
});
