'use strict';
// Run: node --test scripts/metrics/dora.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  parseDeployLog,
  isAncestor,
  firstDeployReaching,
  deployFrequency,
  rollbackMap,
  median,
  report,
  renderReport,
  frameRows,
} = require('./dora.js');

// ---------------------------------------------------------------------------
// Fixture git repo (bw-ypgw AC1/AC2): a linear main --
//   c1 (feature A) -> c2 (feature B, buggy) -> c3 (the bug's fix) -> c4 (feature E, later rolled back)
// plus `orphan`, a sibling of c1 never merged forward -- unreachable from any deploy, for the
// "before the deploy log's first entry" / "not yet deployed" gaps.
// ---------------------------------------------------------------------------

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}

function buildRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-dora-repo-'));
  git(dir, ['init']);
  git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(dir, ['config', 'user.name', 'dora-test']);
  git(dir, ['config', 'user.email', 'dora-test@localhost']);
  const commit = (msg) => {
    git(dir, ['commit', '--allow-empty', '-m', msg]);
    return git(dir, ['rev-parse', 'HEAD']);
  };
  const c1 = commit('feature A');
  git(dir, ['checkout', '--detach', c1]);
  const orphan = commit('orphan, never merged forward');
  git(dir, ['checkout', 'main']);
  const c2 = commit('feature B (buggy)');
  const c3 = commit("the fix for feature B's bug");
  const c4 = commit('feature E (later rolled back)');
  return { dir, c1, c2, c3, c4, orphan };
}

