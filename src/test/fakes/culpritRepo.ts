import { FakeRepo } from './fakeRepo';

/**
 * A FakeRepo for the revert tests (bw-ktag): one bead landed whose commit is "the culprit", and, when `conflicting`,
 * a later land on the same file, so reverting the culprit no longer applies cleanly. The revert port is FakeRepo's own
 * (`revertGit`), held to real git by contracts/mergeRevertGit.contract.ts, so these tests need no scripted git.
 */
export async function culpritRepo(conflicting: boolean): Promise<{ repo: FakeRepo; sha: string }> {
  const repo = new FakeRepo();
  const landed = await repo.git.land(repo.makeBead('bw-culprit', 'c.txt', 'one').branch, 'Culprit (bw-culprit)');
  if (!landed.ok) {
    throw new Error(`culpritRepo: ${landed.reason}`);
  }
  if (conflicting) {
    const later = await repo.git.land(repo.makeBead('bw-later', 'c.txt', 'two').branch, 'Later (bw-later)');
    if (!later.ok) {
      throw new Error(`culpritRepo: ${later.reason}`);
    }
  }
  return { repo, sha: landed.commit };
}

/** The bead branches a revert made: every local `bead/*` branch except the two the fixture itself built. */
export function revertBranches(repo: FakeRepo): string[] {
  return repo.beadBranches().filter((b) => b !== 'bead/bw-culprit' && b !== 'bead/bw-later');
}
