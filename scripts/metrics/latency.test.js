'use strict';
// Run: node --test scripts/metrics/latency.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const latency = require('./latency.js');
const alerts = require('./alerts.js');
const { runLatency } = require('./report.js');

const REPORT = path.join(__dirname, 'report.js');
const THRESHOLDS = alerts.loadThresholds();

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-latency-'));
}
function writeSamples(home, samples, day = '2026-11-04') {
  const dir = path.join(home, 'metrics', 'latency');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${day}.jsonl`), samples.map((s) => JSON.stringify(s)).join('\n') + '\n');
}
/** A sample as src/metrics/actionLatency.ts writes it. */
function sample(action, cls, { perceived, actual, responsive, completed, outcome = 'ok', slowest, proxy = false } = {}) {
  return {
    v: 1,
    at: '2026-11-04T10:00:00.000Z',
    action,
    class: cls,
    outcome,
    elapsedMs: actual ?? 0,
    marks: { perceived: { shownMs: perceived }, actual: { shownMs: actual, responsiveMs: responsive, completedMs: completed } },
    views: [],
    slowestView: slowest,
    proxy,
  };
}
const breachesOf = (home) => JSON.parse(fs.readFileSync(alerts.breachesPath(home), 'utf8')).breaches;

test('reasonCode: failures are grouped by reasonCode, most frequent first; a failure with no code is unknown (bw-xydt)', () => {
  const failed = (reasonCode) => ({ ...sample('merge', 'bd write', { outcome: 'failed' }), reasonCode });
  const samples = [failed('command-failed'), failed('ENOENT'), failed('command-failed'), failed(undefined), sample('merge', 'bd write', { perceived: 1, actual: 2 })];
  assert.deepEqual(latency.failureReasons(samples), [
    { code: 'command-failed', count: 2 },
    { code: 'ENOENT', count: 1 },
    { code: 'unknown', count: 1 },
  ]);
  assert.deepEqual(latency.summarise(samples).failures.map((f) => f.code), ['command-failed', 'ENOENT', 'unknown']);
  const { text } = latency.latencyReport(samples, THRESHOLDS);
  assert.match(text, /failures by reason: command-failed 2, ENOENT 1, unknown 1/);
  assert.ok(!/failures by reason/.test(latency.latencyReport([sample('a', 'bd write', { perceived: 1, actual: 2 })], THRESHOLDS).text));
});

// --- bw-ywjd: real cockpit only, Verify now is not a write, a breach names its action ---

test('bw-ywjd AC1: demo-window samples do not count; only the real ones do', () => {
  const real = { ...sample('beadweaver.mergeBead', 'bd write', { perceived: 100, actual: 185 }), beadId: 'bw-abcd' };
  const demo = { ...sample('beadweaver.mergeBead', 'bd write', { perceived: 5000, actual: 5900 }), beadId: 'demo-merge' };
  const { text, metrics } = latency.latencyReport([real, demo, demo, demo], THRESHOLDS);
  assert.match(text, /1 sample\(s\)/);
  assert.equal(metrics.find((m) => m.key === latency.KEYS.bdWriteActual).value, 185);
});

test('bw-ywjd AC2: a two-minute Verify now, even one an older build logged as bd write, leaves the write p95 unchanged', () => {
  const writes = [10, 20, 30].map((n) => ({ ...sample('beadweaver.mergeBead', 'bd write', { perceived: n, actual: n }), beadId: 'bw-aaaa' }));
  const verify = { ...sample('beadweaver.verifyNowBead', 'bd write', { perceived: 120000, actual: 120000 }), beadId: 'bw-aaaa' };
  const p95 = (ss) => latency.alertMetrics(ss).find((m) => m.key === latency.KEYS.bdWriteActual).value;
  assert.equal(p95([...writes, verify]), p95(writes));
  assert.equal(latency.classOf(verify), 'long-running');
});

test('bw-ywjd AC3: a breach line names the action whose sample caused it', () => {
  const slow = { ...sample('beadweaver.stopBead', 'bd write', { perceived: 5000, actual: 5000 }), beadId: 'bw-aaaa' };
  const fast = { ...sample('beadweaver.mergeBead', 'bd write', { perceived: 10, actual: 10 }), beadId: 'bw-aaaa' };
  const { text, breaches } = latency.latencyReport([fast, slow], THRESHOLDS);
  assert.match(text, /bd write actual p95 \(ms\) .*BREACH 5000 .*caused by beadweaver\.stopBead \(5000 ms\)/);
  assert.equal(breaches.find((b) => b.metric === latency.KEYS.bdWriteActual).cause, 'beadweaver.stopBead (5000 ms)');
});

// --- AC1: statistics from fixture JSONL -------------------------------------------------------------

test('percentile is nearest rank', () => {
  assert.equal(latency.percentile([], 50), null);
  assert.equal(latency.percentile([4, 1, 3, 2], 50), 2);
  assert.equal(latency.percentile([4, 1, 3, 2], 95), 4);
  assert.equal(latency.percentile(Array.from({ length: 100 }, (_, i) => i + 1), 95), 95);
});

test('per-action and per-class p50/p95 of every mark, outcome counts and the most-often-slowest view', () => {
  const samples = [
    sample('merge', 'local form', { perceived: 10, actual: 20, responsive: 50, completed: 1000, slowest: 'dispatch' }),
    sample('merge', 'local form', { perceived: 30, actual: 40, responsive: 70, completed: 3000, slowest: 'dispatch' }),
    sample('merge', 'local form', { perceived: 20, actual: 30, responsive: 60, slowest: 'activeBeads' }),
    sample('merge', 'local form', { perceived: 40, actual: 50, responsive: 80, slowest: 'dispatch' }),
    sample('merge', 'local form', { outcome: 'failed', slowest: 'bead' }),
    sample('merge', 'local form', { outcome: 'timeout' }),
    sample('merge', 'local form', { outcome: 'reverted', perceived: 5, actual: 90 }),
    sample('merge', 'local form', { outcome: 'abandoned' }),
    sample('sling', 'bd write', { perceived: 100, actual: 400, responsive: 500, slowest: 'activeBeads' }),
    sample('sling', 'bd write', { perceived: 200, actual: 800, responsive: 900, slowest: 'activeBeads' }),
    sample('show', 'external', { perceived: 700, actual: 700 }),
  ];
  const a = latency.analyse(samples);

  const merge = a.byAction.find((x) => x.action === 'merge');
  assert.equal(merge.n, 8);
  assert.deepEqual(merge.perceived, { n: 5, p50: 20, p95: 40 });
  assert.deepEqual(merge.actual, { n: 5, p50: 40, p95: 90 });
  assert.deepEqual(merge.responsive, { n: 4, p50: 60, p95: 80 });
  assert.deepEqual(merge.completed, { n: 2, p50: 1000, p95: 3000 });
  assert.deepEqual(merge.outcomes, { ok: 4, failed: 1, timeout: 1, reverted: 1, abandoned: 1 });
  assert.deepEqual(merge.slowest, { view: 'dispatch', count: 3 });
  assert.equal(merge.cls, 'local-form');

  const form = a.byClass.find((c) => c.cls === 'local-form');
  assert.equal(form.n, 8);
  assert.equal(form.perceived.p95, 40);
  const write = a.byClass.find((c) => c.cls === 'bd-write');
  assert.deepEqual(write.perceived, { n: 2, p50: 100, p95: 200 });
  assert.deepEqual(write.actual, { n: 2, p50: 400, p95: 800 });
  assert.deepEqual(a.byClass.map((c) => c.cls), ['local-form', 'bd-write', 'external']);

  assert.deepEqual(a.overall.slowest, { view: 'activeBeads', count: 3 }, 'dispatch 3 ties activeBeads 3; alphabetical wins');
});

test('a long-running sample (Verify now: its time is the verification\'s own) has no budget and stays out of responsive-after-shown (bw-egej.10)', () => {
  const samples = [
    sample('save', 'bd write', { perceived: 50, actual: 60, responsive: 100 }),
    sample('verify', 'long running', { perceived: 2800000, actual: 2800000, responsive: 2900000, completed: 2800000 }),
  ];
  const a = latency.analyse(samples);
  assert.deepEqual(a.byClass.map((c) => c.cls), ['bd-write', 'long-running']);
  const by = Object.fromEntries(latency.alertMetrics(samples).map((m) => [m.key, m.value]));
  assert.equal(by[latency.KEYS.bdWritePerceived], 50);
  assert.equal(by[latency.KEYS.bdWriteActual], 60);
  assert.equal(by[latency.KEYS.responsiveAfterShown], 40);
});

test('the summary is at most 30 lines with 10,000 samples, with many actions', () => {
  const samples = [];
  for (let i = 0; i < 10000; i++) {
    samples.push(sample(`action-${i % 60}`, i % 2 ? 'local form' : 'bd write', { perceived: i % 90, actual: i % 95, responsive: 100 + (i % 150), slowest: `view-${i % 7}` }));
  }
  const { text, lines } = latency.latencyReport(samples, THRESHOLDS);
  assert.ok(lines <= 30, `${lines} lines`);
  assert.equal(text.trimEnd().split('\n').length, lines);
  assert.match(text, /10000 sample/);
  assert.match(text, /\+\d+ more action/);
  assert.match(text, /definition:/);
  assert.match(text, /gap:/);
  assert.match(text, /paired:/);
});

test('phases: each action prints its slowest phase, and the section stays within 30 lines (bw-thum)', () => {
  const phased = (action, phases) => ({ ...sample(action, 'bd write', { perceived: 10, actual: 20 }), traceId: 'a'.repeat(32), phases });
  const p = (name, durationMs) => ({ name, startMs: 0, durationMs, result: 'ok' });
  const samples = [
    phased('sling', [p('bd update', 320), p('git worktree', 40)]),
    phased('sling', [p('bd update', 300), p('refresh', 50)]),
    phased('sling', [p('refresh', 500), p('bd update', 100)]),
    phased('hold', [p('git push', 900)]),
    sample('merge', 'bd write', { perceived: 10, actual: 20 }),
  ];
  const { text, lines } = latency.latencyReport(samples, THRESHOLDS);
  assert.match(text, /sling \[bd-write\] n=3.*slowest phase bd update 300ms/);
  assert.match(text, /hold \[bd-write\] n=1.*slowest phase git push 900ms/);
  assert.match(text, /merge \[bd-write\] n=1.*slowest phase -/);
  assert.deepEqual(latency.slowestPhase(samples.slice(0, 3)), { name: 'bd update', count: 2, p50: 300 });
  assert.ok(lines <= 30, `${lines} lines`);
  const many = [];
  for (let i = 0; i < 2000; i++) many.push(phased(`action-${i % 60}`, [p(`bd ${i % 5}`, i % 400)]));
  const big = latency.latencyReport(many, THRESHOLDS);
  assert.ok(big.lines <= 30, `${big.lines} lines`);
});

test('proxy samples are marked on their action, class and the header', () => {
  const samples = [
    sample('refresh', 'local form', { perceived: 10, actual: 10, proxy: true }),
    sample('refresh', 'local form', { perceived: 12, actual: 12 }),
    sample('merge', 'bd write', { perceived: 10, actual: 10 }),
  ];
  const { text } = latency.latencyReport(samples, THRESHOLDS);
  assert.match(text, /1 proxy \(~\)/);
  assert.match(text, /refresh~ \[local-form\] n=2 \(1 proxy\)/);
  assert.match(text, / local-form~ n=2/);
  assert.doesNotMatch(text, /merge~/);
  assert.doesNotMatch(text, / bd-write~/);
});

test('no samples prints a gap, not zeros', () => {
  const { text } = latency.latencyReport([], THRESHOLDS);
  assert.match(text, /no samples/);
  assert.match(text, /gap --/);
});

test('readSamples skips torn lines and a missing directory', () => {
  const home = tmpHome();
  try {
    assert.deepEqual(latency.readSamples(home), []);
    const dir = path.join(home, 'metrics', 'latency');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '2026-11-03.jsonl'), JSON.stringify(sample('a', 'external')) + '\n{"torn\n');
    fs.writeFileSync(path.join(dir, '2026-11-04.jsonl'), JSON.stringify(sample('b', 'external')) + '\n');
    assert.deepEqual(latency.readSamples(home).map((s) => s.action), ['a', 'b']);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// --- AC2: budgets and breaches ----------------------------------------------------------------------

const BUDGETS = {
  'latency.local_form.perceived_p95_ms': 100,
  'latency.local_form.actual_p95_ms': 100,
  'latency.bd_write.perceived_p95_ms': 1000,
  'latency.bd_write.actual_p95_ms': 1000,
  'latency.responsive_after_shown_p95_ms': 300,
};

test('thresholds.json carries the five fixed budgets, each with a reason citing the 2026-11-03 decision', () => {
  for (const [key, max] of Object.entries(BUDGETS)) {
    assert.equal(THRESHOLDS[key].max, max, key);
    assert.match(THRESHOLDS[key].reason, /2026-11-03/, key);
    assert.match(THRESHOLDS[key].reason, /Latency budgets are fixed targets/, key);
  }
  assert.deepEqual(Object.keys(BUDGETS).sort(), [...latency.LATENCY_KEYS].sort());
});

const within = [
  sample('open', 'local form', { perceived: 50, actual: 60, responsive: 100 }),
  sample('sling', 'bd write', { perceived: 500, actual: 900, responsive: 1000 }),
];
// every budget breached: form perceived/actual 150, write 1500, responsive 400 after shown
const breaching = [
  sample('open', 'local form', { perceived: 150, actual: 150, responsive: 550 }),
  sample('sling', 'bd write', { perceived: 1500, actual: 1500, responsive: 1900 }),
  sample('show', 'external', { perceived: 9000, actual: 9000, responsive: 99999 }),
];

test('a fixture breaching each budget breaches each; a clean fixture breaches none; external has no budget', () => {
  const bad = latency.latencyReport(breaching, THRESHOLDS);
  assert.deepEqual(bad.breaches.map((b) => b.metric).sort(), Object.keys(BUDGETS).sort());
  assert.match(bad.text, /BREACH 150 /);
  const good = latency.latencyReport(within, THRESHOLDS);
  assert.deepEqual(good.breaches, []);
  assert.doesNotMatch(good.text, /BREACH/);
});

test('breaches are written beside an existing breach; a clean run clears only the latency keys', () => {
  const home = tmpHome();
  try {
    alerts.writeBreaches(home, '2026-11-04T00:00:00.000Z', [{ metric: 'disk.free_pct', value: 5, threshold: { min: 10 } }]);

    writeSamples(home, breaching);
    runLatency(home, THRESHOLDS, 0);
    const metrics = breachesOf(home).map((b) => b.metric).sort();
    assert.deepEqual(metrics, ['disk.free_pct', ...Object.keys(BUDGETS)].sort());

    writeSamples(home, within);
    runLatency(home, THRESHOLDS, 0);
    assert.deepEqual(breachesOf(home).map((b) => b.metric), ['disk.free_pct']);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('alerts off (no thresholds) writes no breaches file', () => {
  const home = tmpHome();
  try {
    writeSamples(home, breaching);
    runLatency(home, {}, 0);
    assert.equal(fs.existsSync(alerts.breachesPath(home)), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// --- AC3: npm run metrics includes the section --------------------------------------------------------

test('npm run metrics -- --latency against a fixture home prints the latency section and writes breaches', () => {
  const home = tmpHome();
  try {
    writeSamples(home, breaching);
    const r = spawnSync(process.execPath, [REPORT, '--latency'], { encoding: 'utf8', env: { ...process.env, BEADWEAVER_HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^action latency: 3 sample\(s\)/m);
    assert.match(r.stdout, /BREACH/);
    assert.equal(breachesOf(home).length, 5);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// --- AC4: the decision entry -----------------------------------------------------------------------------

test('docs/decisions.md carries the fixed-targets entry under outside constraint', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'decisions.md'), 'utf8');
  const heading = '## Latency budgets are fixed targets from day one, not set from a baseline (2026-11-03, bw-pjwd)';
  const at = text.indexOf(heading);
  assert.ok(at > 0, 'entry present');
  assert.ok(text.lastIndexOf('\n## Outside constraint\n', at) > text.lastIndexOf('\n## One-way door\n', at), 'under outside constraint');
  const entry = text.slice(at, text.indexOf('\n## ', at + 1));
  for (const must of ['**Rule.** The action-latency budgets breach immediately', '**Rejected.** Baseline first with alerts off until then', '**Kind.** outside constraint', 'scripts/bench/latency.js', '**Revisit if.** Real-use p95 sits well above a budget']) {
    assert.ok(entry.includes(must), must);
  }
});
