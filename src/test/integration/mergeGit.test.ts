import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitMergeGit, gitQueueGit } from '../../dispatch/mergeGit';
import { GIT_IDENTITY, verifyLogDir } from '../../dispatch/verifyWorkspace';

/** A throwaway real repo on `main` with one root commit; deleted after each test. */
let dir: string;

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}

function commit(file: string): string {
  fs.writeFileSync(path.join(dir, file), file);
  git('add', file);
  git('commit', '-q', '-m', file);
  return git('rev-parse', 'HEAD');
}

/** git writes object files read-only; on Windows rmSync (even with force) fails EPERM on them in the extension host. */
function removeRepo(root: string): void {
  const clearReadOnly = (d: string): void => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        clearReadOnly(full);
      } else {
        fs.chmodSync(full, 0o666);
      }
    }
  };
  clearReadOnly(root);
  fs.rmSync(root, { recursive: true, force: true });
}

suite('gitMergeGit (real git)', () => {
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-mergegit-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    commit('root');
  });
  teardown(() => removeRepo(dir));

  test('missing branch: undefined', async () => {
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-none'), undefined);
  });

  test('fresh empty branch (tip already an ancestor of main): undefined', async () => {
    git('branch', 'bead/bw-fresh');
    commit('moves-main-on'); // main now strictly ahead of the fresh branch
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-fresh'), undefined);
  });

  test('fresh empty branch at main tip: undefined', async () => {
    git('branch', 'bead/bw-fresh');
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-fresh'), undefined);
  });

  test('fresh empty branch rebased forward onto a moved main: still undefined', async () => {
    git('checkout', '-q', '-b', 'bead/bw-rebased');
    git('checkout', '-q', 'main');
    commit('moves-main-on');
    git('checkout', '-q', 'bead/bw-rebased');
    git('rebase', '-q', 'main');
    git('checkout', '-q', 'main');
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-rebased'), undefined);
  });

  test('unmerged branch with its own commit: undefined', async () => {
    git('checkout', '-q', '-b', 'bead/bw-open');
    commit('own');
    git('checkout', '-q', 'main');
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-open'), undefined);
  });

  test('bw-hkwc: branchTips lists every bead branch with its tip (and only those); a snapshot tip gives mergeCommit the same answer', async () => {
    git('checkout', '-q', '-b', 'bead/bw-ff');
    const tip = commit('own');
    git('checkout', '-q', 'main');
    git('branch', 'other/not-a-bead');
    git('merge', '-q', '--ff-only', 'bead/bw-ff');
    commit('later');
    git('branch', 'bead/bw-fresh');
    const tips = await gitMergeGit(dir).branchTips!();
    assert.deepStrictEqual([...tips.keys()].sort(), ['bead/bw-ff', 'bead/bw-fresh']);
    assert.strictEqual(tips.get('bead/bw-ff'), tip);
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-ff', tips.get('bead/bw-ff')), tip);
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-fresh', tips.get('bead/bw-fresh')), undefined);
  });

  test('fast-forward merged: the branch tip', async () => {
    git('checkout', '-q', '-b', 'bead/bw-ff');
    const tip = commit('own');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'bead/bw-ff');
    commit('later');
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-ff'), tip);
  });

  test('bw-wjdd: a first commit landing between the tip read and the reflog read does not flag the pre-commit tip', async () => {
    // bw-eapt: the kit's `worktree add -b` made the branch at main's tip; the watcher read that tip, the
    // session's first commit landed, and the reflog read then saw a `commit` entry -- so the old tip
    // (already on main) came back as the branch's "merge".
    git('branch', 'bead/bw-race');
    const landFirstCommit = (): void => {
      git('checkout', '-q', 'bead/bw-race');
      commit('own');
      git('checkout', '-q', 'main');
    };
    assert.strictEqual(await gitMergeGit(dir, 'main', { afterTipRead: landFirstCommit }).mergeCommit('bead/bw-race'), undefined);
  });

  test('fast-forward merged after a rebase onto a moved main: still the branch tip', async () => {
    git('checkout', '-q', '-b', 'bead/bw-rb');
    commit('own');
    git('checkout', '-q', 'main');
    commit('main-side');
    git('checkout', '-q', 'bead/bw-rb');
    git('rebase', '-q', 'main');
    const tip = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'bead/bw-rb');
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-rb'), tip);
  });

  test('merge-commit merged: the merge commit, even with later merges on main', async () => {
    git('checkout', '-q', '-b', 'bead/bw-mc');
    commit('own');
    git('checkout', '-q', 'main');
    commit('main-side'); // forces a real merge commit
    git('merge', '-q', '--no-ff', '-m', 'merge bw-mc', 'bead/bw-mc');
    const merge = git('rev-parse', 'HEAD');
    git('checkout', '-q', '-b', 'bead/bw-other');
    commit('other');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--no-ff', '-m', 'merge bw-other', 'bead/bw-other');
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-mc'), merge);
  });

  test('a branch name with shell metacharacters is data, not a command', async () => {
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('x; echo pwned > pwned.txt'), undefined);
    assert.strictEqual(fs.existsSync(path.join(dir, 'pwned.txt')), false);
  });
});

