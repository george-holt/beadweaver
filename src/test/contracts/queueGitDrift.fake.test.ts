import * as assert from 'assert';
import { QueueGit } from '../../dispatch/mergeQueue';
import { FakeRepo } from '../fakes/fakeRepo';
import { queueGitScenarios } from './queueGit.contract';

/**
 * bw-qhru.5 criterion (d): the contract is only worth having if a fake that drifts from git fails it. Each case
 * changes ONE behaviour of an otherwise correct fake and names the contract scenario that must catch it.
 */
const drifts: { drift: string; mutate(git: QueueGit): QueueGit; caught: RegExp }[] = [
  { drift: 'isOnMain says yes to everything', mutate: (g) => ({ ...g, isOnMain: async () => true }), caught: /^isOnMain/ },
  { drift: 'worktreeDirty ignores untracked files', mutate: (g) => ({ ...g, worktreeDirty: async () => false }), caught: /^worktreeDirty/ },
  { drift: 'removeBranch leaves the branch behind', mutate: (g) => ({ ...g, removeBranch: async () => undefined }), caught: /^removeBranch/ },
  { drift: 'originBranch never reports origin\'s copy (bw-rkyk)', mutate: (g) => ({ ...g, originBranch: async () => ({ kind: 'absent' as const }) }), caught: /^originBranch: diverged/ },
  {
    drift: 'land reports a conflict without saying so',
    mutate: (g) => ({ ...g, land: async (b, m) => { const r = await g.land(b, m); return r.ok ? r : { ok: false, reason: 'failed' }; } }),
    caught: /conflicts with main/,
  },
];

suite('QueueGit contract catches a drifting fake (bw-qhru.5)', () => {
  for (const { drift, mutate, caught } of drifts) {
    test(`${drift}: the contract fails ${caught}`, async () => {
      const failures: string[] = [];
      for (const scenario of queueGitScenarios) {
        const w = new FakeRepo();
        (w as { git: QueueGit }).git = mutate(w.git);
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
