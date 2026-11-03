'use strict';
// Run: node --test scripts/metrics/flow.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { flowFrameRows, report, weekRows, wipRows, mergedNotDeployedRow, isDeployed, deployedCommits, sessionRows } = require('./flow.js');
const { formatValue, renderFrame } = require('./frame.js');

const ev = (o) => 'bw-event ' + JSON.stringify({ v: 1, ...o });
const bead = (id, extra) => ({ id, status: 'closed', metadata: {}, ...extra });

function rowFor(rows, key, window) {
  return rows.find((r) => r.key === key && r.window === window);
}

// --- AC1: cycle time, claim-to-first-commit and wait-at-ready are medians over beads closed that
// week; throughput pairs with rework. -----------------------------------------------------------

const store = () => ({
  beads: [
    bead('bw-aaaa', {
      started_at: '2026-10-01T09:00:00Z',
      closed_at: '2026-10-01T11:00:00Z', // cycle 2h
      metadata: { first_commit_at: '2026-10-01T09:30:00Z', handoff_at: '2026-10-01T10:30:00Z', merged_commit: 'A' }, // commit 0.5h, wait 0.5h
    }),
    bead('bw-bbbb', {
      started_at: '2026-10-01T08:00:00Z',
      closed_at: '2026-10-01T12:00:00Z', // cycle 4h
      metadata: { first_commit_at: '2026-10-01T09:00:00Z', handoff_at: '2026-10-01T11:00:00Z', merged_commit: 'C' }, // commit 1h, wait 1h
      comment_count: 2,
    }),
    bead('bw-cccc', { closed_at: '2026-10-01T10:00:00Z' }), // no started_at, no metadata: a gap for every per-close-week metric
  ],
  comments: {
    'bw-bbbb': [ev({ at: '2026-10-01T09:30:00Z', kind: 'verify', attempt: 1, passed: false, failed: ['tests'] }), ev({ at: '2026-10-01T10:30:00Z', kind: 'verify', attempt: 2, passed: true, failed: [] })],
  },
});

test('cycle time, claim-to-first-commit and wait-at-ready: medians over the beads closed that week', () => {
  const rows = flowFrameRows({ ...store(), weeks: [] });
  const week = '2026-W40';
  assert.deepEqual(rowFor(rows, 'flow.cycle_time', week), {
    key: 'flow.cycle_time', label: 'cycle time', window: week, kind: 'duration', value: 3, n: 2,
    definition: 'median hours from claim (started_at) to close, over beads closed that week',
    gaps: ['1 closed bead(s) this week have no started_at; cycle time unknown, not zero'],
  });
  assert.deepEqual(rowFor(rows, 'flow.claim_to_first_commit', week), {
    key: 'flow.claim_to_first_commit', label: 'claim to first commit', window: week, kind: 'duration', value: 0.75, n: 2,
    definition: "median hours from claim (started_at) to the bead branch's first commit, over beads closed that week",
    gaps: ['1 closed bead(s) this week have no first_commit_at (pre-bw-bnak or not recorded); no sample, not zero'],
  });
  assert.deepEqual(rowFor(rows, 'flow.wait_ready', week), {
    key: 'flow.wait_ready', label: 'wait at Ready to merge', window: week, kind: 'duration', value: 0.75, n: 2,
    definition: 'median hours from handoff (Ready to merge) to close, over beads closed that week',
    gaps: ['1 closed bead(s) this week have no handoff_at; wait time unknown, not zero'],
  });
});

test('throughput counts every bead closed that week and pairs with rework, adjacent through the frame', () => {
  const rows = flowFrameRows({ ...store(), weeks: [] });
  const week = '2026-W40';
  const throughput = rowFor(rows, 'flow.throughput', week);
  const rework = rowFor(rows, 'flow.rework', week);
  assert.equal(throughput.value, 3);
  assert.equal(throughput.pairKey, 'flow.rework');
  assert.equal(rework.value, 1, 'one failed verify attempt on bw-bbbb');
  assert.ok(rework.gaps.some((g) => /reopens are not counted/.test(g)), 'rework always flags that reopens are unmeasured, not silently zero');

  const framed = renderFrame(rows.filter((r) => r.window === week));
  const blocks = framed.trim().split('\n\n');
  const tIdx = blocks.findIndex((b) => b.startsWith('throughput:'));
  assert.ok(tIdx >= 0);
  assert.match(blocks[tIdx + 1], /^rework:/, 'rework renders directly beside throughput');
});

