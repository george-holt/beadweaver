import * as assert from 'assert';
import { vscodeTestCacheDir } from '../../dispatch/verifyWorkspace';
import { BatchContractWorld } from './world';

/**
 * The BatchGit contract (bw-nnwt): what the batch merge queue (mergeBatch.ts) is entitled to expect of its git side.
 * Run against the real adapter (integration tier) and against the in-memory fake (unit tier), as the QueueGit
 * contract is, so MergeBatch's own suite can run against the fake. Cleanup and `isOnMain` are QueueGit's own and are
 * held by that contract.
 */
export interface BatchScenario {
  title: string;
  run(w: BatchContractWorld): Promise<void>;
}

export function batchGitContract(label: string, makeWorld: () => BatchContractWorld): void {
  suite(`BatchGit contract: ${label}`, function () {
    this.timeout(60000); // the real adapter shells out to git and node
    for (const scenario of batchGitScenarios) {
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

async function baseOf(w: BatchContractWorld): Promise<string> {
  const base = await w.batchGit.mainBase();
  assert.ok(base.ok, 'mainBase');
  return base.sha;
}

export const batchGitScenarios: BatchScenario[] = [
  {
    title: 'mainBase is the integration ref: origin\'s move is on it once the catch-up has run, and an unreachable origin does not matter (bw-mjzh.2)',
    run: async (w) => {
      assert.strictEqual(await baseOf(w), w.mainSha());
      const ahead = w.advanceOrigin('ahead.txt');
      assert.strictEqual(await baseOf(w), ahead);
      w.breakOrigin();
      assert.strictEqual(await baseOf(w), ahead);
    },
  },
  {
    title: 'the staging chain squashes each branch into one commit on top of the last; main moves only when landChain lands the tip',
    run: async (w) => {
      const a = w.makeBead('bw-a', 'a.txt', 'alpha');
      const b = w.makeBead('bw-b', 'b.txt', 'beta');
      const base = await baseOf(w);
      const staging = await w.batchGit.stage(base);
      const r1 = await staging.squash(a.branch, 'Title of bw-a (bw-a)\n\nSummary of bw-a');
      const r2 = await staging.squash(b.branch, 'Title of bw-b (bw-b)');
      await staging.dispose();
      assert.ok(r1.ok && r2.ok);
      assert.strictEqual(w.parentOf(r1.commit), base);
      assert.strictEqual(w.parentOf(r2.commit), r1.commit);
      assert.strictEqual(w.parentCount(r2.commit), 1, 'a squash commit has one parent');
      assert.match(w.commitMessage(r1.commit), /Title of bw-a \(bw-a\)[\s\S]*Summary of bw-a/);
      assert.strictEqual(w.mainSha(), base, 'staging alone does not move main');
      assert.strictEqual(w.originMainSha(), base);

      const land = await w.batchGit.landChain(r2.commit);
      assert.deepStrictEqual(land, { ok: true, pushed: true });
      assert.strictEqual(w.originMainSha(), r2.commit, 'pushed');
      assert.strictEqual(w.mainSha(), r2.commit, 'the ref followed');
      assert.strictEqual(w.mainFile('a.txt'), 'alpha');
      assert.strictEqual(w.mainFile('b.txt'), 'beta');
      assert.strictEqual(w.checkoutFile('b.txt'), undefined, 'the main checkout is not touched');
      assert.strictEqual(await w.batchGit.landedTree(), await w.batchGit.treeOf(r2.commit), 'main\'s tip tree is the chain tip\'s tree (bw-unfy.3)');
      assert.notStrictEqual(await w.batchGit.treeOf(r1.commit), await w.batchGit.treeOf(r2.commit), 'trees differ between chain commits');
    },
  },
  {
    title: 'a squash that conflicts with the chain so far is ok:false naming the conflict and leaves the tip, so the next branch still stacks',
    run: async (w) => {
      const a = w.makeBead('bw-a', 'shared.txt', 'from a');
      const b = w.makeBead('bw-b', 'shared.txt', 'from b');
      const c = w.makeBead('bw-c', 'c.txt');
      const staging = await w.batchGit.stage(await baseOf(w));
      const ra = await staging.squash(a.branch, 'a');
      const rb = await staging.squash(b.branch, 'b');
      const rc = await staging.squash(c.branch, 'c');
      await staging.dispose();
      assert.ok(ra.ok && rc.ok);
      assert.strictEqual(rb.ok, false);
      assert.match((rb as { reason: string }).reason, /conflict/);
      assert.strictEqual(w.parentOf(rc.commit), ra.commit);
    },
  },
  {
    title: 'a squash that adds nothing on top of the chain is ok:false and leaves the tip',
    run: async (w) => {
      const a = w.makeBead('bw-a', 'a.txt');
      const staging = await w.batchGit.stage(await baseOf(w));
      const first = await staging.squash(a.branch, 'once');
      const again = await staging.squash(a.branch, 'twice');
      const b = w.makeBead('bw-b', 'b.txt');
      const next = await staging.squash(b.branch, 'b');
      await staging.dispose();
      assert.ok(first.ok && next.ok);
      assert.strictEqual(again.ok, false);
      assert.match((again as { reason: string }).reason, /adds nothing/);
      assert.strictEqual(w.parentOf(next.commit), first.commit);
    },
  },
  {
    title: 'a squash that touches kit/ is followed by a kit reinstall commit, so the landed tip passes install.js --check; a squash that does not adds none (bw-wnaz)',
    run: async (w) => {
      w.installKitTooling();
      const k = w.makeBead('bw-k', 'kit/hooks/new-guard.js', 'guard v2');
      const n = w.makeBead('bw-n', 'n.txt');
      const staging = await w.batchGit.stage(await baseOf(w));
      const rk = await staging.squash(k.branch, 'Title (bw-k)');
      const rn = await staging.squash(n.branch, 'Title (bw-n)');
      await staging.dispose();
      assert.ok(rk.ok && rn.ok, JSON.stringify([rk, rn]));
      assert.ok(rk.kitCommit !== undefined, 'a reinstall commit was made');
      assert.strictEqual(w.parentOf(rk.kitCommit), rk.commit, 'the reinstall sits directly on the squash');
      assert.strictEqual(rn.kitCommit, undefined, 'a squash that does not touch kit/ runs no install');
      assert.strictEqual(w.parentOf(rn.commit), rk.kitCommit, 'the next squash stacks on the reinstall');
      const land = await w.batchGit.landChain(rn.commit);
      assert.deepStrictEqual(land, { ok: true, pushed: true });
      assert.strictEqual(w.mainFile('.claude/kit/hooks/new-guard.js'), 'guard v2');
      const check = w.kitCheck();
      assert.ok(check.ok, check.output);
    },
  },
  {
    title: 'run checks the chain\'s current tip, each command once, in order, reporting each exit code',
    run: async (w) => {
      const good = w.makeBead('bw-a', 'a.txt');
      const bad = w.makeBead('bw-d', 'bad.txt');
      const check = w.failsIfPresent('bad.txt');
      const staging = await w.batchGit.stage(await baseOf(w));
      try {
        assert.ok((await staging.squash(good.branch, 'a')).ok);
        assert.deepStrictEqual(await staging.run([check], {}, 60000), [{ command: check, exitCode: 0 }]);
        assert.ok((await staging.squash(bad.branch, 'd')).ok);
        assert.deepStrictEqual(await staging.run([check, check], {}, 60000), [
          { command: check, exitCode: 1 },
          { command: check, exitCode: 1 },
        ]);
      } finally {
        await staging.dispose();
      }
    },
  },
  {
    title: 'run gives each command the caller\'s env plus the persistent VS Code test cache (bw-ndws, bw-eawb)',
    run: async (w) => {
      const a = w.makeBead('bw-a', 'a.txt');
      const source = w.envProbe('BW_RUN_SOURCE');
      const cache = w.envProbe('BW_VSCODE_TEST_CACHE');
      const staging = await w.batchGit.stage(await baseOf(w));
      try {
        assert.ok((await staging.squash(a.branch, 'a')).ok);
        const runs = await staging.run([source.command, cache.command], { BW_RUN_SOURCE: 'queue' }, 60000);
        assert.deepStrictEqual(runs.map((r) => r.exitCode), [0, 0]);
      } finally {
        await staging.dispose();
      }
      assert.strictEqual(source.seen(), 'queue');
      assert.strictEqual(cache.seen(), process.env.BW_VSCODE_TEST_CACHE ?? vscodeTestCacheDir());
    },
  },
  {
    title: 'landChain when origin rejects the push is ok:false naming the push and moves neither main',
    run: async (w) => {
      const a = w.makeBead('bw-a', 'a.txt');
      const base = await baseOf(w);
      const staging = await w.batchGit.stage(base);
      const r = await staging.squash(a.branch, 'a');
      await staging.dispose();
      assert.ok(r.ok);
      w.rejectPushesToMain();
      const land = await w.batchGit.landChain(r.commit);
      assert.strictEqual(land.ok, false);
      assert.match((land as { reason: string }).reason, /push/);
      assert.strictEqual(w.mainSha(), base);
      assert.strictEqual(w.originMainSha(), base);
      assert.strictEqual(w.checkoutFile('a.txt'), undefined);
    },
  },
  {
    title: 'landChain whose tip touches a file modified in the main checkout lands cleanly, with no warning, and leaves the edit alone (bw-mjzh.2)',
    run: async (w) => {
      const a = w.makeBead('bw-a', 'root', 'from bead');
      const base = await baseOf(w);
      w.dirtyMainCheckout('root', 'local edit');
      const staging = await w.batchGit.stage(base);
      const r = await staging.squash(a.branch, 'a');
      await staging.dispose();
      assert.ok(r.ok);
      const land = await w.batchGit.landChain(r.commit);
      assert.deepStrictEqual(land, { ok: true, pushed: true });
      assert.strictEqual(w.originMainSha(), r.commit);
      assert.strictEqual(w.mainSha(), r.commit);
      assert.strictEqual(w.checkoutFile('root'), 'local edit', 'the uncommitted edit was not clobbered');
    },
  },
  {
    title: 'landChain with origin unreachable lands on the ref with pushPending and leaves origin alone (bw-mjzh.2)',
    run: async (w) => {
      const a = w.makeBead('bw-a', 'a.txt');
      const base = await baseOf(w);
      const staging = await w.batchGit.stage(base);
      const r = await staging.squash(a.branch, 'a');
      await staging.dispose();
      assert.ok(r.ok);
      w.breakOrigin();
      const land = await w.batchGit.landChain(r.commit);
      assert.strictEqual(land.ok, true);
      assert.strictEqual((land as { pushPending?: boolean }).pushPending, true);
      assert.strictEqual(w.mainSha(), r.commit);
      assert.strictEqual(w.originMainSha(), base);
    },
  },
];
