import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';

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

  test('push is a no-op when there is no origin (bw-hfhc): nothing to push to, so no warning', async () => {
    const { main } = repo();
    git(main, 'remote', 'remove', 'origin');
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    await ws.push(w.branch, w.path); // resolves; a rejection here would surface as a misleading push-failed warning
  });
});
