'use strict';
// Run: node --test scripts/test-progress.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { trackMochaProgress, readProgress, beadsOf, progressDirFor, createWriter } = require('./test-progress.js');
const { trackMochaRun } = require('./test-log.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-progress-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function fakeRunner(total) {
  const r = new EventEmitter();
  r.total = total;
  return r;
}

test('a mocha run writes done/total/failed per bead while it runs and removes it at the end (AC1, AC2, AC3)', () => {
  const dir = path.join(tmp, 'a', 'progress');
  const runner = fakeRunner(480);
  trackMochaProgress(runner, { dir, beads: ['bw-x'], tier: 'unit' });
  runner.emit('start');
  runner.emit('pass', { file: '/r/src/a.test.js' });
  runner.emit('fail', { file: '/r/src/b.test.js' }, new Error('boom'));
  const live = readProgress(dir).get('bw-x');
  assert.deepStrictEqual({ done: live.done, total: live.total, failed: live.failed }, { done: 2, total: 480, failed: 1 });
  assert.strictEqual(live.file, 'b.test.js');
  runner.emit('end');
  assert.strictEqual(readProgress(dir).size, 0);
});

test('a failure is written at once, past the throttle (AC2)', () => {
  const dir = path.join(tmp, 'b');
  let t = 1000;
  const w = createWriter({ dir, beads: ['bw-y'], tier: 'unit', now: () => t });
  w.update({ done: 1, failed: 0, total: 10 });
  t += 10;
  w.update({ done: 2, failed: 0, total: 10 }); // throttled
  assert.strictEqual(readProgress(dir, { now: () => t, alive: () => true }).get('bw-y').done, 1);
  t += 10;
  w.update({ done: 3, failed: 1, total: 10 });
  assert.strictEqual(readProgress(dir, { now: () => t, alive: () => true }).get('bw-y').failed, 1);
});

test('a run with no total (mocha --parallel) omits it; a dead pid or a quiet file is not live', () => {
  const dir = path.join(tmp, 'c');
  const w = createWriter({ dir, beads: ['bw-z'], tier: 'integration' });
  w.update({ done: 3, failed: 0 });
  const p = readProgress(dir).get('bw-z');
  assert.strictEqual(p.total, undefined);
  assert.strictEqual(readProgress(dir, { alive: () => false }).size, 0, 'dead pid');
  w.update({ done: 4, failed: 1 });
  assert.strictEqual(readProgress(dir, { now: () => Date.now() + 10 * 60 * 1000 }).size, 0, 'stale');
});

test('beads come from BW_RUN_BEADS (a batch lists several), else the branch bead, else none', () => {
  assert.deepStrictEqual(beadsOf({ BW_RUN_BEADS: 'bw-a, bw-b' }, 'bw-c'), ['bw-a', 'bw-b']);
  assert.deepStrictEqual(beadsOf({}, 'bw-c'), ['bw-c']);
  assert.deepStrictEqual(beadsOf({}, undefined), []);
});

test('progress lives beside the run log', () => {
  assert.strictEqual(progressDirFor(path.join('r', 'test-results', 'runs.jsonl')), path.join('r', 'test-results', 'progress'));
});

test('trackMochaRun (the runner every mocha tier uses) writes progress when given a progress option (AC3)', () => {
  const dir = path.join(tmp, 'd');
  const runner = fakeRunner(5);
  trackMochaRun(runner, undefined, { progress: { dir, beads: ['bw-q'], tier: 'unit' } });
  runner.emit('start');
  runner.emit('fail', { file: '/r/x.test.js', duration: 1, title: 't', fullTitle: () => 't' }, new Error('x'));
  assert.strictEqual(readProgress(dir).get('bw-q').failed, 1);
  runner.emit('end');
  assert.strictEqual(readProgress(dir).size, 0);
});
