'use strict';
// Run: node --test scripts/test-summary.test.js
const test = require('node:test');
const assert = require('node:assert');
const { parseRuns, median, byTier, mostFrequentFailures, flakyCandidates } = require('./test-summary.js');

function run(overrides) {
  return {
    at: '2026-10-15T00:00:00.000Z',
    tier: 'unit',
    command: 'npm test',
    commit: 'c1',
    branch: 'main',
    bead: undefined,
    host: 'h',
    passed: 10,
    failed: 0,
    skipped: 0,
    failingTests: [],
    durationMs: 1000,
    ...overrides,
  };
}

test('parseRuns skips a corrupted line instead of throwing', () => {
  const text = `${JSON.stringify(run())}\nnot json at all\n${JSON.stringify(run({ tier: 'integration' }))}\n`;
  const runs = parseRuns(text);
  assert.strictEqual(runs.length, 2);
  assert.deepStrictEqual(runs.map((r) => r.tier), ['unit', 'integration']);
});

test('parseRuns ignores blank lines', () => {
  assert.strictEqual(parseRuns(`${JSON.stringify(run())}\n\n\n`).length, 1);
});

test('median: odd and even counts, and no runs', () => {
  assert.strictEqual(median([1]), 1);
  assert.strictEqual(median([1, 3, 2]), 2);
  assert.strictEqual(median([1, 2, 3, 4]), 2.5);
  assert.strictEqual(median([]), undefined);
});

test('byTier: run count, failure rate and median duration, one row per tier, sorted by tier name', () => {
  const runs = [
    run({ tier: 'unit', failed: 0, durationMs: 1000 }),
    run({ tier: 'unit', failed: 1, durationMs: 3000, failingTests: ['x'] }),
    run({ tier: 'integration', failed: 0, durationMs: 2000 }),
  ];
  const rows = byTier(runs);
  assert.deepStrictEqual(rows.map((r) => r.tier), ['integration', 'unit']);
  const unit = rows.find((r) => r.tier === 'unit');
  assert.strictEqual(unit.runs, 2);
  assert.strictEqual(unit.failureRate, 0.5);
  assert.strictEqual(unit.medianDurationMs, 2000);
  const integration = rows.find((r) => r.tier === 'integration');
  assert.strictEqual(integration.failureRate, 0);
});

test('mostFrequentFailures: counts across runs, most frequent first, capped at topN', () => {
  const runs = [
    run({ failingTests: ['a', 'b'] }),
    run({ failingTests: ['a'] }),
    run({ failingTests: ['a', 'c'] }),
  ];
  const top = mostFrequentFailures(runs, 2);
  assert.deepStrictEqual(top, [{ title: 'a', failures: 3 }, { title: 'b', failures: 1 }]);
});

// bw-xscq AC2: lines with `failures` (message and stack) and lines from before it, which keep titles only.
test('mostFrequentFailures reads old and new lines alike: counts from both, the latest recorded message from new ones', () => {
  const runs = [
    run({ failingTests: ['a', 'b'] }),
    run({ failingTests: ['a'], failures: [{ test: 'a', message: 'first cause', stack: '    at x (a.js:1:1)' }] }),
    run({ failingTests: ['a'], failures: [{ test: 'a', message: 'latest cause\nsecond line' }] }),
  ];
  assert.deepStrictEqual(mostFrequentFailures(runs), [
    { title: 'a', failures: 3, lastMessage: 'latest cause\nsecond line' },
    { title: 'b', failures: 1 },
  ]);
});

test('printSummary prints the latest error\'s first line under a failing title, and nothing extra for an old line', () => {
  const { printSummary } = require('./test-summary.js');
  const lines = [];
  const log = console.log;
  console.log = (s) => lines.push(s);
  try {
    printSummary([run({ failed: 1, failingTests: ['new'], failures: [{ test: 'new', message: 'boom\nmore' }] }), run({ failed: 1, failingTests: ['old'] })]);
  } finally {
    console.log = log;
  }
  const at = lines.findIndex((l) => /1x {2}new$/.test(l));
  assert.match(lines[at + 1], /^\s+last error: boom$/);
  const old = lines.findIndex((l) => /1x {2}old$/.test(l));
  assert.doesNotMatch(lines[old + 1] ?? '', /last error/);
});

test('flakyCandidates: a test failing in one run and passing in another run of the SAME commit is flaky', () => {
  const runs = [
    run({ commit: 'c1', tier: 'unit', failingTests: ['flaky test'] }),
    run({ commit: 'c1', tier: 'unit', failingTests: [] }),
  ];
  assert.deepStrictEqual(flakyCandidates(runs), ['flaky test']);
});

test('flakyCandidates: a test that fails every run of the same commit is a real failure, not flaky', () => {
  const runs = [
    run({ commit: 'c1', tier: 'unit', failingTests: ['always fails'] }),
    run({ commit: 'c1', tier: 'unit', failingTests: ['always fails'] }),
  ];
  assert.deepStrictEqual(flakyCandidates(runs), []);
});

test('flakyCandidates: a single run of a commit, or runs across different commits, prove nothing', () => {
  const runs = [
    run({ commit: 'c1', tier: 'unit', failingTests: ['x'] }),
    run({ commit: 'c2', tier: 'unit', failingTests: [] }),
  ];
  assert.deepStrictEqual(flakyCandidates(runs), []);
});

test('flakyCandidates: runs with no commit are skipped, never compared to each other', () => {
  const runs = [
    run({ commit: undefined, tier: 'unit', failingTests: ['x'] }),
    run({ commit: undefined, tier: 'unit', failingTests: [] }),
  ];
  assert.deepStrictEqual(flakyCandidates(runs), []);
});

test('flakyCandidates: different tiers at the same commit are never compared to each other', () => {
  const runs = [
    run({ commit: 'c1', tier: 'unit', failingTests: ['x'] }),
    run({ commit: 'c1', tier: 'integration', failingTests: [] }),
  ];
  assert.deepStrictEqual(flakyCandidates(runs), []);
});
