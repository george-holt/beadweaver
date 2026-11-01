'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const hb = require('./harness-baseline.js');

const SCRIPT = path.join(__dirname, 'harness-baseline.js');

const ev = (at, body) => ({ text: 'bw-event ' + JSON.stringify({ v: 1, at, ...body }) });
const t = (hhmm, day = '2026-10-21') => `${day}T${hhmm}:00.000Z`;

/**
 * Hand-built fixture, UTC 2026-10-21 (one minute = one unit):
 *   A  session 10:00 -> 10:30
 *   B  session 10:10 -> 10:20   (inside A: overlap)
 *   C  session 11:00 -> 11:10   (after a gap: nothing runs 10:30 -> 11:00)
 *   D  session 11:05 -> never ended; its bead goes needs-merge at 11:20 (closes the interval)
 * Running count AT each start (the session itself included): A 1, B 2, C 1, D 2.
 */
function fixture() {
  const bead = (id, comments, extra = {}) => ({ id, status: 'closed', comments, metadata: {}, ...extra });
  return [
    bead('bw-aaaa', [ev(t('10:00'), { kind: 'session', edge: 'started', source: 'dispatcher' }), ev(t('10:30'), { kind: 'session', edge: 'ended', source: 'dispatcher' })]),
    bead('bw-bbbb', [ev(t('10:10'), { kind: 'session', edge: 'started', source: 'dispatcher' }), ev(t('10:20'), { kind: 'session', edge: 'ended', source: 'dispatcher' })]),
    bead('bw-cccc', [ev(t('11:00'), { kind: 'session', edge: 'started', source: 'dispatcher' }), ev(t('11:10'), { kind: 'session', edge: 'ended', source: 'dispatcher' })]),
    bead('bw-dddd', [ev(t('11:05'), { kind: 'session', edge: 'started', source: 'dispatcher' }), ev(t('11:20'), { kind: 'state', to: 'needs-merge' })]),
  ];
}

test('AC2: running counts at each session start, with an overlap and a gap', () => {
  const { sessions } = hb.reconstructSessions(fixture());
  assert.strictEqual(sessions.length, 4);
  const at = (id) => sessions.find((s) => s.bead === id).runningAtStart;
  assert.strictEqual(at('bw-aaaa'), 1);
  assert.strictEqual(at('bw-bbbb'), 2); // overlap with A
  assert.strictEqual(at('bw-cccc'), 1); // after the gap
  assert.strictEqual(at('bw-dddd'), 2); // overlap with C
});

test('AC2: runningAt over the interval list, including the gap and interval ends', () => {
  const { sessions } = hb.reconstructSessions(fixture());
  const n = (hhmm) => hb.runningAt(sessions, Date.parse(t(hhmm)));
  assert.strictEqual(n('09:59'), 0);
  assert.strictEqual(n('10:15'), 2);
  assert.strictEqual(n('10:20'), 1); // an end is exclusive
  assert.strictEqual(n('10:45'), 0); // the gap
  assert.strictEqual(n('11:07'), 3 - 1); // C and D (A, B are over)
  assert.strictEqual(n('11:15'), 1); // only D
  assert.strictEqual(n('11:20'), 0);
});

test('a session with no end and nothing to close it is reported, not guessed', () => {
  const beads = [{ id: 'bw-eeee', status: 'open', metadata: {}, comments: [ev(t('10:00'), { kind: 'session', edge: 'started', source: 'manual' })] }];
  const r = hb.reconstructSessions(beads);
  assert.strictEqual(r.sessions.length, 0);
  assert.strictEqual(r.unterminated, 1);
});

test('bands: 1-4, 5-8, 9-12, 13+', () => {
  assert.deepStrictEqual([1, 4, 5, 8, 9, 12, 13, 40].map(hb.bandOf), ['1-4', '1-4', '5-8', '5-8', '9-12', '9-12', '13+', '13+']);
});

test('median', () => {
  assert.strictEqual(hb.median([]), null);
  assert.strictEqual(hb.median([3, 1, 2]), 2);
  assert.strictEqual(hb.median([1, 2, 3, 4]), 2.5);
});