suite('gitQueueGit.removeWorktree and a .asar file (bw-ajmk)', () => {
  let root: string;
  setup(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-queuegit-')); });
  teardown(() => removeRepo(root));

  /**
   * A plain directory with no `.git` of its own, holding a file named like Electron's packed VS Code
   * (`node_modules.asar`): what a prior `git worktree remove` left behind when a lock stopped it partway
   * (mergeGit.ts's own comment on `removeWorktree`). On real Electron that file is also what locks up: this
   * proves (1) `removeWorktree` disables Electron's asar-aware `fs` (`process.noAsar`) for the removal, not
   * only in code review, and (2) the leftover, `.asar` file included, is actually gone afterward.
   */
  test('a leftover folder holding a .asar file is removed with asar handling disabled for the removal', async () => {
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    execFileSync('git', ['init', '-q', '-b', 'main', repo], { cwd: repo });
    const leftover = path.join(root, 'leftover');
    fs.mkdirSync(leftover);
    fs.writeFileSync(path.join(leftover, 'node_modules.asar'), 'fake archive bytes');

    const setTo: Array<boolean | undefined> = [];
    let value: boolean | undefined;
    const proc = process as NodeJS.Process & { noAsar?: boolean };
    Object.defineProperty(proc, 'noAsar', {
      configurable: true,
      get: () => value,
      set: (v: boolean | undefined) => { value = v; setTo.push(v); },
    });
    try {
      await gitQueueGit(repo).removeWorktree(leftover);
    } finally {
      delete proc.noAsar;
    }

    assert.ok(!fs.existsSync(leftover), 'the leftover folder, asar file included, was removed');
    assert.ok(setTo.includes(true), 'process.noAsar was set true during the removal');
  });
});

suite('gitQueueGit.removeWorktree keeps gitignored demo output (bw-vybd)', () => {
  let wt: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demokeep-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(dir, '.gitignore'), 'docs/demos/film/take-*/\nbuild/\n');
    git('add', '.gitignore');
    git('commit', '-q', '-m', 'ignore takes');
    wt = path.join(dir, 'wt');
    git('worktree', 'add', '-q', '-b', 'bead/bw-a', wt, 'main');
  });
  teardown(() => removeRepo(dir));

  const write = (root: string, rel: string, body: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  const read = (root: string, rel: string): string | undefined =>
    fs.existsSync(path.join(root, rel)) ? fs.readFileSync(path.join(root, rel), 'utf8') : undefined;

  test('a gitignored recording under docs/demos/ in the worktree is moved to the same path in the main checkout before removal', async () => {
    write(wt, 'docs/demos/film/take-1/film.mp4', 'the film');
    write(wt, 'docs/demos/film/take-1/takes/s1.mp4', 'a take');
    assert.strictEqual(await gitQueueGit(dir).worktreeDirty(wt), false, 'ignored output reads clean, which is why removal proceeds');

    await gitQueueGit(dir).removeWorktree(wt);

    assert.ok(!fs.existsSync(wt), 'the worktree is still removed');
    assert.strictEqual(read(dir, 'docs/demos/film/take-1/film.mp4'), 'the film');
    assert.strictEqual(read(dir, 'docs/demos/film/take-1/takes/s1.mp4'), 'a take');
  });

  test('a name the main checkout already has with different content is kept beside it, never overwriting it', async () => {
    write(dir, 'docs/demos/film/take-1/film.mp4', 'main checkout film');
    write(dir, 'docs/demos/film/take-1/same.srt', 'same');
    write(wt, 'docs/demos/film/take-1/film.mp4', 'worktree film');
    write(wt, 'docs/demos/film/take-1/same.srt', 'same');

    await gitQueueGit(dir).removeWorktree(wt);

    assert.strictEqual(read(dir, 'docs/demos/film/take-1/film.mp4'), 'main checkout film', 'not overwritten');
    assert.strictEqual(read(dir, 'docs/demos/film/take-1/film.from-wt.mp4'), 'worktree film', 'kept beside it, named after the worktree');
    assert.strictEqual(read(dir, 'docs/demos/film/take-1/same.from-wt.srt'), undefined, 'an identical file is not duplicated');
  });

  test("AC2 (bw-dzgy): removing a worktree whose node_modules is a junction into main's leaves main's node_modules intact", async () => {
    const mainModules = path.join(dir, 'node_modules');
    write(dir, 'node_modules/dep/index.js', 'keep');
    write(dir, 'node_modules/.package-lock.json', '{}');
    fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), 'node_modules\n.vscode-test\n');
    fs.symlinkSync(mainModules, path.join(wt, 'node_modules'), 'junction'); // what ensureWorktreeDependencies links (bw-esxq)
    const cache = path.join(dir, '.vscode-test');
    write(dir, '.vscode-test/vscode/Code.exe', 'keep');
    fs.symlinkSync(cache, path.join(wt, '.vscode-test'), 'junction');
    assert.strictEqual(await gitQueueGit(dir).worktreeDirty(wt), false, 'ignored links read clean, which is why removal proceeds');

    await gitQueueGit(dir).removeWorktree(wt);

    assert.ok(!fs.existsSync(wt), 'the worktree is removed');
    assert.strictEqual(read(dir, 'node_modules/dep/index.js'), 'keep', "main's node_modules was emptied through the junction");
    assert.strictEqual(read(dir, 'node_modules/.package-lock.json'), '{}');
    assert.strictEqual(read(dir, '.vscode-test/vscode/Code.exe'), 'keep');
  });

  test('a leftover worktree directory git no longer owns has its links unlinked before the recursive remove (bw-dzgy)', async () => {
    write(dir, 'node_modules/dep/index.js', 'keep');
    fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), 'node_modules\n');
    fs.symlinkSync(path.join(dir, 'node_modules'), path.join(wt, 'node_modules'), 'junction');
    fs.rmSync(path.join(wt, '.git')); // not a worktree git can remove any more: only the recursive remove is left
    await gitQueueGit(dir).removeWorktree(wt);
    assert.ok(!fs.existsSync(wt));
    assert.strictEqual(read(dir, 'node_modules/dep/index.js'), 'keep');
  });

  test('gitignored files outside docs/demos/ are not carried over', async () => {
    write(wt, 'build/out.js', 'built');
    await gitQueueGit(dir).removeWorktree(wt);
    assert.strictEqual(read(dir, 'build/out.js'), undefined);
  });
});

