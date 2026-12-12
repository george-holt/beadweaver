'use strict';
// Run: node --test scripts/bench/latency.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bench = require('./latency.js');

const BUDGETS = {
  'local-form': { perceived: 100, actual: 100 },
  'bd-write': { perceived: 1000, actual: 1000 },
  afterShown: 300,
};

/** A recorder sample as src/metrics/actionLatency.ts writes it. */
function sample(action, cls, { perceived, actual, responsive, outcome = 'ok', proxy = false } = {}) {
  return { action, class: cls, outcome, proxy, marks: { perceived: { shownMs: perceived }, actual: { shownMs: actual, responsiveMs: responsive } }, views: [] };
}

/** A fake slot: records acquire and release. */
function fakeSlot() {
  const calls = [];
  return {
    calls,
    acquire: async () => {
      calls.push('acquire');
      return { release: () => calls.push('release'), env: { BW_TEST_SLOT_HELD: 'tok' } };
    },
  };
}

function setup({ samples, argv = [], confirmations = [{ method: 'getTreeItem', view: 'activeBeads', beadId: 'bw-a', ok: true }] }) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bench-'));
  const slot = fakeSlot();
  const lines = [];
  const hostCalls = [];
  const deps = {
    acquireSlot: slot.acquire,
    runHost: async (o) => (hostCalls.push(o), { samples, confirmations }),
    budgets: BUDGETS,
    log: (l) => lines.push(l),
    outFile: path.join(out, 'bench', 'latency.json'),
  };
  return { slot, lines, hostCalls, deps, argv, outFile: deps.outFile };
}

const sevenRuns = (action, cls, perceived, actual, responsive) => perceived.map((p, i) => sample(action, cls, { perceived: p, actual: actual[i], responsive: responsive ? responsive[i] : undefined }));

test('median: odd count is the middle value, even count the mean of the middle two, nulls ignored', () => {
  assert.strictEqual(bench.median([5, 1, 3]), 3);
  assert.strictEqual(bench.median([4, 1, 3, 2]), 2.5);
  assert.strictEqual(bench.median([null, 7, undefined, 9, 8]), 8);
  assert.strictEqual(bench.median([]), null);
});

test('AC1: the runner takes the median over the runs, and a run within budget exits 0', async () => {
  // medians: perceived 40, actual 60 (outliers 900/5 do not move them)
  const samples = sevenRuns('beadweaver.mergeReviewBead', 'local form', [900, 5, 40, 40, 40, 41, 39], [60, 61, 59, 900, 5, 60, 60], [200, 210, 190, 200, 205, 195, 200]);
  const t = setup({ samples });
  const code = await bench.run(t.deps, t.argv);
  assert.strictEqual(code, 0, t.lines.join('\n'));
  const report = JSON.parse(fs.readFileSync(t.outFile, 'utf8'));
  const a = report.actions.find((x) => x.action === 'beadweaver.mergeReviewBead');
  assert.strictEqual(a.runs, 7);
  assert.strictEqual(a.medians.perceived.shown, 40);
  assert.strictEqual(a.medians.actual.shown, 60);
  assert.strictEqual(a.medians.actual.responsive, 200);
  assert.strictEqual(a.medians.actual.afterShown, 140);
  assert.deepStrictEqual(report.misses, []);
});

test('AC1: a budget miss exits 1 and names action, mark, clock, budget and median', async () => {
  const samples = sevenRuns('beadweaver.launchBead', 'bd write', [100, 100, 100, 100, 100, 100, 100], [1200, 1300, 1100, 1250, 1500, 1150, 1200]);
  const t = setup({ samples });
  const code = await bench.run(t.deps, t.argv);
  assert.strictEqual(code, 1);
  const text = t.lines.join('\n');
  assert.match(text, /MISS beadweaver\.launchBead shown actual: median 1200 ms > budget 1000 ms/);
  const report = JSON.parse(fs.readFileSync(t.outFile, 'utf8'));
  assert.deepStrictEqual(report.misses, [{ action: 'beadweaver.launchBead', mark: 'shown', clock: 'actual', budgetMs: 1000, medianMs: 1200 }]);
});

test('AC1: --report-only exits 0 with the same report and the same misses', async () => {
  const samples = sevenRuns('beadweaver.launchBead', 'bd write', [100, 100, 100, 100, 100, 100, 100], [1200, 1300, 1100, 1250, 1500, 1150, 1200]);
  const strict = setup({ samples });
  const only = setup({ samples, argv: ['--report-only'] });
  assert.strictEqual(await bench.run(strict.deps, strict.argv), 1);
  assert.strictEqual(await bench.run(only.deps, only.argv), 0);
  assert.deepStrictEqual(only.lines, strict.lines.map((l) => l));
  const a = JSON.parse(fs.readFileSync(strict.outFile, 'utf8'));
  const b = JSON.parse(fs.readFileSync(only.outFile, 'utf8'));
  assert.deepStrictEqual(b.misses, a.misses);
  assert.strictEqual(b.reportOnly, true);
  assert.strictEqual(a.reportOnly, false);
});