/** Merged beads, conflicts, cost and verbs over two weeks, around the 2026-10-20 maxSessions change. */
function weekFixture() {
  const usage = (c) => JSON.stringify({ total_cost_usd: c });
  const merged = (id, day, cost, extra = []) => ({
    id,
    status: 'closed',
    closed_at: `${day}T12:05:00Z`,
    metadata: { merged_commit: 'abc' + id, dispatch_usage: usage(cost) },
    comments: [
      ev(`${day}T10:00:00.000Z`, { kind: 'session', edge: 'started', source: 'dispatcher' }),
      ev(`${day}T10:30:00.000Z`, { kind: 'session', edge: 'ended', source: 'dispatcher' }),
      ev(`${day}T11:00:00.000Z`, { kind: 'state', to: 'needs-merge' }),
      ev(`${day}T12:00:00.000Z`, { kind: 'state', to: 'merged' }),
      ...extra,
    ],
  });
  return [
    merged('bw-m1', '2026-10-15', 10, [ev('2026-10-15T11:30:00.000Z', { kind: 'conflict', files: ['a.ts', 'b.ts'] }), ev('2026-10-15T11:31:00.000Z', { kind: 'verb', name: 'merge', prompted: true })]),
    merged('bw-m2', '2026-10-16', 20),
    merged('bw-m3', '2026-10-22', 4, [ev('2026-10-22T11:30:00.000Z', { kind: 'conflict', files: ['a.ts'] }), ev('2026-10-22T11:40:00.000Z', { kind: 'decision-pick', option: 'x', recommended: true })]),
  ];
}

test('weekly: conflicts per merge, cost per merged bead with the 2026-10-20 change marked, human touches', () => {
  const r = hb.buildReport(weekFixture());
  const w42 = r.weekly.find((w) => w.week === '2026-W42');
  const w43 = r.weekly.find((w) => w.week === '2026-W43');
  assert.strictEqual(w42.merged, 2);
  assert.strictEqual(w42.conflicts, 1);
  assert.strictEqual(w42.conflictsPerMerge, 0.5);
  assert.strictEqual(w42.costPerMerged, 15);
  assert.strictEqual(w42.maxSessionsChange, false);
  assert.strictEqual(w43.merged, 1);
  assert.strictEqual(w43.costPerMerged, 4);
  assert.strictEqual(w43.maxSessionsChange, true); // 2026-10-20 falls in W43
  assert.strictEqual(w42.humanTouches, 1);
  assert.strictEqual(w43.humanTouches, 1);
  assert.strictEqual(w43.touchesPerLanded, 1);
  assert.deepStrictEqual(r.conflictFiles[0], { file: 'a.ts', count: 2 });
});

test('per band: sessions started, merged, cost per merged bead, ready-to-merged time', () => {
  const r = hb.buildReport(weekFixture());
  const band = r.bands.find((b) => b.band === '1-4');
  assert.strictEqual(band.sessionsStarted, 3);
  assert.strictEqual(band.merged, 3);
  assert.strictEqual(band.costPerMerged, round(34 / 3));
  assert.strictEqual(band.medianReadyToMergedHours, 1);
  assert.strictEqual(band.stallOrFailureRate, 0);
});
function round(n) {
  return Math.round(n * 100) / 100;
}

test('AC1: CLI prints the four sections and writes JSON on a fixture jsonl', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hbase-'));
  try {
    const jsonl = path.join(dir, 'issues.jsonl');
    fs.writeFileSync(jsonl, [...fixture(), ...weekFixture()].map((b) => JSON.stringify(b)).join('\n') + '\n');
    const out = path.join(dir, 'baseline.json');
    const r = spawnSync(process.execPath, [SCRIPT, jsonl, '--out', out], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    for (const h of ['1. Concurrency', '2. Conflict rate', '3. Cost per merged bead', '4. Human touches']) {
      assert.ok(r.stdout.includes(h), `missing section ${h}`);
    }
    const j = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.ok(Array.isArray(j.bands) && Array.isArray(j.weekly) && j.source === jsonl);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI takes the path as the first argument when --out follows it, too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-hbase-'));
  try {
    const jsonl = path.join(dir, 'issues.jsonl');
    fs.writeFileSync(jsonl, fixture().map((b) => JSON.stringify(b)).join('\n') + '\n');
    const out = path.join(dir, 'o.json');
    const r = spawnSync(process.execPath, [SCRIPT, '--out', out, jsonl], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(out));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI refuses to run with no path (never defaults to the live store)', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /issues\.jsonl/);
});
