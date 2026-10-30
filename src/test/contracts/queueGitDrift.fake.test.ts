import * as assert from 'assert';
import { QueueGit } from '../../dispatch/mergeQueue';
import { FakeRepo } from '../fakes/fakeRepo';
import { queueGitScenarios } from './queueGit.contract';

/**
 * bw-qhru.5 criterion (d): the contract is only worth having if a fake that drifts from git fails it. Each case
 * changes ONE behaviour of an otherwise correct fake and names the contract scenario that must catch it.
 */
const drifts: { drift: string; mutate(git: QueueGit, w: FakeRepo): QueueGit; caught: RegExp }[] = [
  { drift: 'isOnMain says yes to everything', mutate: (g) => ({ ...g, isOnMain: async () => true }), caught: /^isOnMain/ },
  { drift: 'worktreeDirty ignores untracked files', mutate: (g) => ({ ...g, worktreeDirty: async () => false }), caught: /^worktreeDirty/ },
  { drift: 'removeBranch leaves the branch behind', mutate: (g) => ({ ...g, removeBranch: async () => undefined }), caught: /^removeBranch/ },
  { drift: 'originBranch never reports origin\'s copy (bw-rkyk)', mutate: (g) => ({ ...g, originBranch: async () => ({ kind: 'absent' as const }) }), caught: /^originBranch: diverged/ },
  {
    drift: 'land reports a conflict without saying so',
    mutate: (g) => ({ ...g, land: async (b, m) => { const r = await g.land(b, m); return r.ok ? r : { ok: false, reason: 'failed' }; } }),
    caught: /conflicts with main/,
  },
  // The cleanup pre-filter (bw-qnwx): what the reconciler removes a closed bead's worktree and branch on.
  { drift: 'worktreeExists says yes to everything', mutate: (g) => ({ ...g, worktreeExists: async () => true }), caught: /^worktreeExists/ },
  { drift: 'worktreeExists takes an orphaned folder for a worktree', mutate: (g, w) => ({ ...g, worktreeExists: async (d) => w.folderExists(d) }), caught: /^worktreeExists/ },
  { drift: 'branchExists says yes to everything', mutate: (g) => ({ ...g, branchExists: async () => true }), caught: /^branchExists/ },
  { drift: 'branchExists matches a prefix of a branch name', mutate: (g, w) => ({ ...g, branchExists: async (b) => [`${b}`, `${b}e`].some((n) => w.localBranchExists(n)) }), caught: /^branchExists/ },
  { drift: 'branchMergedTip returns the tip whether or not it is on main', mutate: (g, w) => ({ ...g, branchMergedTip: async (b) => w.branchTip(b) || undefined }), caught: /^branchMergedTip: undefined for a squash-merged/ },
  { drift: 'branchMergedTip calls any existing branch merged', mutate: (g, w) => ({ ...g, branchMergedTip: async (b) => w.branchTip(b) || undefined }), caught: /^branchMergedTip: undefined for an unmerged/ },
  { drift: 'branchMergedTip never finds a merged tip', mutate: (g) => ({ ...g, branchMergedTip: async () => undefined }), caught: /^branchMergedTip: the tip once main/ },
  { drift: 'branchMergedTip needs the tip to BE main, not merely on it', mutate: (g, w) => ({ ...g, branchMergedTip: async (b) => (w.branchTip(b) === w.originMainSha() ? w.branchTip(b) : undefined) }), caught: /^branchMergedTip: the tip once main/ },
  { drift: 'branchMergedTip keeps answering for a removed branch', mutate: (g, w) => { const seen = new Map<string, string>(); return { ...g, branchMergedTip: async (b) => { const tip = w.branchTip(b) || seen.get(b); if (tip) seen.set(b, tip); return tip !== undefined && (await g.isOnMain(tip)) ? tip : undefined; } }; }, caught: /^branchMergedTip: undefined for a branch that does not exist/ },
  { drift: 'branchMergedTip reads local main, not origin\'s', mutate: (g, w) => ({ ...g, branchMergedTip: async (b) => (w.branchTip(b) !== '' && w.mainSha() === w.originMainSha() ? g.branchMergedTip(b) : undefined) }), caught: /^branchMergedTip and isOnMain read origin/ },
  { drift: 'branchStats says nothing', mutate: (g) => ({ ...g, branchStats: async () => undefined }), caught: /^branchStats: undefined for an unknown branch/ },
  { drift: 'branchStats dates the branch by its newest commit', mutate: (g, w) => ({ ...g, branchStats: async (b) => { const s = await g.branchStats(b); return s && { ...s, firstCommitAt: w.commitAuthorTime(w.branchTip(b)) }; } }), caught: /^branchStats: undefined for an unknown branch/ },
  { drift: 'branchStats counts a squash-merged branch as merged', mutate: (g) => ({ ...g, branchStats: async (b) => { const s = await g.branchStats(b); return s && (await g.findCommitsByMessage(`Title (${b.replace(/^bead\//, '')})`)).length > 0 ? undefined : s; } }), caught: /^branchStats: a squash-merged/ },
  { drift: 'findCommitsByMessage searches local main, not origin\'s', mutate: (g, w) => ({ ...g, findCommitsByMessage: async (s) => (w.mainSha() === w.originMainSha() ? g.findCommitsByMessage(s) : []) }), caught: /^findCommitsByMessage searches origin/ },
];

suite('QueueGit contract catches a drifting fake (bw-qhru.5)', () => {
  for (const { drift, mutate, caught } of drifts) {
    test(`${drift}: the contract fails ${caught}`, async () => {
      const failures: string[] = [];
      for (const scenario of queueGitScenarios) {
        const w = new FakeRepo();
        (w as { git: QueueGit }).git = mutate(w.git, w);
        try {
          await scenario.run(w);
        } catch {
          failures.push(scenario.title);
        }
      }
      assert.strictEqual(failures.filter((t) => caught.test(t)).length, 1, `no scenario matching ${caught} failed; failed: ${JSON.stringify(failures)}`);
    });
  }

  test('the unmodified fake passes every scenario (the control for the cases above)', async () => {
    const failures: string[] = [];
    for (const scenario of queueGitScenarios) {
      try {
        await scenario.run(new FakeRepo());
      } catch (e) {
        failures.push(`${scenario.title}: ${(e as Error).message}`);
      }
    }
    assert.deepStrictEqual(failures, []);
  });
});