// --- bw-sdkc: rework split by cause. -------------------------------------------------------------

test('reworkBucketOf puts each failed verify event in exactly one bucket by its failed checks and reason', () => {
  const { reworkBucketOf } = require('./flow.js');
  const e = (failed, reason) => ({ kind: 'verify', passed: false, failed, ...(reason === undefined ? {} : { reason }) });
  // defect: rerun, test-integrity, acceptance, malformed or stale handoff, exited without a handoff
  assert.equal(reworkBucketOf(e(['rerun'], 'rerun: tests failed')), 'defect');
  assert.equal(reworkBucketOf(e(['test-integrity'], 'test-integrity: .only added')), 'defect');
  assert.equal(reworkBucketOf(e(['acceptance'], 'acceptance: criterion 2 unmet')), 'defect');
  assert.equal(reworkBucketOf(e(['handoff'], 'handoff: handoff is from an earlier attempt')), 'defect');
  assert.equal(reworkBucketOf(e(['handoff'], 'handoff: outcome is not one of done')), 'defect');
  assert.equal(reworkBucketOf(e(['handoff'], 'handoff: session exited with status 1')), 'defect');
  // escalation: the designed stop-for-the-human path
  assert.equal(reworkBucketOf(e(['handoff'], 'handoff: outcome is blocked: need a call')), 'escalation');
  assert.equal(reworkBucketOf(e(['handoff'], 'handoff: session asked: which one?')), 'escalation');
  assert.equal(reworkBucketOf(e(['handoff'], 'handoff: needs-input but no question')), 'escalation');
  // integration: main moved under the bead
  assert.equal(reworkBucketOf(e(['rebase'], 'rebase: rebase onto main conflicts in: a.ts')), 'integration');
  // no reason recorded: unclassifiable, whatever checks failed
  assert.equal(reworkBucketOf(e(['rerun'])), 'no-reason');
  assert.equal(reworkBucketOf(e(['handoff'], '')), 'no-reason');
});

test('the rework row keeps the total and is followed by one row per bucket summing to it, each with its definition', () => {
  const f = (at, failed, reason) => ev({ at, kind: 'verify', attempt: 1, passed: false, failed, ...(reason === undefined ? {} : { reason }) });
  const rows = flowFrameRows({
    beads: [bead('bw-aaaa', { started_at: '2026-10-01T08:00:00Z', closed_at: '2026-10-01T12:00:00Z' })],
    comments: { 'bw-aaaa': [
      f('2026-10-01T09:00:00Z', ['rerun'], 'rerun: x'),
      f('2026-10-01T09:10:00Z', ['handoff'], 'handoff: outcome is blocked: y'),
      f('2026-10-01T09:20:00Z', ['handoff'], 'handoff: session asked: z'),
      f('2026-10-01T09:30:00Z', ['rebase'], 'rebase: conflicts'),
      f('2026-10-01T09:40:00Z', ['rerun']),
    ] },
    weeks: [],
  });
  const week = '2026-W40';
  assert.equal(rowFor(rows, 'flow.rework', week).value, 5, 'total kept for continuity');
  const got = Object.fromEntries(['defect', 'escalation', 'integration', 'no_reason'].map((k) => [k, rowFor(rows, `flow.rework.${k}`, week)]));
  assert.deepEqual(Object.values(got).map((r) => r.value), [1, 2, 1, 1]);
  for (const r of Object.values(got)) assert.ok(r.definition.length > 20, `${r.key} carries its definition`);
});

test('a bead missing a timestamp a metric needs renders "no data" rather than a false zero when it is the only bead that week', () => {
  const rows = flowFrameRows({ beads: [bead('bw-zzzz', { closed_at: '2026-10-01T10:00:00Z' })], comments: {}, weeks: [] });
  const week = '2026-W40';
  assert.equal(formatValue(rowFor(rows, 'flow.cycle_time', week)), 'no data');
  assert.equal(formatValue(rowFor(rows, 'flow.claim_to_first_commit', week)), 'no data');
  assert.equal(formatValue(rowFor(rows, 'flow.wait_ready', week)), 'no data');
  // throughput is a true, always-known count: the bead landed this week regardless of its other gaps.
  assert.equal(rowFor(rows, 'flow.throughput', week).value, 1);
});

