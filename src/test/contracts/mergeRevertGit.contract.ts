import * as assert from 'assert';
import { LocalMainContractWorld } from './world';

/**
 * The MergeGit and RevertGit contracts (bw-ktag): what the merge watcher and the revert verb are entitled to expect of
 * the repository. Run against real git (integration tier) and FakeRepo (unit tier), the same assertions on both, so the
 * unit tests for the watcher and the revert verb can use FakeRepo instead of a scripted stand-in.
 */
export interface PortScenario {
  title: string;
  run(w: LocalMainContractWorld): Promise<void>;
}

export function mergeRevertGitContract(label: string, makeWorld: () => LocalMainContractWorld): void {
  suite(`MergeGit and RevertGit contract: ${label}`, function () {
    this.timeout(60000); // the real adapters shell out to git
    for (const scenario of mergeRevertScenarios) {
      test(scenario.title, async () => {
        // asserts: does not throw -- each scenario's `run` carries its own assertions
        const w = makeWorld();
        try {
          await scenario.run(w);
        } finally {
          w.dispose();
        }
      });
    }
  });
}

/** A bead landed by the queue (a squash). Returns the squash commit. */
async function land(w: LocalMainContractWorld, id: string, file: string, content = file): Promise<string> {
  const { branch } = w.makeBead(id, file, content);
  const r = await w.git.land(branch, `Title (${id})`);
  assert.ok(r.ok, 'the land');
  return r.commit;
}

export const mergeRevertScenarios: PortScenario[] = [
  // --- MergeGit ---
  {
    title: 'MergeGit.branchTips lists every bead branch with its tip, and nothing else',
    run: async (w) => {
      const a = w.makeBead('bw-a', 'a.txt');
      const b = w.makeBead('bw-b', 'b.txt');
      const tips = await w.mergeGit.branchTips!();
      assert.deepStrictEqual([...tips].sort(), [[a.branch, w.branchTip(a.branch)], [b.branch, w.branchTip(b.branch)]].sort());
    },
  },
  {
    title: 'MergeGit.mergeCommit: a missing branch, and a branch that has not reached main, have no merge commit',
    run: async (w) => {
      assert.strictEqual(await w.mergeGit.mergeCommit('bead/bw-none'), undefined);
      const { branch } = w.makeBead('bw-open', 'open.txt');
      assert.strictEqual(await w.mergeGit.mergeCommit(branch), undefined);
      assert.strictEqual(await w.mergeGit.mergeCommit(branch, w.branchTip(branch)), undefined, 'a tip handed in changes nothing');
    },
  },
  {
    title: 'MergeGit.mergeCommit: a branch the queue squashed is not recognised by ancestry (its work is on main under another commit)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-sq', 'sq.txt');
      const r = await w.git.land(branch, 'Title');
      assert.ok(r.ok);
      assert.strictEqual(await w.mergeGit.mergeCommit(branch), undefined);
    },
  },
  {
    title: 'MergeGit.mergeCommit: a branch merged with a merge commit is that merge commit',
    run: async (w) => {
      const { branch } = w.makeBead('bw-mc', 'mc.txt');
      const merge = w.mergeNoFf(branch);
      assert.strictEqual(await w.mergeGit.mergeCommit(branch), merge);
      assert.strictEqual(await w.mergeGit.isOnMain!(merge), true);
    },
  },
  {
    title: 'MergeGit.mergeCommit: a branch fast-forwarded into main is its own tip',
    run: async (w) => {
      const { branch } = w.makeBead('bw-ff', 'ff.txt');
      w.fastForwardMain(branch);
      assert.strictEqual(await w.mergeGit.mergeCommit(branch), w.branchTip(branch));
    },
  },
  {
    title: 'MergeGit.isOnMain: a commit on main is, a commit only on a branch is not',
    run: async (w) => {
      const onMain = w.commitMain('m.txt');
      const { branch } = w.makeBead('bw-x', 'x.txt');
      assert.strictEqual(await w.mergeGit.isOnMain!(onMain), true);
      assert.strictEqual(await w.mergeGit.isOnMain!(w.branchTip(branch)), false);
    },
  },

  // --- RevertGit ---
  {
    title: 'RevertGit.check: a landed change reverts cleanly, and checking leaves nothing behind',
    run: async (w) => {
      const landed = await land(w, 'bw-a', 'a.txt');
      assert.deepStrictEqual(await w.revertGit.check(landed), { ok: true });
      assert.strictEqual(w.localBranchExists('bead/bw-rev'), false);
      assert.strictEqual(w.mainSha(), landed, 'the integration ref did not move');
    },
  },
  {
    title: 'RevertGit.check: a change a later land built on does not revert cleanly, and the reason says conflict',
    run: async (w) => {
      const landed = await land(w, 'bw-a', 'shared.txt', 'one');
      await land(w, 'bw-b', 'shared.txt', 'two');
      const r = await w.revertGit.check(landed);
      assert.strictEqual(r.ok, false);
      assert.match(r.ok ? '' : r.reason, /conflict/i);
    },
  },
  {
    title: 'RevertGit.check: a commit that is not on main is refused',
    run: async (w) => {
      const { branch } = w.makeBead('bw-open', 'open.txt');
      const r = await w.revertGit.check(w.branchTip(branch));
      assert.strictEqual(r.ok, false);
      assert.match(r.ok ? '' : r.reason, /not on/);
    },
  },
  {
    title: 'RevertGit.createBranch: a branch in a new worktree, one revert commit on top of the integration ref',
    run: async (w) => {
      const landed = await land(w, 'bw-a', 'a.txt');
      const dir = w.newWorktreeDir('bw-rev');
      const made = await w.revertGit.createBranch('bead/bw-rev', dir, landed);
      assert.ok(made.ok);
      assert.strictEqual(w.branchTip('bead/bw-rev'), made.ok ? made.commit : '');
      assert.strictEqual(w.parentOf(made.ok ? made.commit : ''), landed, 'it sits on the integration ref');
      assert.match(w.commitMessage(made.ok ? made.commit : ''), /^Revert/);
      assert.strictEqual(w.folderExists(dir), true);
    },
  },
  {
    title: 'RevertGit.createBranch: a revert that does not apply leaves neither branch nor worktree',
    run: async (w) => {
      const landed = await land(w, 'bw-a', 'shared.txt', 'one');
      await land(w, 'bw-b', 'shared.txt', 'two');
      const dir = w.newWorktreeDir('bw-rev');
      const made = await w.revertGit.createBranch('bead/bw-rev', dir, landed);
      assert.strictEqual(made.ok, false);
      assert.strictEqual(w.localBranchExists('bead/bw-rev'), false);
      assert.strictEqual(w.folderExists(dir), false);
    },
  },
];