function rmRepo(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// AC1: over a fixture deploy log, store and git repo, the report gives the expected deploy count
// per week, lead time median with merge-to-main beside it, change failure rate and time to restore.
// ---------------------------------------------------------------------------

test('AC1: report() computes deploy frequency, lead time + merge-to-main, change failure rate and time to restore', () => {
  const repo = buildRepo();
  try {
    const deploys = [
      { at: '2026-10-01T10:00:00Z', commit: repo.c1, source: 'activation' }, // D1, W40 -- ships feature A
      { at: '2026-10-02T10:00:00Z', commit: repo.c2, source: 'activation' }, // D2, W40 -- ships feature B (the bug's cause); CHANGE FAILURE
      { at: '2026-10-03T09:00:00Z', commit: repo.c3, source: 'activation' }, // D3, W40 -- ships the fix; restores D2
      { at: '2026-10-08T10:00:00Z', commit: repo.c4, source: 'activation' }, // D4, W41 -- ships feature E; CHANGE FAILURE (rollback)
      { at: '2026-10-09T10:00:00Z', commit: repo.c3, source: 'rollback', replaces: repo.c4 }, // R, W41 -- restores D4
    ];
    const beads = [
      {
        id: 'bw-aaaa',
        type: 'task',
        status: 'closed',
        started_at: '2026-09-29T08:00:00Z',
        closed_at: '2026-09-30T12:00:00Z',
        metadata: { merged_commit: repo.c1, first_commit_at: '2026-09-29T09:00:00Z' },
      },
      {
        // first_commit_at absent -- predates bw-bnak -- falls back to claim time (started_at).
        id: 'bw-bbbb',
        type: 'task',
        status: 'closed',
        started_at: '2026-10-01T20:00:00Z',
        closed_at: '2026-10-02T08:00:00Z',
        metadata: { merged_commit: repo.c2 },
      },
      {
        id: 'bw-vvvv',
        type: 'bug',
        status: 'closed',
        created_at: '2026-10-02T15:00:00Z',
        started_at: '2026-10-02T15:30:00Z',
        closed_at: '2026-10-02T18:00:00Z',
        metadata: { merged_commit: repo.c3, first_commit_at: '2026-10-02T16:00:00Z', caused_by: 'bw-bbbb' },
      },
      {
        id: 'bw-eeee',
        type: 'task',
        status: 'closed',
        started_at: '2026-10-08T05:00:00Z',
        closed_at: '2026-10-08T09:00:00Z',
        metadata: { merged_commit: repo.c4, first_commit_at: '2026-10-08T06:00:00Z' },
      },
    ];

    const result = report({ deploys, beads, repoDir: repo.dir });

    // Deploy count per week.
    assert.deepStrictEqual(result.deployFrequency.byWeek, { '2026-W40': 3, '2026-W41': 2 });
    assert.strictEqual(result.deployFrequency.total, 5);

    // Lead time (first commit, or claim time, to the first deploy reaching merged_commit).
    const hours = (fromIso, toIso) => (Date.parse(toIso) - Date.parse(fromIso)) / 3600000;
    const leadA = hours('2026-09-29T09:00:00Z', '2026-10-01T10:00:00Z'); // 49h
    const leadB = hours('2026-10-01T20:00:00Z', '2026-10-02T10:00:00Z'); // 14h, claim-time fallback
    const leadBug = hours('2026-10-02T16:00:00Z', '2026-10-03T09:00:00Z'); // 17h
    const leadE = hours('2026-10-08T06:00:00Z', '2026-10-08T10:00:00Z'); // 4h
    assert.strictEqual(result.leadTime.n, 4);
    const sortedLeads = [leadA, leadB, leadBug, leadE].sort((a, b) => a - b);
    const expectedLeadMedian = (sortedLeads[1] + sortedLeads[2]) / 2;
    assert.ok(Math.abs(result.leadTime.medianHours - expectedLeadMedian) < 1e-6);

    // Merge-to-main sits beside lead time: same start to closed_at.
    const mtmA = hours('2026-09-29T09:00:00Z', '2026-09-30T12:00:00Z'); // 27h
    const mtmB = hours('2026-10-01T20:00:00Z', '2026-10-02T08:00:00Z'); // 12h
    const mtmBug = hours('2026-10-02T16:00:00Z', '2026-10-02T18:00:00Z'); // 2h
    const mtmE = hours('2026-10-08T06:00:00Z', '2026-10-08T09:00:00Z'); // 3h
    assert.strictEqual(result.mergeToMain.n, 4);
    const sortedMtm = [mtmA, mtmB, mtmBug, mtmE].sort((a, b) => a - b);
    const expectedMtmMedian = (sortedMtm[1] + sortedMtm[2]) / 2;
    assert.ok(Math.abs(result.mergeToMain.medianHours - expectedMtmMedian) < 1e-6);

    // Change failure rate: D2 (the bug's caused_by bead first shipping) and D4 (rolled back) of 5 deploys.
    assert.deepStrictEqual(result.changeFailureRate, { count: 2, of: 5, percent: 40 });

    // Time to restore: D2 -> D3 (23h), D4 -> the rollback (24h); none still open.
    assert.strictEqual(result.timeToRestore.n, 2);
    assert.strictEqual(result.timeToRestore.openCount, 0);
    const restoreD2 = hours('2026-10-02T10:00:00Z', '2026-10-03T09:00:00Z'); // 23h
    const restoreD4 = hours('2026-10-08T10:00:00Z', '2026-10-09T10:00:00Z'); // 24h
    const expectedRestoreMedian = (restoreD2 + restoreD4) / 2;
    assert.ok(Math.abs(result.timeToRestore.medianHours - expectedRestoreMedian) < 1e-6);

    // The one gap this scenario exercises on its own: bw-bbbb's claim-time fallback.
    assert.deepStrictEqual(result.gaps.claimTimeFallback, ['bw-bbbb']);
    assert.deepStrictEqual(result.gaps.noMergedCommit, []);

    // renderReport() surfaces the same four numbers, in AC1's order.
    const text = renderReport(result);
    assert.match(text, /deploy frequency \(per week\):\n {2}2026-W40: 3\n {2}2026-W41: 2/);
    assert.match(text, new RegExp(`lead time: median ${expectedLeadMedian.toFixed(1)}h \\(n=4\\)`));
    assert.match(text, new RegExp(`merge-to-main: median ${expectedMtmMedian.toFixed(1)}h \\(n=4\\)`));
    assert.match(text, /change failure rate: 40% \(2\/5\)/);
    assert.match(text, new RegExp(`time to restore: median ${expectedRestoreMedian.toFixed(1)}h \\(n=2, 0 still open\\)`));

    // frameRows() pairs deploy frequency with change failure rate, and lead time with time to restore.
    const rows = frameRows(result, '2026-W40..W41');
    const byKey = new Map(rows.map((r) => [r.key, r]));
    assert.strictEqual(byKey.get('dora.deploy_frequency').pairKey, 'dora.change_failure_rate');
    assert.strictEqual(byKey.get('dora.change_failure_rate').pairKey, 'dora.deploy_frequency');
    assert.strictEqual(byKey.get('dora.lead_time').pairKey, 'dora.time_to_restore');
    assert.strictEqual(byKey.get('dora.time_to_restore').pairKey, 'dora.lead_time');
    assert.strictEqual(byKey.get('dora.change_failure_rate').value, 40);
  } finally {
    rmRepo(repo.dir);
  }
});

// ---------------------------------------------------------------------------
// AC2: gaps are listed -- beads with no merged_commit, beads on claim-time fallback, bugs with no
// caused_by, time before the deploy log's first entry.
// ---------------------------------------------------------------------------

test('AC2: gaps are listed for every kind the report cannot derive cleanly', () => {
  const repo = buildRepo();
  try {
    const deploys = [{ at: '2026-10-01T10:00:00Z', commit: repo.c1, source: 'activation' }];
    const beads = [
      // first_commit_at present, merged_commit reachable from the one deploy: a clean sample, not a gap.
      { id: 'bw-aaaa', type: 'task', status: 'closed', closed_at: '2026-09-30T12:00:00Z', metadata: { merged_commit: repo.c1, first_commit_at: '2026-09-29T09:00:00Z' } },
      // No merged_commit at all.
      { id: 'bw-noco', type: 'task', status: 'closed', closed_at: '2026-10-01T00:00:00Z', started_at: '2026-09-20T00:00:00Z', metadata: {} },
      // merged_commit is the orphan (unreachable from any deploy); first_commit_at predates the log's first entry.
      { id: 'bw-befo', type: 'task', status: 'closed', closed_at: '2026-09-26T00:00:00Z', metadata: { merged_commit: repo.orphan, first_commit_at: '2026-09-25T00:00:00Z' } },
      // Same unreachable commit, but first_commit_at is after the log's first entry: not a before-log-start gap.
      { id: 'bw-notd', type: 'task', status: 'closed', closed_at: '2026-10-06T00:00:00Z', metadata: { merged_commit: repo.orphan, first_commit_at: '2026-10-05T00:00:00Z' } },
      // A bug with no caused_by: unattributed, a gap -- never silently a non-failure.
      { id: 'bw-jjjj', type: 'bug', status: 'closed', closed_at: '2026-10-01T00:00:00Z', metadata: {} },
    ];

    const result = report({ deploys, beads, repoDir: repo.dir });

    // bw-jjjj (the unattributed bug) also has no merged_commit of its own, so it is a lead-time gap too.
    assert.deepStrictEqual(result.gaps.noMergedCommit, ['bw-noco', 'bw-jjjj']);
    assert.deepStrictEqual(result.gaps.claimTimeFallback, []);
    assert.deepStrictEqual(result.gaps.beforeLogStart, ['bw-befo']);
    assert.deepStrictEqual(result.gaps.notYetDeployed, ['bw-notd']);
    assert.deepStrictEqual(result.gaps.bugsNoCausedBy, ['bw-jjjj']);

    // The one clean sample still contributes, so gaps never silently hide the whole result.
    assert.strictEqual(result.leadTime.n, 1);

    const text = renderReport(result);
    assert.match(text, /no merged_commit: 2/);
    assert.match(text, /claim-time fallback: 0/);
    assert.match(text, /before the deploy log's first entry: 1/);
    assert.match(text, /not yet deployed: 1/);
    assert.match(text, /bugs with no caused_by: 1/);
  } finally {
    rmRepo(repo.dir);
  }
});

test('AC2: a caused_by bead with no merged_commit, or whose change was never deployed, is its own gap -- the bug is never counted a non-failure', () => {
  const repo = buildRepo();
  try {
    const deploys = [{ at: '2026-10-01T10:00:00Z', commit: repo.c1, source: 'activation' }];
    const beads = [
      { id: 'bw-cause', type: 'task', status: 'open', metadata: {} }, // never merged
      { id: 'bw-bug1', type: 'bug', status: 'closed', closed_at: '2026-10-01T00:00:00Z', metadata: { caused_by: 'bw-cause' } },
      { id: 'bw-cause2', type: 'task', status: 'closed', closed_at: '2026-09-26T00:00:00Z', metadata: { merged_commit: repo.orphan } },
      { id: 'bw-bug2', type: 'bug', status: 'closed', closed_at: '2026-10-01T00:00:00Z', metadata: { caused_by: 'bw-cause2' } },
    ];

    const result = report({ deploys, beads, repoDir: repo.dir });
    assert.deepStrictEqual(result.gaps.causedByNoMergedCommit, ['bw-bug1']);
    assert.deepStrictEqual(result.gaps.causedByNotDeployed, ['bw-bug2']);
    assert.deepStrictEqual(result.changeFailureRate, { count: 0, of: 1, percent: 0 });
  } finally {
    rmRepo(repo.dir);
  }
});

// ---------------------------------------------------------------------------
// Unit coverage of the smaller pieces.
// ---------------------------------------------------------------------------

test('a bug bead named by bd\'s own `issue_type` field (not `type`) is still recognised as a bug', () => {
  const repo = buildRepo();
  try {
    const deploys = [{ at: '2026-10-01T10:00:00Z', commit: repo.c1, source: 'activation' }];
    const beads = [{ id: 'bw-jjjj', issue_type: 'bug', status: 'closed', closed_at: '2026-10-01T00:00:00Z', metadata: {} }];
    const result = report({ deploys, beads, repoDir: repo.dir });
    assert.deepStrictEqual(result.gaps.bugsNoCausedBy, ['bw-jjjj']);
  } finally {
    rmRepo(repo.dir);
  }
});

test('parseDeployLog sorts by `at` and skips torn lines', () => {
  const text = '{"at":"2026-10-02T00:00:00Z","commit":"b","source":"activation"}\nnot json\n{"at":"2026-10-01T00:00:00Z","commit":"a","source":"activation"}\n';
  const entries = parseDeployLog(text);
  assert.deepStrictEqual(entries.map((e) => e.commit), ['a', 'b']);
});

test('isAncestor is true for a commit and itself, true for an ancestor, false for an unrelated commit', () => {
  const repo = buildRepo();
  try {
    assert.strictEqual(isAncestor(repo.dir, repo.c1, repo.c1), true);
    assert.strictEqual(isAncestor(repo.dir, repo.c1, repo.c4), true);
    assert.strictEqual(isAncestor(repo.dir, repo.c4, repo.c1), false);
    assert.strictEqual(isAncestor(repo.dir, repo.orphan, repo.c2), false);
  } finally {
    rmRepo(repo.dir);
  }
});

test('firstDeployReaching finds the earliest deploy (by `at`) whose commit descends from the given commit', () => {
  const repo = buildRepo();
  try {
    const deploys = [
      { at: '2026-10-03T00:00:00Z', commit: repo.c4, source: 'activation' },
      { at: '2026-10-01T00:00:00Z', commit: repo.c2, source: 'activation' },
      { at: '2026-10-02T00:00:00Z', commit: repo.c3, source: 'activation' },
    ];
    assert.strictEqual(firstDeployReaching(deploys, repo.dir, repo.c1).commit, repo.c2);
    assert.strictEqual(firstDeployReaching(deploys, repo.dir, repo.orphan), undefined);
  } finally {
    rmRepo(repo.dir);
  }
});

test('deployFrequency buckets by ISO week and counts every source', () => {
  const freq = deployFrequency([
    { at: '2026-10-01T10:00:00Z', commit: 'a', source: 'activation' },
    { at: '2026-10-02T10:00:00Z', commit: 'b', source: 'promote' },
    { at: '2026-10-09T10:00:00Z', commit: 'c', source: 'rollback' },
  ]);
  assert.deepStrictEqual(Object.fromEntries(freq.byWeek), { '2026-W40': 2, '2026-W41': 1 });
  assert.strictEqual(freq.total, 3);
});

test('rollbackMap keys by the superseded commit, not the rollback\'s own', () => {
  const map = rollbackMap([
    { at: '2026-10-01T00:00:00Z', commit: 'good', source: 'rollback', replaces: 'bad' },
    { at: '2026-10-01T00:00:00Z', commit: 'bad', source: 'activation' },
  ]);
  assert.strictEqual(map.get('bad').commit, 'good');
  assert.strictEqual(map.get('good'), undefined);
});

test('median: even and odd counts, empty is null', () => {
  assert.strictEqual(median([]), null);
  assert.strictEqual(median([5]), 5);
  assert.strictEqual(median([1, 3]), 2);
  assert.strictEqual(median([3, 1, 2]), 2);
});
