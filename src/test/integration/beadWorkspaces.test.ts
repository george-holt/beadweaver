import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';
import { GitRunner, landedRefName } from '../../dispatch/landedRef';
import { runGit } from '../../dispatch/mergeGit';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ws-'));
  const main = path.join(root, 'main');
  const remote = path.join(root, 'remote.git');
  fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'config', 'user.email', 't@example.com');
  git(main, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(main, 'a.txt'), 'a');
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'init');
  git(root, 'init', '-q', '--bare', remote);
  git(main, 'remote', 'add', 'origin', remote);
  return { root, main, remote };
}

suite('gitBeadWorkspaces (bw-rdcs.2)', () => {
  test('ensure creates bead/<id> and .beads/worktrees/<id> from main, and is idempotent', async () => {
    const { main } = repo();
    const ws = gitBeadWorkspaces(main);
    const first = await ws.ensure('bw-a');
    assert.strictEqual(first.branch, 'bead/bw-a');
    assert.strictEqual(first.path, path.join(main, '.beads', 'worktrees', 'bw-a').split(path.sep).join('/'));
    assert.ok(fs.existsSync(path.join(first.path, 'a.txt')));
    assert.strictEqual(git(first.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'bead/bw-a');
    const again = await ws.ensure('bw-a');
    assert.deepStrictEqual({ branch: again.branch, path: again.path }, { branch: first.branch, path: first.path });
    assert.deepStrictEqual(first.created, { branch: true, worktree: true });
    assert.deepStrictEqual(again.created, { branch: false, worktree: false }, 'a reused workspace reports nothing created');
  });

  test('bead branch checked out in the main checkout: ensure throws the plain error, not git\'s, and works once the checkout moved (bw-axzc.3)', async () => {
    const { main } = repo();
    git(main, 'checkout', '-q', '-b', 'bead/bw-a');
    const ws = gitBeadWorkspaces(main);
    await assert.rejects(ws.ensure('bw-a'), (e: Error) => {
      assert.match(e.message, /^bead\/bw-a is checked out in .+; switch it to another branch, or use Open bead worktree$/);
      assert.doesNotMatch(e.message, /already/);
      return true;
    });
    git(main, 'checkout', '-q', 'main');
    assert.strictEqual((await ws.ensure('bw-a')).branch, 'bead/bw-a');
  });

  test('ensure reattaches a branch whose worktree was removed', async () => {
    const { main } = repo();
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    git(main, 'worktree', 'remove', '--force', w.path);
    const back = await ws.ensure('bw-a');
    assert.deepStrictEqual({ branch: back.branch, path: back.path }, { branch: w.branch, path: w.path });
    assert.deepStrictEqual(back.created, { branch: false, worktree: true }, 'the branch was already there; only the worktree is new');
    assert.ok(fs.existsSync(path.join(w.path, 'a.txt')));
  });

  test('discard removes the worktree and branch a launch created (bw-rdcs.14)', async () => {
    const { main } = repo();
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    await ws.discard(w);
    assert.ok(!fs.existsSync(w.path), 'worktree directory gone');
    assert.strictEqual(git(main, 'branch', '--list', 'bead/bw-a'), '');
    assert.strictEqual(git(main, 'worktree', 'list', '--porcelain').includes('bw-a'), false);
  });

  test('discard leaves alone a branch or worktree the launch did not create (bw-rdcs.14)', async () => {
    const { main } = repo();
    const ws = gitBeadWorkspaces(main);
    const first = await ws.ensure('bw-a');
    const reused = await ws.ensure('bw-a');
    await ws.discard(reused);
    assert.ok(fs.existsSync(first.path), 'a reused worktree survives');
    assert.strictEqual(git(main, 'branch', '--list', 'bead/bw-a').includes('bead/bw-a'), true);
    git(main, 'worktree', 'remove', '--force', first.path);
    const reattached = await ws.ensure('bw-a');
    await ws.discard(reattached);
    assert.ok(!fs.existsSync(reattached.path), 'the worktree it created is removed');
    assert.strictEqual(git(main, 'branch', '--list', 'bead/bw-a').includes('bead/bw-a'), true, 'a branch that already existed is kept');
  });

  const exclude = (main: string) => {
    const file = path.join(main, '.git', 'info', 'exclude');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  };
  const excludeLines = (main: string) => exclude(main).split(/\r?\n/).filter((l) => l.trim() === '.beads/worktrees/');

  test('ensure in a repo that does not ignore .beads/worktrees/ leaves git status clean of the worktree (bw-rggx)', async () => {
    const { main } = repo();
    await gitBeadWorkspaces(main).ensure('bw-a');
    assert.strictEqual(git(main, 'status', '--porcelain', '--untracked-files=all'), '');
    assert.strictEqual(excludeLines(main).length, 1, 'the rule went into the common git dir\'s info/exclude');
  });

  test('a repo whose tracked .gitignore already ignores .beads/worktrees/ gets no info/exclude line (bw-rggx)', async () => {
    const { main } = repo();
    fs.writeFileSync(path.join(main, '.gitignore'), '.beads/worktrees/\n');
    git(main, 'add', '.gitignore');
    git(main, 'commit', '-qm', 'ignore worktrees');
    const before = exclude(main);
    await gitBeadWorkspaces(main).ensure('bw-a');
    assert.strictEqual(exclude(main), before);
    assert.strictEqual(git(main, 'status', '--porcelain', '--untracked-files=all'), '');
  });

  test('a second creation appends nothing to info/exclude (bw-rggx)', async () => {
    const { main } = repo();
    const ws = gitBeadWorkspaces(main);
    await ws.ensure('bw-a');
    const after = exclude(main);
    await ws.ensure('bw-b');
    assert.strictEqual(exclude(main), after);
    assert.strictEqual(excludeLines(main).length, 1);
  });

  test('push sends the branch to origin and leaves main alone', async () => {
    const { main, remote } = repo();
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    fs.writeFileSync(path.join(w.path, 'b.txt'), 'b');
    git(w.path, 'add', '.');
    git(w.path, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'work');
    await ws.push(w.branch, w.path);
    assert.strictEqual(git(remote, 'rev-parse', 'refs/heads/bead/bw-a'), git(w.path, 'rev-parse', 'HEAD'));
    assert.throws(() => git(remote, 'rev-parse', '--verify', '-q', 'refs/heads/main'));
  });

  const commitIn = (dir: string, file: string) => {
    fs.writeFileSync(path.join(dir, file), file);
    git(dir, 'add', '.');
    git(dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', `add ${file}`);
    return git(dir, 'rev-parse', 'HEAD');
  };
  /** What a local rebase does to an already-pushed branch: the tip is replaced by a commit that does not descend from it. */
  const rewrite = (dir: string, file: string) => {
    git(dir, 'reset', '-q', '--hard', 'HEAD~1');
    return commitIn(dir, file);
  };

  test('push returns the tip it pushed (bw-rkyk)', async () => {
    const { main } = repo();
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    const tip = commitIn(w.path, 'b.txt');
    assert.strictEqual(await ws.push(w.branch, w.path), tip);
  });

  test('append-only: after the ref is merged into a pushed branch the next push is a plain fast-forward, and the reflog shows no rewrite (bw-mjzh.6 AC1)', async () => {
    const { main, remote } = repo();
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    const first = commitIn(w.path, 'b.txt');
    await ws.push(w.branch, w.path);
    // main moves; the branch takes it by a merge commit, never a rebase
    git(main, 'checkout', '-q', '--detach');
    commitIn(main, 'moved.txt');
    git(w.path, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'merge', '--no-ff', '-qm', 'take main', git(main, 'rev-parse', 'HEAD'));
    const second = String(await ws.push(w.branch, w.path));
    assert.strictEqual(git(remote, 'rev-parse', 'refs/heads/bead/bw-a'), second, 'origin follows by fast-forward');
    assert.doesNotThrow(() => git(remote, 'merge-base', '--is-ancestor', first, second), 'origin\'s earlier tip is an ancestor of the new one');
    const reflog = git(w.path, 'reflog', 'show', '--format=%gs', `refs/heads/${w.branch}`);
    assert.doesNotMatch(reflog, /rebase|reset|forced/, 'no entry of the branch reflog rewrites it');
  });

  test('append-only: a branch rewritten locally is refused by origin and origin\'s copy is never overwritten (bw-mjzh.6 AC1)', async () => {
    const { main, remote } = repo();
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    const first = commitIn(w.path, 'b.txt');
    await ws.push(w.branch, w.path);
    rewrite(w.path, 'c.txt');
    await assert.rejects(ws.push(w.branch, w.path), /not an ancestor of the local branch/);
    assert.strictEqual(git(remote, 'rev-parse', 'refs/heads/bead/bw-a'), first, 'origin keeps what it had');
  });

  test('push is a no-op when there is no origin (bw-hfhc): nothing to push to, so no warning', async () => {
    const { main } = repo();
    git(main, 'remote', 'remove', 'origin');
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    assert.strictEqual(git(main, 'remote'), '', 'the repo has no remote to push to');
    // resolves; a rejection here would surface as a misleading push-failed warning
    await assert.doesNotReject(ws.push(w.branch, w.path));
  });

  /** A runner that fails the test on any network git: the start point is a local read (bw-mjzh.4, R2). */
  const noNetwork: GitRunner = async (cwd, args) => {
    if (args[0] === 'fetch' || args[0] === 'ls-remote') {
      throw new Error(`network git ran: git ${args.join(' ')}`);
    }
    return runGit(cwd, args);
  };

  /** Pushes main, then puts the integration ref `n` commits ahead of local main (as the queue leaves it when its ff of local main is refused). */
  function refAhead(n: number) {
    const r = repo();
    git(r.main, 'push', '-q', 'origin', 'main');
    git(r.main, 'checkout', '-q', '--detach');
    for (let i = 0; i < n; i++) {
      fs.writeFileSync(path.join(r.main, `new${i}.txt`), String(i));
      git(r.main, 'add', '.');
      git(r.main, 'commit', '-qm', `landed ${i}`);
    }
    const tip = git(r.main, 'rev-parse', 'HEAD');
    git(r.main, 'update-ref', landedRefName('main'), tip);
    git(r.main, 'checkout', '-q', 'main');
    return { ...r, tip };
  }

  test('start point: a new branch is cut from the ref when local main lags it, and no fetch runs (bw-mjzh.4 AC1)', async () => {
    const { main, tip } = refAhead(3);
    const w = await gitBeadWorkspaces(main, undefined, undefined, noNetwork).ensure('bw-a');
    assert.strictEqual(git(w.path, 'rev-parse', 'HEAD'), tip);
    assert.strictEqual(git(main, 'merge-base', 'bead/bw-a', landedRefName('main')), tip, "the branch's merge-base with the ref is the ref's tip");
    assert.ok(fs.existsSync(path.join(w.path, 'new2.txt')), 'the commits local main was missing are in the worktree');
  });

  test('start point: a new branch is cut from local main when it descends from a stale ref (bw-fegj AC1)', async () => {
    const { main } = repo();
    const stale = git(main, 'rev-parse', 'HEAD');
    git(main, 'push', '-q', 'origin', 'main');
    git(main, 'update-ref', landedRefName('main'), stale);
    fs.writeFileSync(path.join(main, 'newer.txt'), 'x');
    git(main, 'add', '.');
    git(main, 'commit', '-qm', 'merged outside the queue');
    const w = await gitBeadWorkspaces(main, undefined, undefined, noNetwork).ensure('bw-a');
    assert.strictEqual(git(w.path, 'rev-parse', 'HEAD'), git(main, 'rev-parse', 'main'));
    assert.ok(fs.existsSync(path.join(w.path, 'newer.txt')), 'the commit past the stale ref is in the worktree');
  });

  test('start point: ref absent cuts from local main with a note, no fetch (bw-mjzh.4 AC1)', async () => {
    const { main } = repo();
    const w = await gitBeadWorkspaces(main, undefined, undefined, noNetwork).ensure('bw-a');
    assert.strictEqual(git(w.path, 'rev-parse', 'HEAD'), git(main, 'rev-parse', 'main'));
    assert.match(w.startNote ?? '', /refs\/beadweaver\/main does not exist/);
  });

  test('start point: with no origin and no ref a new branch is cut from local main, no note (bw-vftd AC3)', async () => {
    const { main } = repo();
    git(main, 'remote', 'remove', 'origin');
    const w = await gitBeadWorkspaces(main, undefined, undefined, noNetwork).ensure('bw-a');
    assert.strictEqual(git(w.path, 'rev-parse', 'HEAD'), git(main, 'rev-parse', 'main'));
    assert.strictEqual(w.startNote, undefined);
  });

  test('start point: reattaching an existing branch ignores the ref (bw-vftd)', async () => {
    const { main } = refAhead(2);
    git(main, 'branch', 'bead/bw-a');
    const before = git(main, 'rev-parse', 'bead/bw-a');
    const w = await gitBeadWorkspaces(main, undefined, undefined, noNetwork).ensure('bw-a');
    assert.strictEqual(git(w.path, 'rev-parse', 'HEAD'), before);
    assert.strictEqual(w.startNote, undefined);
  });
});