// --- WIP: beads claimed on or before a week's end, not yet closed by then. ----------------------

test('WIP at a week\'s end counts a bead claimed before that end and not yet closed by it', () => {
  const beads = [
    bead('bw-long', { status: 'closed', started_at: '2026-09-20T09:00:00Z', closed_at: '2026-10-05T09:00:00Z' }), // spans W39-W41
    bead('bw-open', { status: 'in_progress', started_at: '2026-10-01T09:00:00Z' }), // still open
  ];
  const rows = wipRows(beads, ['2026-W40', '2026-W41'], new Date('2026-10-05T12:00:00Z'));
  const w40 = rows.find((r) => r.window === '2026-W40');
  const w41 = rows.find((r) => r.window === '2026-W41');
  assert.equal(w40.value, 2, 'both beads were claimed and still open at the end of W40');
  assert.equal(w41.value, 1, 'bw-long closed within W41, before its end; bw-open is still WIP');
  assert.deepEqual(w40.gaps, []);
});

test('an open bead with no started_at is a WIP gap at every week, never silently excluded or zero', () => {
  const beads = [bead('bw-noclaim', { status: 'open' })];
  const rows = wipRows(beads, ['2026-W40', '2026-W41'], new Date('2026-10-05T12:00:00Z'));
  for (const r of rows) {
    assert.equal(r.value, 0);
    assert.match(r.gaps[0], /1 bead\(s\) open now with no started_at/);
  }
});

// --- merged, not deployed: closed beads whose merged_commit has not reached any deploy. ---------

function tmpGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-flow-git-'));
  const run = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  run(['init', '-q']);
  run(['config', 'user.email', 'test@example.com']);
  run(['config', 'user.name', 'test']);
  fs.writeFileSync(path.join(dir, 'f.txt'), '1');
  run(['add', '.']);
  run(['commit', '-q', '-m', 'A']);
  const a = run(['rev-parse', 'HEAD']).stdout.trim();
  fs.writeFileSync(path.join(dir, 'f.txt'), '2');
  run(['add', '.']);
  run(['commit', '-q', '-m', 'B']);
  const b = run(['rev-parse', 'HEAD']).stdout.trim();
  fs.writeFileSync(path.join(dir, 'f.txt'), '3');
  run(['add', '.']);
  run(['commit', '-q', '-m', 'C']);
  const c = run(['rev-parse', 'HEAD']).stdout.trim();
  return { dir, a, b, c };
}

