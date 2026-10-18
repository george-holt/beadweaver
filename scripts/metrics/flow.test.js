'use strict';
// Run: node --test scripts/metrics/flow.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { flowFrameRows, report, weekRows, wipRows, mergedNotDeployedRow, isDeployed } = require('./flow.js');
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

test('report() renders every flow row through the shared frame, each with its definition', () => {
  const out = report({ ...store(), deploys: [], weeks: [] });
  assert.match(out, /cycle time: 3h/);
  assert.match(out, /definition: median hours from claim/);
  assert.match(out, /throughput: 3/);
  assert.match(out, /rework: 1/);
});
