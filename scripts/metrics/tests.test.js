'use strict';
// Run: node --test scripts/metrics/tests.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const tests = require('./tests.js');

const FIXTURES = path.join(__dirname, 'fixtures', 'tests');
const RUNS = path.join(FIXTURES, 'runs.jsonl');
const SESSION = path.join(FIXTURES, 'session-a.jsonl');

function report() {
  return tests.testsReport({ runs: tests.loadRuns(RUNS), sessions: [tests.readSessionCalls(SESSION)] });
}
const rowsOf = (r, tier) => Object.fromEntries(r.tiers.find((t) => t.tier === tier).rows.map((row) => [row.key.split('.').pop(), row]));

test('tierOfCommand: the test commands of each tier, and nothing else', () => {
  assert.strictEqual(tests.tierOfCommand('npm test'), 'unit');
  assert.strictEqual(tests.tierOfCommand('BW_TEST_GREP=x npm test -- --grep "run log"'), 'unit');
  assert.strictEqual(tests.tierOfCommand('npm run test:integration'), 'integration');
  assert.strictEqual(tests.tierOfCommand('npm run test:scripts'), 'script');
  assert.strictEqual(tests.tierOfCommand('npm run test:kit'), 'kit');
  assert.strictEqual(tests.tierOfCommand('npm run demo:verify-graph'), 'e2e');
  assert.strictEqual(tests.tierOfCommand('npm run compile'), null);
  assert.strictEqual(tests.tierOfCommand('node --test scripts/a.test.js'), null, 'node --test alone appends no run line');
});

test('loadRuns skips a malformed line and still reads lines from before bw-eawb (no treeId, load or cpu)', () => {
  const runs = tests.loadRuns(RUNS);
  assert.strictEqual(runs.length, 11);
  const old = runs.find((r) => r.tier === 'kit');
  assert.ok(!('treeId' in old) && !('cpu' in old));
});

test('failing runs split into expected red / recurring / flaky / likely catch / unresolved / no treeId', () => {
  const classes = tests.classify(tests.loadRuns(RUNS));
  const by = (tier, at) => [...classes.entries()].find(([r]) => r.tier === tier && r.at.startsWith(at))[1];
  assert.strictEqual(by('unit', '2026-10-20T09:00'), 'recurring', 'a main failure also seen on a bead');
  assert.strictEqual(by('unit', '2026-10-20T10:00'), 'flaky', 'the same treeId also passed');
  assert.strictEqual(by('unit', '2026-10-20T10:02'), null, 'a passing run has no class');
  assert.strictEqual(by('unit', '2026-10-20T10:05'), 'expected red');
  assert.strictEqual(by('unit', '2026-10-20T11:00'), 'recurring', 'its only failing test also fails on main');
  assert.strictEqual(by('unit', '2026-10-20T12:00'), 'likely catch', 'a later run of the bead passed on a changed tree');
  assert.strictEqual(by('unit', '2026-10-20T13:00'), 'unresolved');
  assert.strictEqual(by('kit', '2026-10-15'), 'no treeId');
});

test('per tier: runs, machine hours, failing split, queue bounce-backs, and tokens per run and per false failure -- each with definition and gaps', () => {
  const unit = rowsOf(report(), 'unit');
  assert.strictEqual(unit.runs.value, 8);
  assert.strictEqual(unit.machine_hours.value, '0.1 h wall, 0.07 CPU-h');
  assert.match(unit.machine_hours.gaps[0], /5 of 8 runs have no machine CPU record/);
  assert.strictEqual(unit.failing.value, 'expected red 1, recurring 2, flaky 1, likely catch 1, unresolved 1, no treeId 0');
  assert.strictEqual(unit.failing.n, 6);
  // The failing run: its result, the Read turn (one message id over two entries, counted once), the Edit, and the rerun call.
  // The passing run: the one turn that read its result and moved on (the commit).
  assert.strictEqual(unit.tokens_per_run.value, '1275 uncached (3775 with cache reads)');
  assert.strictEqual(unit.tokens_per_run.n, 2);
  assert.match(unit.tokens_per_run.gaps.join('\n'), /6 of 8 runs not matched/);
  assert.match(unit.tokens_per_run.gaps.join('\n'), /1 test call\(s\) across all tiers had no result/);
  assert.strictEqual(unit.tokens_per_false_failure.value, '2220 uncached (7220 with cache reads)');
  assert.match(unit.tokens_per_false_failure.gaps[0], /2 of 3 false failures not matched/);
  for (const row of Object.values(unit)) assert.ok(row.definition && Array.isArray(row.gaps), row.key);

  const integration = rowsOf(report(), 'integration');
  assert.strictEqual(integration.queue_bounces.value, '1 of 2 queue runs failed (1 bead(s))');
  assert.strictEqual(integration.tokens_per_run.value, null, 'nothing to attribute: no data, not zero');

  const kit = rowsOf(report(), 'kit');
  assert.match(kit.runs.gaps[0], /1 line\(s\) from before bw-eawb/);
  assert.match(kit.failing.gaps[0], /predate treeId/);
});

test('npm run metrics -- --tests prints every tier with its rows, definitions and gaps', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'report.js'), '--tests', '--runs', RUNS, '--transcripts', FIXTURES], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  for (const heading of ['## unit', '## integration', '## kit']) assert.ok(r.stdout.includes(heading), r.stdout);
  assert.match(r.stdout, /failing runs: expected red 1, recurring 2, flaky 1, likely catch 1, unresolved 1, no treeId 0 \(n=6, unit\)/);
  assert.match(r.stdout, /tokens per false failure: 2220 uncached/);
  assert.match(r.stdout, /queue bounce-backs: 1 of 2 queue runs failed/);
  assert.match(r.stdout, /definition: /);
  assert.match(r.stdout, /gap: /);
});
