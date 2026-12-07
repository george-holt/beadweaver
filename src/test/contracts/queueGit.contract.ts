import * as assert from 'assert';
import { ContractWorld } from './world';

/**
 * The QueueGit contract (bw-qhru.5): what the merge queue is entitled to expect of its git side. Run against the
 * real adapter (integration tier) and against the in-memory fake (unit tier), so a fake that drifts from git fails
 * here instead of letting queue tests pass against behaviour git does not have.
 */
export interface ContractScenario {
  title: string;
  run(w: ContractWorld): Promise<void>;
}

export function queueGitContract(label: string, makeWorld: () => ContractWorld): void {
  suite(`QueueGit contract: ${label}`, function () {
    this.timeout(60000); // the real adapter shells out to git
    for (const scenario of queueGitScenarios) {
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

/** The scenarios as data, so a test can also run them against a deliberately broken fake (queueGitDrift.fake.test.ts). */
export const queueGitScenarios: ContractScenario[] = [
  {
    title: 'land squashes the branch into one commit on main with the message, pushes it and records it on the integration ref',
    run: async (w) => {
      const before = w.mainCommitCount();
      const { branch } = w.makeBead('bw-a', 'a.txt', 'alpha');
      const r = await w.git.land(branch, 'Title (bw-a)\n\nSummary');
      assert.ok(r.ok);
      assert.strictEqual(r.commit, w.mainSha());
      assert.strictEqual(w.originMainSha(), r.commit, 'pushed');
      assert.strictEqual(w.mainCommitCount(), before + 1);
      assert.strictEqual(w.parentCount(r.commit), 1, 'a squash commit has one parent');
      assert.match(w.commitMessage(r.commit), /Title \(bw-a\)[\s\S]*Summary/);
      assert.strictEqual(w.mainFile('a.txt'), 'alpha');
      assert.strictEqual(w.checkoutFile('a.txt'), undefined, 'a land never touches the main checkout (bw-mjzh.2)');
      assert.strictEqual(await w.git.isOnMain(r.commit), true);
    },
  },
  {
    title: 'land puts the work on top of the current main',
    run: async (w) => {
      const first = w.makeBead('bw-1', 'one.txt');
      const second = w.makeBead('bw-2', 'two.txt');
      const r1 = await w.git.land(first.branch, 'one');
      const r2 = await w.git.land(second.branch, 'two');
      assert.ok(r1.ok && r2.ok);
      assert.strictEqual(w.parentOf(r2.commit), r1.commit);
      assert.ok(w.mainFile('one.txt') !== undefined && w.mainFile('two.txt') !== undefined);
    },
  },
  {
    title: 'land of a branch that conflicts with main is ok:false naming the conflict and moves nothing',
    run: async (w) => {
      const { branch } = w.makeBead('bw-c', 'root', 'branch edit');
      w.commitMain('root', 'main edit');
      const before = w.mainSha();
      const r = await w.git.land(branch, 'x');
      assert.strictEqual(r.ok, false);
      assert.match((r as { reason: string }).reason, /conflict/);
      assert.strictEqual(w.mainSha(), before);
      assert.strictEqual(w.originMainSha(), before);
      assert.strictEqual(w.mainFile('root'), 'main edit');
    },
  },
  {
    title: 'land of a branch that adds nothing to main is ok:false and moves nothing',
    run: async (w) => {
      const { branch } = w.makeBead('bw-n', 'n.txt');
      const first = await w.git.land(branch, 'once');
      assert.ok(first.ok);
      const before = w.mainSha();
      const again = await w.git.land(branch, 'twice');
      assert.strictEqual(again.ok, false);
      assert.match((again as { reason: string }).reason, /adds nothing/);
      assert.strictEqual(w.mainSha(), before);
    },
  },
  {
    title: 'land when origin rejects the push is ok:false naming the push and leaves local and remote main alone',
    run: async (w) => {
      const { branch } = w.makeBead('bw-p', 'p.txt');
      w.rejectPushesToMain();
      const before = w.mainSha();
      const r = await w.git.land(branch, 'x');
      assert.strictEqual(r.ok, false);
      assert.match((r as { reason: string }).reason, /push/);
      assert.strictEqual(w.mainSha(), before);
      assert.strictEqual(w.originMainSha(), before);
      assert.strictEqual(w.mainFile('p.txt'), undefined);
      assert.strictEqual(w.checkoutFile('p.txt'), undefined);
    },
  },
  {
    title: 'land is based on the integration ref: once origin\'s move is on the ref (the catch-up), the land stacks on it and pushes',
    run: async (w) => {
      const { branch } = w.makeBead('bw-s', 's.txt');
      const ahead = w.advanceOrigin('ahead.txt', 'ahead'); // origin moves on, and the catch-up moves the ref with it
      const r = await w.git.land(branch, 'x');
      assert.ok(r.ok);
      assert.strictEqual(w.parentOf(r.commit), ahead, 'squashed onto the ref');
      assert.strictEqual(w.originMainSha(), r.commit, 'pushed');
      assert.strictEqual(w.mainSha(), r.commit, 'the ref is at the land');
      assert.strictEqual(w.mainFile('ahead.txt'), 'ahead');
      assert.strictEqual(w.mainFile('s.txt'), 's.txt');
    },
  },
  {
    title: 'origin unreachable: the land stands on the ref with pushPending, origin is untouched (bw-mjzh.2)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-f', 'f.txt');
      w.breakOrigin();
      const originBefore = w.originMainSha();
      const r = await w.git.land(branch, 'x');
      assert.ok(r.ok, JSON.stringify(r));
      assert.strictEqual(r.pushPending, true);
      assert.strictEqual(w.mainSha(), r.commit, 'the ref has the land');
      assert.strictEqual(w.originMainSha(), originBefore, 'origin does not');
      assert.strictEqual(await w.git.isOnMain(r.commit), true, 'a land pending its push is on main: the ref answers, not origin');
    },
  },
  {
    title: 'isOnMain: true for a commit on main, false for a branch commit not landed and for an unknown commit',
    run: async (w) => {
      const { branch } = w.makeBead('bw-o', 'o.txt');
      assert.strictEqual(await w.git.isOnMain(w.mainSha()), true);
      assert.strictEqual(await w.git.isOnMain(w.branchTip(branch)), false);
      assert.strictEqual(await w.git.isOnMain('deadbeefdeadbeefdeadbeefdeadbeefdeadbeef'), false);
    },
  },
  {
    title: 'worktreeDirty: false when clean, true with an untracked file, false when the folder is gone',
    run: async (w) => {
      const { dir } = w.makeBead('bw-d', 'd.txt');
      assert.strictEqual(await w.git.worktreeDirty(dir), false);
      w.makeUntracked(dir, 'scratch.txt');
      assert.strictEqual(await w.git.worktreeDirty(dir), true);
      await w.git.removeWorktree(dir);
      assert.strictEqual(await w.git.worktreeDirty(dir), false);
    },
  },
  {
    title: 'a worktree reads clean again once its untracked file is removed (bw-qcrz)',
    run: async (w) => {
      const { dir } = w.makeBead('bw-u', 'u.txt');
      w.makeUntracked(dir, 'scratch.txt');
      assert.strictEqual(await w.git.worktreeDirty(dir), true);
      w.removeUntracked(dir, 'scratch.txt');
      assert.strictEqual(await w.git.worktreeDirty(dir), false);
    },
  },
  {
    title: 'a bead branch with no commit of its own and not pushed: absent on origin, already on main as its own tip, whatever main does next; pushing it makes origin contain it (bw-qcrz)',
    run: async (w) => {
      const { branch, dir } = w.makeUnpushedBead('bw-e');
      const tip = w.branchTip(branch);
      assert.deepStrictEqual(await w.git.originBranch(branch), { kind: 'absent' });
      assert.strictEqual(await w.git.branchMergedTip(branch), tip, 'a branch that adds nothing is already on main');
      w.commitMain('later.txt');
      assert.strictEqual(await w.git.branchMergedTip(branch), tip, 'still, once main has moved on');
      const squash = await w.git.land(branch, 'nothing');
      assert.strictEqual(squash.ok, false, 'there is nothing to squash');
      assert.match((squash as { reason: string }).reason, /adds nothing/);
      w.pushBranch(branch);
      assert.deepStrictEqual(await w.git.originBranch(branch), { kind: 'contained', originTip: tip });
      assert.strictEqual(await w.git.worktreeExists(dir), true);
    },
  },
  {
    title: 'a bead branch pushed once and committed on again is still contained in origin\'s older copy; pushing again moves origin to the new tip (bw-qcrz)',
    run: async (w) => {
      const { branch } = w.makeUnpushedBead('bw-p');
      w.commitBranch(branch, 'p1.txt');
      w.pushBranch(branch);
      const pushed = w.branchTip(branch);
      w.commitBranch(branch, 'p2.txt');
      assert.deepStrictEqual(await w.git.originBranch(branch), { kind: 'contained', originTip: pushed });
      w.pushBranch(branch);
      assert.strictEqual(w.originBranchTip(branch), w.branchTip(branch));
    },
  },
  {
    title: 'an allow-listed tool-config edit alone is not worktree dirt, but it does not mask real dirt alongside it (bw-ftbk)',
    run: async (w) => {
      const { dir } = w.makeBead('bw-k', 'k.txt');
      w.makeAllowedDirty(dir, '.codex/config.toml');
      assert.strictEqual(await w.git.worktreeDirty(dir), false);
      w.makeUntracked(dir, 'scratch.txt');
      assert.strictEqual(await w.git.worktreeDirty(dir), true);
    },
  },
  {
    title: 'removeWorktree discards a worktree left dirty by nothing but an allow-listed tool-config edit (bw-ftbk)',
    run: async (w) => {
      const { dir } = w.makeBead('bw-y', 'y.txt');
      w.makeAllowedDirty(dir, '.codex/config.toml');
      await w.git.removeWorktree(dir);
      assert.strictEqual(w.folderExists(dir), false);
    },
  },
  {
    title: 'removeWorktree removes the folder, even a dirty one, and is fine when it is already gone',
    run: async (w) => {
      const { dir } = w.makeBead('bw-w', 'w.txt');
      w.makeUntracked(dir, 'scratch.txt');
      await w.git.removeWorktree(dir);
      assert.strictEqual(w.folderExists(dir), false);
      await w.git.removeWorktree(dir);
      const other = w.makeBead('bw-x', 'x.txt');
      w.dropWorktree(other.dir);
      await w.git.removeWorktree(other.dir);
      assert.strictEqual(w.folderExists(other.dir), false);
    },
  },
  {
    title: 'an orphaned folder (git forgot the worktree) reads clean and is removed, the main checkout untouched (bw-ezvg)',
    run: async (w) => {
      const { dir } = w.makeBead('bw-h', 'h.txt');
      w.orphan(dir);
      w.makeStray('stray.txt');
      assert.strictEqual(w.folderExists(dir), true);
      assert.strictEqual(await w.git.worktreeDirty(dir), false);
      await w.git.removeWorktree(dir);
      assert.strictEqual(w.folderExists(dir), false);
      assert.strictEqual(w.strayExists('stray.txt'), true);
    },
  },
  {
    title: 'findCommitsByMessage finds the squash by its message\'s first line, [] when nothing matches (bw-buqh)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-m', 'm.txt');
      const r = await w.git.land(branch, 'Title of bw-m (bw-m)\n\nSummary of bw-m');
      assert.ok(r.ok);
      assert.deepStrictEqual(await w.git.findCommitsByMessage('Title of bw-m (bw-m)'), [r.commit]);
      assert.deepStrictEqual(await w.git.findCommitsByMessage('No such commit (bw-m)'), []);
    },
  },
  {
    title: 'findCommitsByMessage lists every commit whose message repeats, newest first (bw-buqh)',
    run: async (w) => {
      const a = w.makeBead('bw-1', 'one.txt');
      const b = w.makeBead('bw-2', 'two.txt');
      const r1 = await w.git.land(a.branch, 'Same title (bw-x)');
      const r2 = await w.git.land(b.branch, 'Same title (bw-x)');
      assert.ok(r1.ok && r2.ok);
      assert.deepStrictEqual(await w.git.findCommitsByMessage('Same title (bw-x)'), [r2.commit, r1.commit]);
    },
  },
  {
    title: 'findCommitsByMessage searches origin\'s main: a commit pushed there by someone else is found (bw-qnwx)',
    run: async (w) => {
      const theirs = w.advanceOrigin('elsewhere.txt');
      assert.deepStrictEqual(await w.git.findCommitsByMessage('add elsewhere.txt'), [theirs]);
    },
  },
  {
    title: 'removeBranch deletes the branch locally and on origin, and absent branches are fine',
    run: async (w) => {
      const { branch, dir } = w.makeBead('bw-b', 'b.txt');
      assert.ok(w.localBranchExists(branch) && w.remoteBranchExists(branch));
      await w.git.removeWorktree(dir);
      await w.git.removeBranch(branch);
      assert.strictEqual(w.localBranchExists(branch), false);
      assert.strictEqual(w.remoteBranchExists(branch), false);
      await w.git.removeBranch(branch);
      await w.git.removeBranch('bead/never-existed');
    },
  },
  {
    title: 'bead branch checked out in the main checkout: removeBranch names that and the two ways out, deletes nothing, and succeeds once the checkout has moved (bw-axzc.3)',
    run: async (w) => {
      const { branch, dir } = w.makeBead('bw-co', 'co.txt');
      await w.git.removeWorktree(dir);
      w.checkOutInMain(branch);
      await assert.rejects(w.git.removeBranch(branch), /bead\/bw-co is checked out in .+; switch it to another branch, or use Open bead worktree$/);
      assert.ok(w.localBranchExists(branch) && w.remoteBranchExists(branch), 'neither copy is deleted while the checkout holds it');
      w.checkOutMainBranch();
      await w.git.removeBranch(branch);
      assert.strictEqual(w.localBranchExists(branch), false);
      assert.strictEqual(w.remoteBranchExists(branch), false);
    },
  },
  {
    title: 'originBranch: contained while origin is at the local tip or behind it (bw-rkyk AC3)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-r', 'r.txt');
      const pushed = w.branchTip(branch);
      assert.deepStrictEqual(await w.git.originBranch(branch), { kind: 'contained', originTip: pushed });
      w.commitBranch(branch, 'r2.txt');
      assert.deepStrictEqual(await w.git.originBranch(branch), { kind: 'contained', originTip: pushed });
    },
  },
  {
    title: 'originBranch: after a local rebase, origin\'s old tip is contained -- the local branch once held it (bw-rkyk AC3)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-r', 'r.txt');
      const pushed = w.branchTip(branch);
      w.rewriteBranch(branch, 'rebased.txt');
      assert.deepStrictEqual(await w.git.originBranch(branch), { kind: 'contained', originTip: pushed });
    },
  },
  {
    title: 'originBranch: diverged, naming both tips, when someone else pushed to origin\'s branch (bw-rkyk AC3)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-r', 'r.txt');
      const theirs = w.pushToOriginBranch(branch, 'theirs.txt');
      assert.deepStrictEqual(await w.git.originBranch(branch), { kind: 'diverged', originTip: theirs, localTip: w.branchTip(branch) });
    },
  },
  {
    title: 'originBranch: absent when origin has no such branch (bw-rkyk AC3)',
    run: async (w) => {
      const { branch, dir } = w.makeBead('bw-r', 'r.txt');
      await w.git.removeWorktree(dir);
      await w.git.removeBranch(branch);
      assert.deepStrictEqual(await w.git.originBranch(branch), { kind: 'absent' });
      assert.deepStrictEqual(await w.git.originBranch('bead/never-existed'), { kind: 'absent' });
    },
  },
  {
    title: 'cleanup after a local rebase: removeBranch deletes origin\'s pre-rebase copy (bw-rkyk AC3)',
    run: async (w) => {
      const { branch, dir } = w.makeBead('bw-r', 'r.txt');
      w.rewriteBranch(branch, 'rebased.txt');
      await w.git.removeWorktree(dir);
      await w.git.removeBranch(branch);
      assert.strictEqual(w.localBranchExists(branch), false);
      assert.strictEqual(w.remoteBranchExists(branch), false);
    },
  },
  {
    title: 'cleanup when origin holds a commit the local branch never had: removeBranch deletes nothing, and says why (bw-rkyk AC3)',
    run: async (w) => {
      const { branch, dir } = w.makeBead('bw-r', 'r.txt');
      const theirs = w.pushToOriginBranch(branch, 'theirs.txt');
      await w.git.removeWorktree(dir);
      await assert.rejects(w.git.removeBranch(branch), /never held/);
      assert.strictEqual(w.localBranchExists(branch), true, 'the local branch is kept');
      assert.strictEqual(w.originBranchTip(branch), theirs, 'their commit is still on origin');
    },
  },
  {
    title: 'land of a branch that touches kit/ reinstalls the kit in a commit on top of the squash, so main\'s tip passes install.js --check (bw-jbnb.4)',
    run: async (w) => {
      w.installKitTooling();
      const { branch } = w.makeBead('bw-k', 'kit/hooks/new-guard.js', 'guard v2');
      const r = await w.git.land(branch, 'Title (bw-k)');
      assert.ok(r.ok, JSON.stringify(r));
      assert.ok(r.kitCommit !== undefined, 'a reinstall commit was made');
      assert.strictEqual(w.parentOf(r.kitCommit), r.commit, 'the reinstall sits directly on the squash');
      assert.strictEqual(w.originMainSha(), r.kitCommit, 'both pushed');
      assert.strictEqual(w.mainSha(), r.kitCommit, 'the ref followed');
      assert.strictEqual(w.mainFile('.claude/kit/hooks/new-guard.js'), 'guard v2');
      const check = w.kitCheck();
      assert.ok(check.ok, check.output);
    },
  },
  {
    title: 'land of a branch that does not touch kit/ runs no install: one squash commit, no kitCommit (bw-jbnb.4)',
    run: async (w) => {
      w.installKitTooling();
      const before = w.mainCommitCount();
      const { branch } = w.makeBead('bw-n', 'n.txt');
      const r = await w.git.land(branch, 'x');
      assert.ok(r.ok, JSON.stringify(r));
      assert.strictEqual(r.kitCommit, undefined);
      assert.strictEqual(w.mainSha(), r.commit);
      assert.strictEqual(w.mainCommitCount(), before + 1);
    },
  },
  {
    title: 'land whose kit reinstall fails is ok:false, kitInstall, carrying the install\'s error, and moves nothing (bw-jbnb.4)',
    run: async (w) => {
      w.installKitTooling();
      w.breakKitInstall('install exploded: settings.json is not JSON');
      const { branch } = w.makeBead('bw-f', 'kit/hooks/new-guard.js', 'guard v2');
      const before = w.mainSha();
      const r = await w.git.land(branch, 'x');
      assert.strictEqual(r.ok, false);
      assert.strictEqual((r as { kitInstall?: true }).kitInstall, true);
      assert.match((r as { reason: string }).reason, /install exploded: settings\.json is not JSON/);
      assert.strictEqual(w.mainSha(), before);
      assert.strictEqual(w.originMainSha(), before);
    },
  },
  {
    title: 'mainSha reads origin\'s current main tip (bw-eptd.9)',
    run: async (w) => {
      assert.strictEqual(await w.git.mainSha(), w.originMainSha());
      const advanced = w.advanceOrigin('baseline.txt');
      assert.strictEqual(await w.git.mainSha(), advanced);
    },
  },
  // The cleanup pre-filter (bw-ftbk), held to real git since bw-qnwx: mergeQueue.ts's reconciler removes a closed
  // bead's worktree and branch on what these say.
  {
    title: 'worktreeExists: true for a bead\'s worktree, false once removed, for an orphaned folder and for a folder never made (bw-qnwx)',
    run: async (w) => {
      const { dir } = w.makeBead('bw-e', 'e.txt');
      assert.strictEqual(await w.git.worktreeExists(dir), true);
      await w.git.removeWorktree(dir);
      assert.strictEqual(await w.git.worktreeExists(dir), false);
      const orphaned = w.makeBead('bw-g', 'g.txt');
      w.orphan(orphaned.dir);
      assert.strictEqual(w.folderExists(orphaned.dir), true);
      assert.strictEqual(await w.git.worktreeExists(orphaned.dir), false, 'git forgot it: only files are left');
      assert.strictEqual(await w.git.worktreeExists(`${dir}-never-made`), false);
    },
  },
  {
    title: 'branchExists: true for a local bead branch, false once removed, for one never made and for a prefix of one (bw-qnwx)',
    run: async (w) => {
      const { branch, dir } = w.makeBead('bw-e', 'e.txt');
      assert.strictEqual(await w.git.branchExists(branch), true);
      assert.strictEqual(await w.git.branchExists('bead'), false);
      assert.strictEqual(await w.git.branchExists('bead/bw-'), false);
      assert.strictEqual(await w.git.branchExists('bead/never-existed'), false);
      await w.git.removeWorktree(dir);
      await w.git.removeBranch(branch);
      assert.strictEqual(await w.git.branchExists(branch), false);
    },
  },
  {
    title: 'localBeadBranches: exactly the existing bead branches, one read, agreeing with branchExists (bw-zfmf)',
    run: async (w) => {
      const a = w.makeBead('bw-sa', 'sa.txt');
      const b = w.makeBead('bw-sb', 'sb.txt');
      const all = await (w.git.localBeadBranches as () => Promise<ReadonlySet<string>>)();
      assert.strictEqual(all.has(a.branch), true);
      assert.strictEqual(all.has(b.branch), true);
      assert.strictEqual(all.has('bead/never-existed'), false);
      assert.strictEqual(all.has('main'), false);
      await w.git.removeWorktree(b.dir);
      await w.git.removeBranch(b.branch);
      const after = await (w.git.localBeadBranches as () => Promise<ReadonlySet<string>>)();
      assert.strictEqual(after.has(b.branch), false);
      assert.strictEqual(after.has(a.branch), await w.git.branchExists(a.branch));
    },
  },
  {
    title: 'branchMergedTip: undefined for a branch that does not exist, never made or removed (bw-qnwx)',
    run: async (w) => {
      assert.strictEqual(await w.git.branchMergedTip('bead/never-existed'), undefined);
      const { branch, dir } = w.makeBead('bw-t', 't.txt');
      w.fastForwardMain(branch);
      assert.strictEqual(await w.git.branchMergedTip(branch), w.branchTip(branch));
      await w.git.removeWorktree(dir);
      await w.git.removeBranch(branch);
      assert.strictEqual(await w.git.branchMergedTip(branch), undefined, 'its old tip is on main, but there is no branch');
    },
  },
  {
    title: 'branchMergedTip: the tip once main is fast-forwarded to it, and still after main moves on past it (bw-qnwx)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-t', 't.txt');
      const tip = w.branchTip(branch);
      w.fastForwardMain(branch);
      assert.strictEqual(await w.git.branchMergedTip(branch), tip);
      w.commitMain('after.txt');
      assert.strictEqual(await w.git.branchMergedTip(branch), tip, 'an ancestor of main, no longer its tip');
    },
  },
  {
    title: 'branchMergedTip: undefined for a squash-merged branch, whose own tip is never on main (bw-qnwx)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-q', 'q.txt');
      const r = await w.git.land(branch, 'Title (bw-q)');
      assert.ok(r.ok);
      assert.strictEqual(w.mainFile('q.txt'), 'q.txt', 'the work is on main');
      assert.strictEqual(await w.git.branchMergedTip(branch), undefined);
    },
  },
  {
    title: 'branchMergedTip: undefined for an unmerged branch (bw-qnwx)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-u', 'u.txt');
      assert.strictEqual(await w.git.branchMergedTip(branch), undefined);
      w.commitMain('main-moved.txt');
      assert.strictEqual(await w.git.branchMergedTip(branch), undefined);
    },
  },
  {
    title: 'branchMergedTip and isOnMain read origin\'s main: a tip origin reached counts once the catch-up has moved the ref (bw-qnwx)',
    run: async (w) => {
      const { branch } = w.makeBead('bw-r', 'r.txt');
      const tip = w.branchTip(branch);
      w.fastForwardOrigin(branch);
      assert.strictEqual(await w.git.branchMergedTip(branch), tip);
      assert.strictEqual(await w.git.isOnMain(tip), true);
    },
  },
  {
    title: 'branchStats: undefined for an unknown branch; the branch\'s own commits counted, dated by the oldest (bw-qnwx)',
    run: async (w) => {
      assert.strictEqual(await w.git.branchStats('bead/never-existed'), undefined);
      const { branch } = w.makeBead('bw-s', 's1.txt');
      const one = await w.git.branchStats(branch);
      assert.ok(one !== undefined);
      assert.strictEqual(one.commitCount, 1);
      assert.strictEqual(new Date(one.firstCommitAt).toISOString(), one.firstCommitAt, 'ISO UTC');
      w.commitBranch(branch, 's2.txt');
      const two = await w.git.branchStats(branch);
      assert.deepStrictEqual(two, { firstCommitAt: one.firstCommitAt, commitCount: 2 }, 'still dated by the first commit');
      w.commitMain('main-moved.txt');
      assert.deepStrictEqual(await w.git.branchStats(branch), two, 'main moving on adds nothing to the branch');
    },
  },
  {
    title: 'branchStats: a squash-merged branch\'s commits still count; undefined once main is fast-forwarded over them (bw-qnwx)',
    run: async (w) => {
      const squashed = w.makeBead('bw-q', 'q1.txt');
      w.commitBranch(squashed.branch, 'q2.txt');
      assert.ok((await w.git.land(squashed.branch, 'Title (bw-q)')).ok);
      assert.strictEqual((await w.git.branchStats(squashed.branch))?.commitCount, 2, 'a squash leaves the branch\'s own commits off main');
      const ff = w.makeBead('bw-f', 'f.txt');
      w.fastForwardMain(ff.branch);
      assert.strictEqual(await w.git.branchStats(ff.branch), undefined, 'nothing ahead of main');
    },
  },
];
