import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitMergeGit } from '../../../dispatch/mergeGit';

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

  test('fast-forward merged: the branch tip', async () => {
    git('checkout', '-q', '-b', 'bead/bw-ff');
    const tip = commit('own');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'bead/bw-ff');
    commit('later');
    assert.strictEqual(await gitMergeGit(dir).mergeCommit('bead/bw-ff'), tip);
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
