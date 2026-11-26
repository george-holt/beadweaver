'use strict';
// Run: node --test scripts/metrics/alerts.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadThresholds, evaluate, alertsReport, writeBreaches, breachesPath } = require('./alerts.js');

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-alerts-home-'));
}
function rmHome(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}
function tmpFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-alerts-thresholds-'));
  const file = path.join(dir, name);
  if (content !== undefined) fs.writeFileSync(file, content);
  return { dir, file };
}

// --- AC1: empty thresholds print the baseline header and write no breaches file. -----------------

test('loadThresholds: an empty, missing or malformed file is alerts-off ({})', () => {
  const { dir: d1, file: f1 } = tmpFile('thresholds.json', '{}');
  const { dir: d2, file: f2 } = tmpFile('thresholds.json', 'not json');
  try {
    assert.deepEqual(loadThresholds(f1), {});
    assert.deepEqual(loadThresholds(f2), {});
    assert.deepEqual(loadThresholds(path.join(d1, 'missing.json')), {});
  } finally {
    rmHome(d1);
    rmHome(d2);
  }
});

test('empty thresholds: alerts off, baseline header names how many weeks are collected, no breaches file', () => {
  const home = tmpHome();
  try {
    const { text, breaches } = alertsReport({}, [{ key: 'ai.land_rate', label: 'land rate', window: '2026-W40', value: 40 }], { weeksCollected: 3 });
    assert.match(text, /^alerts off: baseline \(3 weeks collected\)/);
    assert.equal(breaches, null, 'alerts off computes no breach list at all');

    // the caller's contract: breaches === null means "write nothing" -- simulate that and confirm
    // the file genuinely does not exist, rather than being written empty.
    assert.equal(fs.existsSync(breachesPath(home)), false);
  } finally {
    rmHome(home);
  }
});

test('empty thresholds: singular "week" when exactly one is collected', () => {
  const { text } = alertsReport({}, [], { weeksCollected: 1 });
  assert.match(text, /\(1 week collected\)/);
});

// --- AC2: a breached threshold prints first and writes breaches.json with metric, value, threshold
// and as-of; an unbreached one writes an empty list. -----------------------------------------------

