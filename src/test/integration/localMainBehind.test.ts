import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runGit } from '../../dispatch/mergeGit';
import { landedRefName } from '../../dispatch/landedRef';
import { gitLocalMainGit, readLocalMainBehind, updateMain } from '../../dispatch/localMainBehind';

// bw-mjzh.8: the human's main against the integration ref, from real git (the words and the status bar are unit tests).

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', windowsHide: true }).trim();

/** git writes object files read-only; on Windows rmSync (even with force) fails EPERM on them in the extension host. */
function removeTree(root: string): void {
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

/** A repo on main with `script.md` tracked and the integration ref at its tip. */
function makeRepo(): { root: string; repo: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-mainbehind-'));
  const repo = path.join(root, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { windowsHide: true });
  fs.writeFileSync(path.join(repo, 'script.md'), 'one\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'update-ref', landedRefName('main'), 'HEAD');
  return { root, repo };
}

/** What the queue's land does: a commit on the integration ref that main does not have. */
function land(repo: string, file: string, body: string): void {
  const wt = path.join(path.dirname(repo), `land-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  git(repo, 'worktree', 'add', '-q', '--detach', wt, landedRefName('main'));
  fs.writeFileSync(path.join(wt, file), body);
  git(wt, 'add', '.');
  git(wt, 'commit', '-q', '-m', `touch ${file}`);
  git(repo, 'update-ref', landedRefName('main'), git(wt, 'rev-parse', 'HEAD'));
  git(repo, 'worktree', 'remove', '--force', wt);
}

suite('main behind: real git (bw-mjzh.8)', () => {
  test('behind the ref with a dirty checkout: counts, names the dirty paths; Update main refuses and moves nothing', async () => {
    const r = makeRepo();
    try {
      land(r.repo, 'script.md', 'two\n');
      fs.writeFileSync(path.join(r.repo, 'script.md'), 'local edit\n');
      const behind = await readLocalMainBehind(gitLocalMainGit(runGit, r.repo, 'main'));
      assert.strictEqual(behind?.behind, 1);
      assert.deepStrictEqual(behind?.dirtyPaths, ['script.md']);
      const before = git(r.repo, 'rev-parse', 'main');
      const refused = await updateMain(gitLocalMainGit(runGit, r.repo, 'main'), 'main');
      assert.deepStrictEqual(refused.kind === 'refused-dirty' && refused.paths, ['script.md']);
      assert.strictEqual(git(r.repo, 'rev-parse', 'main'), before);
    } finally {
      removeTree(r.root);
    }
  });

  test('a clean checkout fast-forwards, and the indicator clears', async () => {
    const r = makeRepo();
    try {
      land(r.repo, 'other.md', 'x\n');
      assert.strictEqual((await readLocalMainBehind(gitLocalMainGit(runGit, r.repo, 'main')))?.behind, 1);
      assert.strictEqual((await updateMain(gitLocalMainGit(runGit, r.repo, 'main'), 'main')).kind, 'updated');
      assert.strictEqual(git(r.repo, 'rev-parse', 'main'), git(r.repo, 'rev-parse', landedRefName('main')));
      assert.ok(fs.existsSync(path.join(r.repo, 'other.md')), 'the working tree moved too');
      assert.strictEqual(await readLocalMainBehind(gitLocalMainGit(runGit, r.repo, 'main')), undefined);
    } finally {
      removeTree(r.root);
    }
  });

  test('main not checked out anywhere: the branch moves by update-ref even with a dirty tree elsewhere', async () => {
    const r = makeRepo();
    try {
      land(r.repo, 'other.md', 'x\n');
      git(r.repo, 'checkout', '-q', '--detach');
      fs.writeFileSync(path.join(r.repo, 'script.md'), 'local edit\n');
      const u = await updateMain(gitLocalMainGit(runGit, r.repo, 'main'), 'main');
      assert.strictEqual(u.kind === 'updated' && u.via, 'update-ref');
      assert.strictEqual(git(r.repo, 'rev-parse', 'main'), git(r.repo, 'rev-parse', landedRefName('main')));
    } finally {
      removeTree(r.root);
    }
  });

  test('not a git repo: undefined, never throws', async () => {
    assert.strictEqual(await readLocalMainBehind(gitLocalMainGit(runGit, os.tmpdir(), 'main')), undefined);
  });
});