suite('gitQueueGit.removeVerifyLogs (bw-fgum)', () => {
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verifylogs-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    commit('root');
  });
  teardown(() => removeRepo(dir));

  test('removes a bead\'s verify-log directory and leaves other beads\' logs alone; a bead with none is fine', async () => {
    const keep = await verifyLogDir(dir, 'bw-keep');
    const gone = await verifyLogDir(dir, 'bw-gone');
    fs.mkdirSync(keep, { recursive: true });
    fs.writeFileSync(path.join(keep, 'a.log'), 'kept');
    fs.mkdirSync(gone, { recursive: true });
    fs.writeFileSync(path.join(gone, 'b.log'), 'removed');

    await gitQueueGit(dir).removeVerifyLogs('bw-gone');

    assert.ok(!fs.existsSync(gone), 'bw-gone logs removed');
    assert.ok(fs.existsSync(keep), 'bw-keep logs untouched');
    await gitQueueGit(dir).removeVerifyLogs('bw-never-logged'); // fine when there is nothing to remove
  });
});

suite('gitQueueGit.land: push succeeds but local main cannot follow (bw-upxw)', () => {
  let origin: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landgit-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    commit('root');
    origin = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landgit-origin-'));
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    git('remote', 'add', 'origin', origin);
    git('push', '-q', '-u', 'origin', 'main');
  });
  teardown(() => {
    removeRepo(dir);
    removeRepo(origin);
  });

  test('a dirty tracked file the squash touches refuses the local fast-forward: still ok:true, with a warning, origin already moved', async () => {
    git('checkout', '-q', '-b', 'bead/bw-a');
    fs.writeFileSync(path.join(dir, 'root'), 'from bead');
    git('add', 'root');
    git('commit', '-q', '-m', 'change root');
    git('checkout', '-q', 'main');
    fs.writeFileSync(path.join(dir, 'root'), 'local edit'); // uncommitted, in the file the squash also touches

    const before = git('rev-parse', 'main');
    const result = await gitQueueGit(dir).land('bead/bw-a', 'squash it');

    assert.ok(result.ok, 'push already reached origin, so this is a land, not a failure');
    assert.strictEqual((result as { warning?: string }).warning, undefined, 'a dirty main checkout is no warning: a land never touches it (bw-mjzh.2)');
    assert.strictEqual(git('rev-parse', 'refs/remotes/origin/main'), (result as { commit: string }).commit, 'pushed to origin');
    assert.strictEqual(git('rev-parse', 'refs/beadweaver/main'), (result as { commit: string }).commit, 'the ref is at the land');
    assert.strictEqual(git('rev-parse', 'main'), before, 'local main ref did not move');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'root'), 'utf8'), 'local edit', 'the uncommitted edit was not clobbered');
  });

  test('bw-vwgq.6 AC1: the temp land folder cannot be deleted after a successful push (EBUSY): still ok:true with the pushed commit, a warning naming the folder', async () => {
    git('checkout', '-q', '-b', 'bead/bw-a');
    commit('a.txt');
    git('checkout', '-q', 'main');

    const locked: string[] = [];
    const removeTempDir = async (d: string): Promise<void> => {
      locked.push(d);
      throw Object.assign(new Error(`EBUSY: resource busy or locked, rmdir '${d}'`), { code: 'EBUSY' });
    };
    const result = await gitQueueGit(dir, 'main', removeTempDir).land('bead/bw-a', 'squash it');

    assert.strictEqual(locked.length, 1, 'the removal was attempted, and failed');
    assert.ok(result.ok, `the push already reached origin, so this is a land: ${JSON.stringify(result)}`);
    assert.strictEqual(git('rev-parse', 'refs/remotes/origin/main'), (result as { commit: string }).commit, 'the commit returned is the one pushed');
    assert.ok(String((result as { warning?: string }).warning).includes(locked[0]), 'the warning names the folder left behind');
  });

  test('bw-kfph AC1: a branch cut from a local main holding an unpushed commit is not landed: ok:false, origin untouched', async () => {
    const unpushed = commit('setup.txt'); // local main ahead of origin, never pushed
    git('checkout', '-q', '-b', 'bead/bw-a');
    commit('a.txt');
    git('checkout', '-q', 'main');
    const originBefore = git('ls-remote', 'origin', 'refs/heads/main');

    const result = await gitQueueGit(dir).land('bead/bw-a', 'squash it');

    assert.strictEqual(result.ok, false, 'the squash would have carried setup.txt to origin');
    assert.ok((result as { reason: string }).reason.includes(unpushed.slice(0, 9)), `names the commit: ${JSON.stringify(result)}`);
    assert.strictEqual(git('ls-remote', 'origin', 'refs/heads/main'), originBefore, 'nothing was pushed');
  });

  // bw-upxw AC2 (a rejected push still fails the land, main untouched everywhere) is unchanged behaviour,
  // already covered for the real adapter by the "land when origin rejects the push" QueueGit contract
  // scenario run against real git in src/test/contracts/queueGit.real.test.ts.
});