test('isDeployed: a merged_commit reachable from a deploy-log commit counts as deployed', () => {
  const { dir, a, b, c } = tmpGitRepo();
  try {
    assert.equal(isDeployed(dir, a, [b]), true, 'A is an ancestor of the deployed commit B');
    assert.equal(isDeployed(dir, c, [b]), false, 'C was committed after the deploy at B; not yet shipped');
    assert.equal(isDeployed(dir, b, [b]), true, 'the deploy commit itself counts as deployed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('deployedCommits: one set of every commit reachable from the deploy-log commits; an unknown deploy commit contributes nothing (bw-pctd)', () => {
  const { dir, a, b, c } = tmpGitRepo();
  try {
    const set = deployedCommits(dir, [b, '0'.repeat(40)]);
    assert.equal(set.has(a), true, 'A is an ancestor of B');
    assert.equal(set.has(b), true, 'the deploy commit itself');
    assert.equal(set.has(c), false, 'C is newer than the deploy');
    assert.equal(deployedCommits(dir, []).size, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('merged-not-deployed: counts closed beads whose merge has not reached a deploy, and flags beads with no merged_commit as a gap', () => {
  const { dir, a, b, c } = tmpGitRepo();
  try {
    const beads = [
      bead('bw-shipped', { closed_at: '2026-10-01T10:00:00Z', metadata: { handoff_at: '2026-10-01T09:00:00Z', merged_commit: a } }),
      bead('bw-pending', { closed_at: '2026-10-01T10:00:00Z', metadata: { handoff_at: '2026-10-01T09:00:00Z', merged_commit: c } }),
      bead('bw-nocommit', { closed_at: '2026-10-01T10:00:00Z', metadata: { handoff_at: '2026-10-01T09:00:00Z' } }), // reached the queue, no merged_commit recorded
      bead('bw-abandoned', { closed_at: '2026-10-01T10:00:00Z', metadata: {} }), // closed without ever reaching the queue: not this metric's concern
    ];
    const row = mergedNotDeployedRow(beads, [b], { cwd: dir, now: new Date('2026-10-01T00:00:00Z') });
    assert.equal(row.value, 1, 'only bw-pending (merged_commit C) has not reached the deploy at B');
    assert.equal(row.n, 2, 'the denominator is beads that reached the queue and carry a merged_commit');
    assert.deepEqual(row.gaps, ["1 bead(s) reached Ready to merge and closed but carry no merged_commit; cannot tell whether they shipped, not counted as zero"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- bw-sheg: flow efficiency (active / elapsed session time) and parked time by reason, from session events. ---

const session = (at, edge, extra = {}) => ev({ at, kind: 'session', edge, source: 'dispatcher', ...extra });
const quiet = (at, since, why = {}) => session(at, 'went-quiet', { since, blockers: [], waits: [], throttled: [], ...why });

const sessionStore = () => ({
  beads: [bead('bw-s1', { status: 'in_progress' }), bead('bw-s2'), bead('bw-s3', { status: 'in_progress' }), bead('bw-s4', { status: 'in_progress' })],
  comments: {
    // 10:00-14:00 (4h): quiet 10:30-11:30 waiting on a human (1h), quiet 12:00-12:30 blocked (0.5h, noticed 12:10).
    'bw-s1': [
      session('2026-10-01T10:00:00Z', 'started'),
      quiet('2026-10-01T10:40:00Z', '2026-10-01T10:30:00Z', { waits: ['ask'], blockers: ['bw-x'] }),
      session('2026-10-01T11:31:00Z', 'active-again', { since: '2026-10-01T11:30:00Z' }),
      quiet('2026-10-01T12:10:00Z', '2026-10-01T12:00:00Z', { blockers: ['bw-x'] }),
      session('2026-10-01T12:30:00Z', 'active-again', { since: '2026-10-01T12:30:00Z' }),
      session('2026-10-01T14:00:00Z', 'ended'),
    ],
    // A manual session, 09:00-11:00 (2h): quiet 09:30 until it ended, throttled (1.5h).
    'bw-s2': [
      ev({ at: '2026-10-02T09:00:00Z', kind: 'session', edge: 'started', source: 'manual' }),
      quiet('2026-10-02T09:40:00Z', '2026-10-02T09:30:00Z', { throttled: [{ window: 'five-hour', resetsAt: '2026-10-02T12:00:00Z' }] }),
      ev({ at: '2026-10-02T11:00:00Z', kind: 'session', edge: 'ended', source: 'manual', outcome: 'submitted' }),
    ],
    // A resumed session, 13:00-15:00 (2h): quiet 13:00-14:00 with nothing to explain it, so deprioritized (1h).
    'bw-s3': [session('2026-10-03T13:00:00Z', 'resumed'), quiet('2026-10-03T13:10:00Z', '2026-10-03T13:00:00Z'), session('2026-10-03T14:00:00Z', 'active-again'), session('2026-10-03T15:00:00Z', 'ended')],
    // Started, never ended (still running, or the end was lost): no sample, a gap.
    'bw-s4': [session('2026-10-01T09:00:00Z', 'started')],
  },
});

test('flow efficiency: active over elapsed session time, per ISO week of the session start, with definition and gaps', () => {
  const rows = sessionRows(sessionStore().beads, sessionStore().comments);
  const eff = rowFor(rows, 'flow.efficiency', '2026-W40');
  // elapsed 4 + 2 + 2 = 8h; parked 1.5 + 1.5 + 1 = 4h; active 4h.
  assert.equal(eff.value, 50);
  assert.equal(eff.n, 3);
  assert.equal(eff.kind, 'percent');
  assert.match(eff.definition, /active.*elapsed/);
  assert.deepEqual(eff.gaps, ['1 session(s) started this week have no ended event (still running, or the end was not recorded); not counted']);
});

test('parked time split by reason: blocked, waiting on human, throttled, deprioritized -- each with definition and gaps', () => {
  const rows = sessionRows(sessionStore().beads, sessionStore().comments);
  const week = '2026-W40';
  const parked = (key) => rowFor(rows, key, week);
  assert.deepEqual(
    ['flow.parked_blocked', 'flow.parked_waiting_human', 'flow.parked_throttled', 'flow.parked_deprioritized'].map((k) => [k, parked(k).value, parked(k).n]),
    [
      ['flow.parked_blocked', 0.5, 1],
      ['flow.parked_waiting_human', 1, 1], // a quiet with a human wait counts there even with a blocker open too
      ['flow.parked_throttled', 1.5, 1],
      ['flow.parked_deprioritized', 1, 1],
    ],
  );
  for (const k of ['flow.parked_blocked', 'flow.parked_waiting_human', 'flow.parked_throttled', 'flow.parked_deprioritized']) {
    assert.equal(parked(k).kind, 'duration');
    assert.ok(parked(k).definition.length > 0, k);
    assert.ok(Array.isArray(parked(k).gaps), k);
  }
});

test('flowFrameRows includes the session rows, and npm run metrics prints them through the frame', () => {
  const out = report({ ...sessionStore(), deploys: [], weeks: [] });
  assert.match(out, /flow efficiency: 50% \(n=3, 2026-W40\)/);
  assert.match(out, /parked, waiting on human: 1h \(n=1, 2026-W40\)/);
  assert.match(out, /parked, blocked: 0\.5h/);
  assert.match(out, /parked, throttled: 1\.5h/);
  assert.match(out, /parked, deprioritized: 1h/);
});

test('a quiet span is unobserved up to the last phase the agent reported inside it, and keeps its own reason after (bw-zttx.2)', () => {
  const comments = {
    // 10:00-12:00 (2h): quiet since 10:00 with nothing to explain it, but the agent reported `red` at 10:40 -- its
    // output never reached the dispatcher: 10:00-10:40 unobserved, 10:40-10:50 deprioritized. Then a genuinely
    // quiet 11:00-11:30 with no phase: deprioritized.
    'bw-u1': [
      session('2026-10-01T10:00:00Z', 'started'),
      quiet('2026-10-01T10:31:00Z', '2026-10-01T10:00:00Z'),
      ev({ at: '2026-10-01T10:40:00Z', kind: 'phase', phase: 'red', ac: 1, behavior: 1 }),
      session('2026-10-01T10:50:00Z', 'active-again', { since: '2026-10-01T10:50:00Z' }),
      quiet('2026-10-01T11:31:00Z', '2026-10-01T11:00:00Z'),
      session('2026-10-01T11:40:00Z', 'active-again', { since: '2026-10-01T11:30:00Z' }),
      session('2026-10-01T12:00:00Z', 'ended'),
    ],
    // 13:00-14:00: the phase lands after the quiet's `since` but before the went-quiet is written, and the
    // went-quiet records a pending ask: 13:00-13:20 unobserved, 13:20-14:00 still waiting on the human.
    'bw-u2': [
      session('2026-10-01T13:00:00Z', 'started'),
      ev({ at: '2026-10-01T13:20:00Z', kind: 'phase', phase: 'seams' }),
      quiet('2026-10-01T13:50:00Z', '2026-10-01T13:00:00Z', { waits: ['ask'] }),
      session('2026-10-01T14:00:00Z', 'ended'),
    ],
  };
  const rows = sessionRows([bead('bw-u1'), bead('bw-u2')], comments);
  const parked = (key) => rowFor(rows, key, '2026-W40');
  assert.deepEqual([parked('flow.parked_unobserved').value, parked('flow.parked_unobserved').n], [1, 2]);
  assert.deepEqual([parked('flow.parked_deprioritized').value, parked('flow.parked_deprioritized').n], [0.67, 2]);
  assert.deepEqual([parked('flow.parked_waiting_human').value, parked('flow.parked_waiting_human').n], [0.67, 1]);
  assert.match(parked('flow.parked_unobserved').definition, /phase/);
});

test('no session events at all: no session rows, so no false 0% or 0h', () => {
  assert.deepEqual(sessionRows([bead('bw-q')], {}), []);
});

test('report() renders every flow row through the shared frame, each with its definition', () => {
  const out = report({ ...store(), deploys: [], weeks: [] });
  assert.match(out, /cycle time: 3h/);
  assert.match(out, /definition: median hours from claim/);
  assert.match(out, /throughput: 3/);
  assert.match(out, /rework: 1/);
});