test('a breach prints before an ok verdict, and breaches.json carries metric, value, threshold and as-of', () => {
  const home = tmpHome();
  try {
    const thresholds = { 'ai.land_rate': { min: 70 }, 'ai.h_to_closed': { max: 48 } };
    const metrics = [
      { key: 'ai.land_rate', label: 'land rate', window: '2026-W40', value: 40 }, // breaches (below min)
      { key: 'ai.h_to_closed', label: 'h to closed', window: '2026-W40', value: 10 }, // ok (under max)
    ];
    const { text, breaches } = alertsReport(thresholds, metrics, { weeksCollected: 5 });

    const lines = text.trim().split('\n');
    assert.match(lines[0], /^land rate \(2026-W40\): BREACH 40/, 'the breach is the first line');
    assert.match(lines[1], /^h to closed \(2026-W40\): ok 10/, 'the unbreached metric follows');

    assert.deepEqual(breaches, [{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]);

    const asOf = '2026-10-18T19:00:00.000Z';
    const written = writeBreaches(home, asOf, breaches);
    const onDisk = JSON.parse(fs.readFileSync(written, 'utf8'));
    assert.equal(onDisk.as_of, asOf);
    assert.deepEqual(onDisk.breaches, [{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]);
  } finally {
    rmHome(home);
  }
});

test('a disk metric (free space) breaches the same way an AI-agent metric does (bw-ezas)', () => {
  const thresholds = { 'disk.free_pct': { min: 10 }, 'disk.leaked_worktrees': { max: 0 } };
  const metrics = [
    { key: 'disk.free_pct', label: 'free space', window: '2026-10-20', value: 5.75 }, // breaches
    { key: 'disk.leaked_worktrees', label: 'leaked worktrees', window: '2026-10-20', value: 0 }, // ok
  ];
  const { text, breaches } = alertsReport(thresholds, metrics, { weeksCollected: 1 });
  assert.match(text.split('\n')[0], /^free space \(2026-10-20\): BREACH 5\.75/);
  assert.deepEqual(breaches, [{ metric: 'disk.free_pct', value: 5.75, threshold: { min: 10 } }]);
});

test('an unbreached threshold writes an empty breach list, not no file', () => {
  const home = tmpHome();
  try {
    const thresholds = { 'ai.land_rate': { min: 10 } };
    const metrics = [{ key: 'ai.land_rate', label: 'land rate', window: '2026-W40', value: 40 }];
    const { breaches } = alertsReport(thresholds, metrics, { weeksCollected: 5 });
    assert.deepEqual(breaches, []);

    const asOf = '2026-10-18T19:00:00.000Z';
    const written = writeBreaches(home, asOf, breaches);
    assert.equal(fs.existsSync(written), true);
    const onDisk = JSON.parse(fs.readFileSync(written, 'utf8'));
    assert.equal(onDisk.as_of, asOf);
    assert.deepEqual(onDisk.breaches, []);
  } finally {
    rmHome(home);
  }
});

// --- AC3: a threshold on a metric with gaps prints the gap with the verdict. -----------------------

test('a metric with no value for its window prints as a gap, not a silent pass, and is never a breach', () => {
  const thresholds = { 'ai.land_rate': { min: 70 } };
  const metrics = [{ key: 'ai.land_rate', label: 'land rate', window: '2026-W41', value: null, gap: 'no dispatched beads landed or started this week' }];
  const { text, breaches } = alertsReport(thresholds, metrics, { weeksCollected: 2 });

  assert.match(text, /^land rate \(2026-W41\): gap -- no dispatched beads landed or started this week \(threshold >= 70\)/);
  assert.deepEqual(breaches, [], 'a gap is not a breach');
});

test('gaps sort between breaches and passes', () => {
  const thresholds = { a: { min: 70 }, b: { min: 70 }, c: { min: 70 } };
  const metrics = [
    { key: 'a', label: 'a-metric', window: '2026-W41', value: 90 }, // ok
    { key: 'b', label: 'b-metric', window: '2026-W41', value: null }, // gap
    { key: 'c', label: 'c-metric', window: '2026-W41', value: 10 }, // breach
  ];
  const { text } = alertsReport(thresholds, metrics, { weeksCollected: 2 });
  const labels = text.trim().split('\n').map((l) => l.split(' ')[0]);
  assert.deepEqual(labels, ['c-metric', 'b-metric', 'a-metric']);
});

test('evaluate skips metrics with no configured threshold', () => {
  const verdicts = evaluate({ a: { min: 1 } }, [
    { key: 'a', label: 'a', window: 'w', value: 5 },
    { key: 'b', label: 'b', window: 'w', value: 5 },
  ]);
  assert.deepEqual(verdicts.map((v) => v.key), ['a']);
});

test('thresholds.json holds overhead-share and waste-share entries whose reasons cite a baseline file under docs/metrics/ (bw-stxq.7)', () => {
  const thresholds = loadThresholds();
  for (const key of ['beadweaver.overhead_share', 'efficiency.waste_share']) {
    const t = thresholds[key];
    assert.ok(t && typeof t.max === 'number', `${key} has a max`);
    const cited = /docs\/metrics\/[\w.-]+\.md/.exec(t.reason || '');
    assert.ok(cited, `${key}'s reason cites a docs/metrics baseline file`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', '..', cited[0])), `${cited[0]} exists`);
  }
});

test('the project measures breach above their threshold and alert through efficiency.alertMetrics (bw-stxq.7)', () => {
  const { alertMetrics } = require('./efficiency.js');
  const thresholds = loadThresholds();
  const report = {
    weeks: [{ week: '2026-W48', wasteShare: 45 }],
    beadweaver: [{ week: '2026-W48', share: 9.2 }],
  };
  const { breaches } = alertsReport(thresholds, alertMetrics(report), { weeksCollected: 5 });
  assert.deepEqual(breaches.map((b) => b.metric).sort(), ['beadweaver.overhead_share', 'efficiency.waste_share']);
  const quiet = { weeks: [{ week: '2026-W48', wasteShare: 12 }], beadweaver: [{ week: '2026-W48', share: 1.5 }] };
  assert.deepEqual(alertsReport(thresholds, alertMetrics(quiet), { weeksCollected: 5 }).breaches, []);
});

test('a max-bounded threshold breaches above it, not below', () => {
  const verdicts = evaluate({ a: { max: 48 } }, [
    { key: 'a', label: 'a', window: 'w', value: 60 },
  ]);
  assert.equal(verdicts[0].verdict, 'breach');
  const ok = evaluate({ a: { max: 48 } }, [{ key: 'a', label: 'a', window: 'w', value: 10 }]);
  assert.equal(ok[0].verdict, 'ok');
});