suite('gitQueueGit.mergeRefInto / mergeInProgress / abortMerge (bw-hvjk, real git)', () => {
  let origin: string;
  let wt: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rebasegit-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    commit('root');
    origin = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rebasegit-origin-'));
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    git('remote', 'add', 'origin', origin);
    git('push', '-q', '-u', 'origin', 'main');
    wt = path.join(dir, 'wt');
    git('worktree', 'add', '-q', '-b', 'bead/bw-a', wt, 'main');
  });
  teardown(() => {
    removeRepo(dir);
    removeRepo(origin);
  });

  test('append-only: behind main, no overlap: the ref is merged in as a new commit, no commit rewritten, worktree left clean (bw-mjzh.6)', async () => {
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
    execFileSync('git', ['add', 'a.txt'], { cwd: wt });
    execFileSync('git', ['commit', '-q', '-m', 'add a.txt'], { cwd: wt });
    fs.writeFileSync(path.join(dir, 'unrelated.txt'), 'unrelated');
    git('add', 'unrelated.txt');
    git('commit', '-q', '-m', 'add unrelated.txt'); // main moves on, local only
    git('push', '-q', 'origin', 'main'); // ... and reaches origin

    const before = execFileSync('git', ['rev-parse', 'bead/bw-a'], { cwd: wt, encoding: 'utf8' }).trim();
    const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);

    assert.deepStrictEqual(result, { ok: true });
    const after = execFileSync('git', ['rev-parse', 'bead/bw-a'], { cwd: wt, encoding: 'utf8' }).trim();
    assert.notStrictEqual(after, before, 'the branch tip moved');
    assert.doesNotThrow(() => execFileSync('git', ['merge-base', '--is-ancestor', before, after], { cwd: wt }), 'the old tip is still in its history: it only grew');
    assert.strictEqual(execFileSync('git', ['rev-list', '--parents', '-n', '1', after], { cwd: wt, encoding: 'utf8' }).trim().split(' ').length, 3, 'the new tip is a two-parent merge commit');
    assert.doesNotMatch(execFileSync('git', ['reflog', 'show', '--format=%gs', 'refs/heads/bead/bw-a'], { cwd: wt, encoding: 'utf8' }), /rebase|reset/, 'no rewrite in the reflog');
    const mergeBase = execFileSync('git', ['merge-base', 'bead/bw-a', 'origin/main'], { cwd: wt, encoding: 'utf8' }).trim();
    assert.strictEqual(mergeBase, execFileSync('git', ['rev-parse', 'origin/main'], { cwd: wt, encoding: 'utf8' }).trim(), 'holds origin main');
    assert.strictEqual(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8'), 'a');
    assert.strictEqual(fs.readFileSync(path.join(wt, 'unrelated.txt'), 'utf8'), 'unrelated');
    assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), false);
  });

  test('a real content conflict is left paused (not aborted), named; abortMerge then restores the branch and leaves the worktree clean', async () => {
    fs.writeFileSync(path.join(wt, 'root'), 'branch edit');
    execFileSync('git', ['commit', '-q', '-am', 'branch edit'], { cwd: wt });
    fs.writeFileSync(path.join(dir, 'root'), 'main edit');
    git('commit', '-q', '-am', 'main edit');
    git('push', '-q', 'origin', 'main');
    const before = execFileSync('git', ['rev-parse', 'bead/bw-a'], { cwd: wt, encoding: 'utf8' }).trim();

    const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);
    assert.strictEqual(result.ok, false);
    assert.deepStrictEqual((result as { conflicts: string[] }).conflicts, ['root']);
    assert.match((result as { reason: string }).reason, /conflicts in: root/);
    assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), true, 'left paused, not aborted');

    await gitQueueGit(dir).abortMerge(wt);
    assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), false);
    assert.strictEqual(execFileSync('git', ['rev-parse', 'bead/bw-a'], { cwd: wt, encoding: 'utf8' }).trim(), before, 'branch restored to its pre-merge tip');
    assert.strictEqual(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }).trim(), '', 'worktree clean');
  });

  test('bw-vwgq.3: a resolved and continued merge reads as no longer in progress', async () => {
    fs.writeFileSync(path.join(wt, 'root'), 'branch edit');
    execFileSync('git', ['commit', '-q', '-am', 'branch edit'], { cwd: wt });
    fs.writeFileSync(path.join(dir, 'root'), 'main edit');
    git('commit', '-q', '-am', 'main edit');
    git('push', '-q', 'origin', 'main');

    const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);
    assert.strictEqual(result.ok, false, 'paused on the conflict');
    assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), true);

    fs.writeFileSync(path.join(wt, 'root'), 'resolved');
    execFileSync('git', ['add', 'root'], { cwd: wt });
    execFileSync('git', [...GIT_IDENTITY, 'merge', '--continue'], { cwd: wt, env: { ...process.env, GIT_EDITOR: 'true' } });

    assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), false, 'the merge finished: it is no longer in progress');
  });

  describe_specPages();

  function describe_specPages(): void {
    const PAGE = 'docs/design/page.md';
    const NOT_BUILT = ['## Not built', '- item one', '- item two', '- item three', '- item four', ''];
    const seed = (): void => {
      fs.mkdirSync(path.join(dir, 'docs/design'), { recursive: true });
      fs.writeFileSync(path.join(dir, PAGE), ['# Page', '', '## Intro', 'text', '', ...NOT_BUILT].join('\n'));
      git('add', PAGE);
      git('commit', '-q', '-m', 'page');
      git('push', '-q', 'origin', 'main');
      execFileSync('git', ['merge', '-q', '--ff-only', 'main'], { cwd: wt });
    };
    const editMain = (text: string): void => {
      fs.writeFileSync(path.join(dir, PAGE), text);
      git('commit', '-q', '-am', 'main edit');
      git('push', '-q', 'origin', 'main');
    };
    const editBranch = (text: string): void => {
      fs.writeFileSync(path.join(wt, PAGE), text);
      execFileSync('git', ['commit', '-q', '-am', 'branch edit'], { cwd: wt });
    };
    const base = (): string => fs.readFileSync(path.join(dir, PAGE), 'utf8');

    test('bw-zkmw AC1: two beads that each add a section to the same page merge with no conflict and no pause', async () => {
      seed();
      editMain(base().replace('## Not built', '## Runs\nruns text\n\n## Not built'));
      editBranch(fs.readFileSync(path.join(wt, PAGE), 'utf8').replace('## Not built', '## Failed tests\nfailed text\n\n## Not built'));

      const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);

      assert.deepStrictEqual(result, { ok: true });
      assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), false);
      const merged = fs.readFileSync(path.join(wt, PAGE), 'utf8');
      assert.match(merged, /## Runs\nruns text/);
      assert.match(merged, /## Failed tests\nfailed text/);
      assert.doesNotMatch(merged, /<<<<<<<|>>>>>>>/);
      assert.strictEqual(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }).trim(), '');
    });

    test('bw-zkmw AC2: two beads removing different items from the Not built list merge with no conflict', async () => {
      seed();
      editMain(base().replace('- item two\n', ''));
      editBranch(fs.readFileSync(path.join(wt, PAGE), 'utf8').replace('- item three\n', ''));

      const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);

      assert.deepStrictEqual(result, { ok: true });
      const merged = fs.readFileSync(path.join(wt, PAGE), 'utf8');
      assert.match(merged, /- item one\n- item four/);
      assert.doesNotMatch(merged, /item two|item three/);
    });

    test('bw-zkmw AC3: a real conflicting edit to a spec page still goes to the agent, paused with the page named', async () => {
      seed();
      editMain(base().replace('- item two', '- item two (done by main)'));
      editBranch(fs.readFileSync(path.join(wt, PAGE), 'utf8').replace('- item two', '- item two (done by branch)'));

      const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);

      assert.strictEqual(result.ok, false);
      assert.deepStrictEqual((result as { conflicts: string[] }).conflicts, [PAGE]);
      assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), true, 'left paused for the agent');
      const left = fs.readFileSync(path.join(wt, PAGE), 'utf8');
      assert.match(left, /<<<<<<< /, 'the merge\'s own conflict markers are back');
      assert.doesNotMatch(left, /\|\|\|\|\|\|\|/, 'not the diff3 style used while resolving');
    });
  }

  test('a dirty worktree refuses rather than merging over uncommitted changes', async () => {
    fs.writeFileSync(path.join(wt, 'scratch.txt'), 'uncommitted');
    const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);
    assert.strictEqual(result.ok, false);
    assert.deepStrictEqual((result as { conflicts: string[] }).conflicts, []);
    assert.match((result as { reason: string }).reason, /not clean/);
  });

  test('bw-mjzh.2: the merge is of the integration ref and needs no origin: with origin unreachable it still runs', async () => {
    await gitQueueGit(dir).isOnMain(git('rev-parse', 'HEAD')); // bootstraps the ref while origin is reachable
    git('remote', 'set-url', 'origin', path.join(origin, 'missing'));

    const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);

    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), false);
  });

  test('bw-mjzh.2: a first-ever bootstrap that cannot fetch origin is ok:false naming the fetch, nothing merged', async () => {
    git('remote', 'set-url', 'origin', path.join(origin, 'missing'));
    const before = execFileSync('git', ['rev-parse', 'bead/bw-a'], { cwd: wt, encoding: 'utf8' }).trim();

    const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);

    assert.strictEqual(result.ok, false);
    assert.match((result as { reason: string }).reason, /^fetch of origin main failed: /);
    assert.deepStrictEqual((result as { conflicts: string[] }).conflicts, []);
    assert.strictEqual(execFileSync('git', ['rev-parse', 'bead/bw-a'], { cwd: wt, encoding: 'utf8' }).trim(), before, 'branch untouched');
    assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), false);
  });

  test('bw-fnhj: a merge that fails without a content conflict is aborted and reported: reason names git merge, worktree not mid-merge', async () => {
    // A merge with no unmerged path that still stops: a pre-merge-commit hook refusing it leaves MERGE_HEAD behind unless it is aborted.
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a\n');
    execFileSync('git', ['add', 'a.txt'], { cwd: wt });
    execFileSync('git', ['commit', '-q', '-m', 'add a.txt'], { cwd: wt });
    fs.writeFileSync(path.join(dir, 'unrelated.txt'), 'unrelated');
    git('add', 'unrelated.txt');
    git('commit', '-q', '-m', 'add unrelated.txt');
    git('push', '-q', 'origin', 'main'); // main moves on, so the merge has real work
    const hook = path.join(dir, '.git', 'hooks', 'pre-merge-commit');
    fs.writeFileSync(hook, '#!/bin/sh\necho "hook says no" >&2\nexit 1\n', { mode: 0o755 });
    const before = execFileSync('git', ['rev-parse', 'bead/bw-a'], { cwd: wt, encoding: 'utf8' }).trim();

    const result = await gitQueueGit(dir).mergeRefInto('bead/bw-a', wt);

    assert.strictEqual(result.ok, false);
    assert.match((result as { reason: string }).reason, /^git merge refs\/beadweaver\/main failed in .*hook says no/s);
    assert.deepStrictEqual((result as { conflicts: string[] }).conflicts, []);
    assert.strictEqual(await gitQueueGit(dir).mergeInProgress(wt), false, 'no MERGE_HEAD left');
    assert.strictEqual(execFileSync('git', ['rev-parse', 'bead/bw-a'], { cwd: wt, encoding: 'utf8' }).trim(), before, 'branch tip unchanged');
    assert.strictEqual(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }).trim(), '', 'worktree clean');
  });

  test('bw-fnhj: isOnMain throws, naming the fetch, when origin cannot be fetched (never reads a stale local main)', async () => {
    git('remote', 'set-url', 'origin', path.join(origin, 'missing'));
    await assert.rejects(() => gitQueueGit(dir).isOnMain(git('rev-parse', 'main')), /^Error: fetch of origin main failed: /);
  });
});