test('AC1: responsive-after-shown is judged against its own budget', async () => {
  const samples = sevenRuns('beadweaver.openBead', 'local form', [10, 10, 10, 10, 10, 10, 10], [20, 20, 20, 20, 20, 20, 20], [400, 400, 400, 400, 400, 400, 400]);
  const t = setup({ samples });
  assert.strictEqual(await bench.run(t.deps, t.argv), 1);
  assert.match(t.lines.join('\n'), /MISS beadweaver\.openBead responsive-after-shown actual: median 380 ms > budget 300 ms/);
});

test('AC1: a run that did not end ok is a miss (the action failed, so its time says nothing)', async () => {
  const samples = sevenRuns('beadweaver.openBead', 'local form', [10, 10, 10, 10, 10, 10, 10], [20, 20, 20, 20, 20, 20, 20]);
  samples[3] = sample('beadweaver.openBead', 'local form', { outcome: 'failed' });
  const t = setup({ samples });
  assert.strictEqual(await bench.run(t.deps, t.argv), 1);
  assert.match(t.lines.join('\n'), /MISS beadweaver\.openBead outcome .*1 of 7 runs failed/);
});

test('AC1: the test slot is acquired before the host starts and released after, also when the host throws', async () => {
  const t = setup({ samples: [] });
  const order = [];
  t.deps.acquireSlot = async () => (order.push('acquire'), { release: () => order.push('release'), env: {} });
  t.deps.runHost = async () => (order.push('host'), { samples: [], confirmations: [] });
  await bench.run(t.deps, t.argv);
  assert.deepStrictEqual(order, ['acquire', 'host', 'release']);

  const boom = setup({ samples: [] });
  boom.deps.runHost = async () => {
    throw new Error('host exploded');
  };
  await assert.rejects(() => bench.run(boom.deps, boom.argv), /host exploded/);
  assert.deepStrictEqual(boom.slot.calls, ['acquire', 'release']);
});

test('AC1: the host is told the run count (default 7, --runs N) and gets the slot env', async () => {
  const t = setup({ samples: [] });
  await bench.run(t.deps, t.argv);
  assert.strictEqual(t.hostCalls[0].runs, 7);
  assert.strictEqual(t.hostCalls[0].env.BW_TEST_SLOT_HELD, 'tok');
  const u = setup({ samples: [], argv: ['--runs', '3'] });
  await bench.run(u.deps, u.argv);
  assert.strictEqual(u.hostCalls[0].runs, 3);
});

test('AC3: the confirmation of a native row is recorded by its method in latency.json', async () => {
  const t = setup({ samples: [], confirmations: [{ method: 'getTreeItem', view: 'activeBeads', beadId: 'bw-a', ok: true, detail: 'row under Working, no pending mark' }] });
  await bench.run(t.deps, t.argv);
  const report = JSON.parse(fs.readFileSync(t.outFile, 'utf8'));
  assert.strictEqual(report.confirmations[0].method, 'getTreeItem');
  assert.strictEqual(report.confirmations[0].view, 'activeBeads');
  assert.strictEqual(report.confirmations[0].ok, true);
});

test('AC3: a native row that was not confirmed in the rendered tree is a miss', async () => {
  const t = setup({ samples: [], confirmations: [{ method: 'getTreeItem', view: 'activeBeads', beadId: 'bw-a', ok: false, detail: 'no row' }] });
  assert.strictEqual(await bench.run(t.deps, t.argv), 1);
  assert.match(t.lines.join('\n'), /MISS .*activeBeads.*not confirmed/);
});

test('budgetsFrom reads the five fixed budgets out of thresholds.json', () => {
  const b = bench.budgetsFrom(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'metrics', 'thresholds.json'), 'utf8')));
  assert.deepStrictEqual(b, BUDGETS);
});

test('AC4: ci.yml runs bench:latency with --report-only, uploads out/bench/latency.json and says CI never fails on time', () => {
  const ci = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  // The step runs the bench in a shell function so it can run once more after a dropped VS Code download (bw-fuyk).
  assert.match(ci, /npm run bench:latency -- --report-only/);
  assert.match(ci, /path: out\/bench\/latency\.json/);
  assert.match(ci, /upload-artifact@v4[\s\S]*?latency-bench/);
  assert.match(ci, /# .*CI NEVER fails on time/);
  assert.match(ci, /# .*noisy/);
});
