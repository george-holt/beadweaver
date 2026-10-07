import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitBeadWorkspaces } from '../../../dispatch/beadWorkspaces';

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
    assert.deepStrictEqual(await ws.ensure('bw-a'), first);
  });

  test('ensure reattaches a branch whose worktree was removed', async () => {
    const { main } = repo();
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    git(main, 'worktree', 'remove', '--force', w.path);
    assert.deepStrictEqual(await ws.ensure('bw-a'), w);
    assert.ok(fs.existsSync(path.join(w.path, 'a.txt')));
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

  test('push rejects when there is no origin', async () => {
    const { main } = repo();
    git(main, 'remote', 'remove', 'origin');
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('bw-a');
    await assert.rejects(ws.push(w.branch, w.path), /origin/);
  });
});
