import * as assert from 'assert';
import { readLocalMainBehind, updateMain } from '../../dispatch/localMainBehind';
import { LocalMainContractWorld } from './world';

/**
 * The LocalMainGit contract (bw-ktag): what Update main and the status bar are entitled to expect of the repository's
 * local refs. Run against the real adapter (integration tier, real git) and against FakeRepo (unit tier, in memory),
 * so a fake that drifts from git fails here instead of letting the orchestration tests pass against behaviour git does
 * not have. The orchestration itself (`readLocalMainBehind`, `updateMain`) is run over both too: same answers.
 */
export interface LocalMainScenario {
  title: string;
  run(w: LocalMainContractWorld): Promise<void>;
}

export function localMainGitContract(label: string, makeWorld: () => LocalMainContractWorld): void {
  suite(`LocalMainGit contract: ${label}`, function () {
    this.timeout(60000); // the real adapter shells out to git
    for (const scenario of localMainScenarios) {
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

/** A bead landed: the integration ref moves, local `main` does not (bw-mjzh.2). Returns the landed commit. */
async function land(w: LocalMainContractWorld, id: string, file: string, content = file): Promise<string> {
  const { branch } = w.makeBead(id, file, content);
  const r = await w.git.land(branch, `Title (${id})`);
  assert.ok(r.ok, 'the land');
  return r.commit;
}

export const localMainScenarios: LocalMainScenario[] = [
  {
    title: 'a fresh repository: the ref and local main are the same commit, nothing is behind, and there is nothing to report',
    run: async (w) => {
      assert.strictEqual(await w.mainGit.landedTip(), w.mainSha());
      assert.strictEqual(await w.mainGit.mainTip(), w.localMainSha());
      assert.strictEqual(await w.mainGit.commitsBehind(), 0);
      assert.strictEqual(await readLocalMainBehind(w.mainGit), undefined);
      assert.deepStrictEqual(await updateMain(w.mainGit, 'main'), { kind: 'level' });
    },
  },
  {
    title: 'after a land the ref is ahead of local main by that commit, and ancestry reads both ways',
    run: async (w) => {
      const before = w.localMainSha();
      const landed = await land(w, 'bw-a', 'a.txt');
      assert.strictEqual(await w.mainGit.landedTip(), landed);
      assert.strictEqual(await w.mainGit.mainTip(), before, 'a land never moves the human\'s main');
      assert.strictEqual(await w.mainGit.commitsBehind(), 1);
      assert.strictEqual(await w.mainGit.isAncestor(before, landed), true);
      assert.strictEqual(await w.mainGit.isAncestor(landed, before), false);
      assert.strictEqual(await w.mainGit.isAncestor(landed, landed), true, 'a commit is its own ancestor');
    },
  },
  {
    title: 'the checkout is reported with no dirty paths when clean, and every changed or untracked path when not',
    run: async (w) => {
      const clean = await w.mainGit.checkout();
      assert.ok(clean, 'main is checked out in the main checkout');
      assert.deepStrictEqual(clean.dirtyPaths, []);
      w.dirtyMainCheckout('root', 'mine');
      w.makeStray('notes.md');
      const dirty = await w.mainGit.checkout();
      assert.deepStrictEqual(dirty?.dirtyPaths.slice().sort(), ['notes.md', 'root']);
    },
  },
  {
    title: 'when another branch is checked out in the main checkout, main has no checkout',
    run: async (w) => {
      const { branch, dir } = w.makeBead('bw-co', 'co.txt');
      await w.git.removeWorktree(dir);
      w.checkOutInMain(branch);
      assert.strictEqual(await w.mainGit.checkout(), undefined);
      w.checkOutMainBranch();
      assert.ok(await w.mainGit.checkout());
    },
  },
  {
    title: 'fast-forwarding the clean checkout moves local main to the ref',
    run: async (w) => {
      const landed = await land(w, 'bw-a', 'a.txt');
      const checkout = await w.mainGit.checkout();
      assert.ok(checkout);
      assert.deepStrictEqual(await w.mainGit.fastForwardCheckout(checkout.path, landed), { ok: true });
      assert.strictEqual(w.localMainSha(), landed);
      assert.strictEqual(await w.mainGit.commitsBehind(), 0);
    },
  },
  {
    title: 'fast-forwarding a checkout whose changed file the land also changes is refused and moves nothing',
    run: async (w) => {
      const landed = await land(w, 'bw-r', 'root', 'theirs');
      const before = w.localMainSha();
      w.dirtyMainCheckout('root', 'mine');
      const checkout = await w.mainGit.checkout();
      assert.ok(checkout);
      const r = await w.mainGit.fastForwardCheckout(checkout.path, landed);
      assert.strictEqual(r.ok, false);
      assert.strictEqual(w.localMainSha(), before, 'nothing moved');
      assert.strictEqual(w.checkoutFile('root'), 'mine', 'the human\'s change is untouched');
    },
  },
  {
    title: 'moving main by compare-and-swap succeeds from the expected commit and fails, moving nothing, from a stale one',
    run: async (w) => {
      const before = w.localMainSha();
      const landed = await land(w, 'bw-a', 'a.txt');
      const stale = await w.mainGit.moveMain(landed, landed);
      assert.strictEqual(stale.ok, false);
      assert.strictEqual(w.localMainSha(), before);
      assert.deepStrictEqual(await w.mainGit.moveMain(landed, before), { ok: true });
      assert.strictEqual(w.localMainSha(), landed);
    },
  },
  {
    title: 'Update main over this port: checked out and clean fast-forwards through the checkout',
    run: async (w) => {
      const before = w.localMainSha();
      const landed = await land(w, 'bw-a', 'a.txt');
      assert.deepStrictEqual(await readLocalMainBehind(w.mainGit), { behind: 1, checkout: (await w.mainGit.checkout())?.path, dirtyPaths: [] });
      assert.deepStrictEqual(await updateMain(w.mainGit, 'main'), { kind: 'updated', from: before, to: landed, via: 'merge' });
      assert.strictEqual(w.localMainSha(), landed);
      assert.deepStrictEqual(await updateMain(w.mainGit, 'main'), { kind: 'level' });
    },
  },
  {
    title: 'Update main over this port: not checked out moves only the branch',
    run: async (w) => {
      const { branch, dir } = w.makeBead('bw-co', 'co.txt');
      await w.git.removeWorktree(dir);
      w.checkOutInMain(branch);
      const before = w.localMainSha();
      const landed = await land(w, 'bw-a', 'a.txt');
      assert.deepStrictEqual(await updateMain(w.mainGit, 'main'), { kind: 'updated', from: before, to: landed, via: 'update-ref' });
      assert.strictEqual(w.localMainSha(), landed);
    },
  },
  {
    title: 'Update main over this port: a checkout with changes the land would overwrite is refused, the paths named, nothing moved',
    run: async (w) => {
      const before = w.localMainSha();
      await land(w, 'bw-a', 'root', 'theirs');
      w.dirtyMainCheckout('root', 'mine');
      const r = await updateMain(w.mainGit, 'main');
      assert.strictEqual(r.kind, 'refused-dirty');
      assert.deepStrictEqual(r.kind === 'refused-dirty' ? r.paths : [], ['root']);
      assert.strictEqual(w.localMainSha(), before);
    },
  },
  {
    title: 'Update main over this port: changed and untracked files the land does not touch do not stop it, and stay as they were (bw-dpkj AC1)',
    run: async (w) => {
      const landed = await land(w, 'bw-a', 'a.txt');
      w.dirtyMainCheckout('root', 'mine');
      w.makeStray('notes.md');
      assert.deepStrictEqual(await readLocalMainBehind(w.mainGit), { behind: 1, checkout: (await w.mainGit.checkout())?.path, dirtyPaths: [] }, 'nothing blocks');
      assert.deepStrictEqual((await updateMain(w.mainGit, 'main')).kind, 'updated');
      assert.strictEqual(w.localMainSha(), landed);
      assert.strictEqual(w.checkoutFile('root'), 'mine');
      assert.strictEqual(w.strayExists('notes.md'), true);
    },
  },
  {
    title: 'Update main over this port: a changed file the land also changes is refused, named alone, with the other changes left out of it (bw-dpkj AC1)',
    run: async (w) => {
      const before = w.localMainSha();
      await land(w, 'bw-r', 'root', 'theirs');
      w.dirtyMainCheckout('root', 'mine');
      w.makeStray('notes.md');
      const r = await updateMain(w.mainGit, 'main');
      assert.strictEqual(r.kind, 'refused-dirty');
      assert.deepStrictEqual(r.kind === 'refused-dirty' ? r.paths : [], ['root']);
      assert.strictEqual(w.localMainSha(), before);
      assert.strictEqual(w.checkoutFile('root'), 'mine');
    },
  },
  {
    title: 'Update main over this port: an untracked file the land adds with other content is refused and kept (bw-dpkj AC1)',
    run: async (w) => {
      const before = w.localMainSha();
      await land(w, 'bw-a', 'a.txt', 'theirs');
      w.makeStray('a.txt', 'mine');
      const r = await updateMain(w.mainGit, 'main');
      assert.deepStrictEqual(r.kind === 'refused-dirty' ? r.paths : r, ['a.txt']);
      assert.strictEqual(w.localMainSha(), before);
      assert.strictEqual(w.checkoutFile('a.txt'), 'mine');
    },
  },
  {
    title: 'Update main over this port: a changed file byte-identical to the incoming version does not stop it (bw-dpkj AC2)',
    run: async (w) => {
      const landed = await land(w, 'bw-r', 'root', 'theirs');
      w.dirtyMainCheckout('root', 'theirs');
      assert.deepStrictEqual((await readLocalMainBehind(w.mainGit))?.dirtyPaths, []);
      assert.deepStrictEqual((await updateMain(w.mainGit, 'main')).kind, 'updated');
      assert.strictEqual(w.localMainSha(), landed);
      assert.strictEqual(w.checkoutFile('root'), 'theirs');
    },
  },
  {
    title: 'Update main over this port: an untracked file byte-identical to one the land adds does not stop it (bw-dpkj AC2)',
    run: async (w) => {
      const landed = await land(w, 'bw-a', 'a.txt', 'theirs');
      w.makeStray('a.txt', 'theirs');
      assert.deepStrictEqual((await updateMain(w.mainGit, 'main')).kind, 'updated');
      assert.strictEqual(w.localMainSha(), landed);
      assert.strictEqual(w.checkoutFile('a.txt'), 'theirs');
    },
  },
  {
    title: 'Update main over this port: identical copies are no excuse for overwriting a different one landed beside them (bw-dpkj AC1, AC2)',
    run: async (w) => {
      const before = w.localMainSha();
      const { branch } = w.makeBead('bw-two', 'a.txt', 'theirs');
      w.commitBranch(branch, 'b.txt', 'theirs-b');
      assert.ok((await w.git.land(branch, 'Two files')).ok);
      w.makeStray('a.txt', 'theirs');
      w.makeStray('b.txt', 'mine');
      const r = await updateMain(w.mainGit, 'main');
      assert.deepStrictEqual(r.kind === 'refused-dirty' ? r.paths : r, ['b.txt']);
      assert.strictEqual(w.localMainSha(), before);
      assert.strictEqual(w.checkoutFile('b.txt'), 'mine');
    },
  },
  {
    title: 'Update main over this port: a main with commits the ref lacks is diverged and untouched',
    run: async (w) => {
      const landed = await land(w, 'bw-a', 'a.txt');
      const own = w.commitLocalMainOnly('mine.txt');
      assert.deepStrictEqual(await updateMain(w.mainGit, 'main'), { kind: 'diverged', main: own, landed });
      assert.strictEqual(w.localMainSha(), own);
    },
  },
];
