import * as assert from 'assert';
import { FakeRepo } from '../../fakes/fakeRepo';
import { GridWorld, ROWS, Row, rowName, assertRow } from '../../merge/invariantGrid';

/**
 * The merge-path invariant grid (bw-jztx.7), all 36 rows, against the in-memory FakeRepo (bw-qcrz). The postconditions are
 * merge/invariantGrid.ts, the same ones integration/mergePathInvariants.test.ts asserts over real git for a sampled subset,
 * which adds what only real git has (scratch checkouts in the temp dir, registered worktrees, the sealed temp root).
 * FakeRepo is held to real git by the QueueGit contract (contracts/queueGit.contract.ts).
 */

function fakeGrid(row: Row): GridWorld {
  const repo = new FakeRepo();
  repo.commitMain('shared.txt', 'base\n');
  const { branch, dir } = repo.makeUnpushedBead('bw-a');
  repo.commitBranch(branch, 'a.txt', 'a');
  repo.commitBranch(branch, 'shared.txt', 'branch\n');
  if (row.pushed) repo.pushBranch(branch);
  if (row.moved !== 'none') repo.commitMain(row.moved === 'conflict' ? 'shared.txt' : 'other.txt', 'main moved\n');
  if (row.dirty) repo.makeUntracked(dir, 'scratch.txt');

  // The fake's integration ref is always there; the grid reads it as the queue's main.
  return {
    git: repo.git,
    workspaceFor: repo.workspaceFor,
    commands: ['pass'],
    worktreePath: dir,
    localMain: () => repo.localMainSha(),
    originMain: () => repo.originMainSha(),
    ref: () => repo.mainSha(),
    originBranch: () => repo.originBranchTip(branch),
    localBranch: () => repo.branchTip(branch),
    isAncestorLocal: (ancestor, of) => repo.isAncestor(ancestor, of),
    isAncestorOrigin: (ancestor, of) => repo.isAncestor(ancestor, of),
    commitsBetween: (from, to) => repo.commitsSince(from).filter((c) => repo.isAncestor(c, to)).length,
    fileAtRef: (name) => repo.mainFile(name)?.trim(),
    worktreeIntact: () => repo.folderExists(dir) && repo.branchFiles(branch)?.['a.txt'] === 'a',
    worktreeGone: () => !repo.folderExists(dir),
    scratchKept: () => repo.hasUntracked(dir, 'scratch.txt'),
    pausedInWorktree: () => repo.git.mergeInProgress(dir),
    extra: () => [],
    dispose: () => repo.dispose(),
  };
}

suite('Merge path invariants (FakeRepo, all rows)', () => {
  test('the grid is every combination of main moved x pushed x dirty x [review]: 36 rows', () => {
    assert.strictEqual(ROWS.length, 36);
    assert.strictEqual(new Set(ROWS.map(rowName)).size, 36);
  });

  for (const row of ROWS) test(`row ${rowName(row)}`, () => assertRow(row, fakeGrid));
});