suite('gitQueueGit.removeWorktree: demo output cannot be listed (bw-fnhj)', () => {
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demolist-'));
    git('init', '-q', '-b', 'main');
  });
  teardown(() => removeRepo(dir));

  test('a worktree whose git link is broken is refused, not removed: the throw names the listing step and the folder survives', async () => {
    const wt = path.join(dir, 'wt');
    fs.mkdirSync(wt);
    fs.writeFileSync(path.join(wt, '.git'), 'gitdir: ' + path.join(dir, 'nowhere') + '\n');
    fs.mkdirSync(path.join(wt, 'docs', 'demos'), { recursive: true });
    fs.writeFileSync(path.join(wt, 'docs', 'demos', 'film.mp4'), 'the film');

    await assert.rejects(() => gitQueueGit(dir).removeWorktree(wt), /listing ignored demo output in .* failed .*; not removing it/);

    assert.strictEqual(fs.readFileSync(path.join(wt, 'docs', 'demos', 'film.mp4'), 'utf8'), 'the film', 'the demo output is still there');
  });
});

suite('gitQueueGit.land: kit reinstall (bw-fnhj, real git)', () => {
  let origin: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landkit-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    // An installer that "installs" fine but whose --check always reports drift.
    fs.mkdirSync(path.join(dir, 'scripts', 'kit'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'scripts', 'kit', 'install.js'), "if (process.argv.includes('--check')) { console.error('kit drifted'); process.exit(1); }\n");
    git('add', '-A');
    git('commit', '-q', '-m', 'root with installer');
    origin = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landkit-origin-'));
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    git('remote', 'add', 'origin', origin);
    git('push', '-q', '-u', 'origin', 'main');
  });
  teardown(() => {
    removeRepo(dir);
    removeRepo(origin);
  });

  test('a squash that changed kit/ whose --check still reports drift after the reinstall fails the land (kitInstall) and pushes nothing', async () => {
    git('checkout', '-q', '-b', 'bead/bw-a');
    fs.mkdirSync(path.join(dir, 'kit'));
    fs.writeFileSync(path.join(dir, 'kit', 'README.md'), 'kit v2');
    git('add', '-A');
    git('commit', '-q', '-m', 'change kit');
    git('checkout', '-q', 'main');
    const before = git('rev-parse', 'origin/main');

    const result = await gitQueueGit(dir).land('bead/bw-a', 'squash it');

    assert.strictEqual(result.ok, false);
    assert.strictEqual((result as { kitInstall?: boolean }).kitInstall, true);
    assert.match((result as { reason: string }).reason, /--check still reports drift after the reinstall: kit drifted/);
    assert.strictEqual(execFileSync('git', ['rev-parse', 'main'], { cwd: origin, encoding: 'utf8' }).trim(), before, 'origin main did not move');
    assert.strictEqual(git('rev-parse', 'main'), before, 'local main did not move');
  });
});
