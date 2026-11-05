'use strict';
// Run: node --test scripts/metrics/gitNetwork.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { busiestWindow, gitNetworkReport, readSamples, KEY } = require('./gitNetwork.js');
const { loadThresholds, writeBreaches } = require('./alerts.js');
const { activeBreachLines } = require('./session-alert.js');

const NOW = new Date('2026-11-04T12:00:00.000Z');
const at = (minutesAgo) => new Date(NOW.getTime() - minutesAgo * 60000).toISOString();
const calls = (n, verb = 'fetch', spreadMin = 9) => Array.from({ length: n }, (_, i) => ({ at: at(spreadMin - (i * spreadMin) / Math.max(1, n - 1)), verb }));
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gitnet-m-'));

test('the checked-in threshold is a max of 1', () => {
  assert.deepEqual(loadThresholds()[KEY] && { max: loadThresholds()[KEY].max }, { max: 1 });
});

test('AC1: above 1 per minute breaches, and reaches the session-start line the way disk.leaked_worktrees does', () => {
  const home = tmpHome();
  try {
    const { breaches } = gitNetworkReport(calls(11), loadThresholds(), { now: NOW });
    assert.equal(breaches.length, 1);
    assert.equal(breaches[0].metric, KEY);
    assert.ok(breaches[0].value > 1);
    writeBreaches(home, NOW.toISOString(), breaches);
    const lines = activeBreachLines(home, NOW.getTime());
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^BREACH git\.network_calls_per_minute_idle: 1\.1 \(threshold <= 1\)/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('exactly 1 per minute, silence, and a lone burst of pushes do not breach', () => {
  assert.deepEqual(gitNetworkReport(calls(10), loadThresholds(), { now: NOW }).breaches, []);
  assert.deepEqual(gitNetworkReport([], loadThresholds(), { now: NOW }).breaches, []);
  assert.deepEqual(gitNetworkReport(calls(40, 'push'), loadThresholds(), { now: NOW }).breaches, []); // pushes are work, not reads
});

test('the bw-ewsm loop (48 fetches in 85 s) breaches; the designed traffic does not', () => {
  const loop = Array.from({ length: 48 }, (_, i) => ({ at: new Date(NOW.getTime() - 85000 + i * 1770).toISOString(), verb: 'fetch' }));
  assert.ok(busiestWindow(loop, NOW.getTime()).perMinute > 1);
  const designed = [at(1), at(11), at(21), at(31)].map((a) => ({ at: a, verb: 'fetch' })).concat([{ at: at(1.2), verb: 'ls-remote' }]);
  assert.ok(busiestWindow(designed, NOW.getTime()).perMinute <= 1);
});

test('samples older than 24 h are ignored', () => {
  assert.equal(busiestWindow(calls(50).map((s) => ({ ...s, at: new Date(Date.parse(s.at) - 25 * 3600000).toISOString() })), NOW.getTime()).calls, 0);
});

test('readSamples reads the jsonl files and skips a torn line', () => {
  const home = tmpHome();
  try {
    const dir = path.join(home, 'metrics', 'git-network');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '2026-11-04.jsonl'), `${JSON.stringify({ at: at(1), verb: 'fetch' })}\n{"at":\n${JSON.stringify({ at: at(2), verb: 'push' })}\n`);
    assert.equal(readSamples(home).length, 2);
    assert.deepEqual(readSamples(path.join(home, 'nope')), []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
