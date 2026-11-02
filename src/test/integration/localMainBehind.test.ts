import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readLocalMainBehind } from '../../dispatch/localMainBehind';

// bw-dkue: reading local-main-behind-origin from real git (the words and the status bar are unit tests).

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

/** A bare origin and a main checkout cloned from it, with `script.md` tracked, plus a second clone to land commits from. */
function makeRepos(): { root: string; repo: string; other: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-dkue-'));
  const origin = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  const other = path.join(root, 'other');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { windowsHide: true });
  execFileSync('git', ['clone', '-q', origin, repo], { windowsHide: true });
  git(repo, 'checkout', '-q', '-B', 'main');
  fs.writeFileSync(path.join(repo, 'script.md'), 'one\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'push', '-q', 'origin', 'main');
  execFileSync('git', ['clone', '-q', origin, other], { windowsHide: true });
  return { root, repo, other };
}

/** Land a commit on origin from the second clone (what the merge queue's push does), then update repo's origin/main. */
function landOnOrigin(r: { repo: string; other: string }, file: string, body: string): void {
  fs.writeFileSync(path.join(r.other, file), body);
  git(r.other, 'add', '.');
  git(r.other, 'commit', '-q', '-m', `touch ${file}`);
  git(r.other, 'push', '-q', 'origin', 'main');
  git(r.repo, 'fetch', '-q', 'origin');
}

suite('localMainBehind: reading the state (bw-dkue)', () => {
  test('behind origin with a dirty file the new commits touch: names that file', () => {
    const r = makeRepos();
    try {
      landOnOrigin(r, 'script.md', 'two\n');
      fs.writeFileSync(path.join(r.repo, 'script.md'), 'local edit\n');
      assert.deepStrictEqual(readLocalMainBehind(r.repo), { behind: 1, blockingFiles: ['script.md'] });
    } finally {
      removeTree(r.root);
    }
  });

  test('a dirty file the new commits do not touch does not block, and is not named', () => {
    const r = makeRepos();
    try {
      landOnOrigin(r, 'other.md', 'x\n');
      fs.writeFileSync(path.join(r.repo, 'script.md'), 'local edit\n');
      assert.deepStrictEqual(readLocalMainBehind(r.repo), { behind: 1, blockingFiles: [] });
    } finally {
      removeTree(r.root);
    }
  });

  test('local main == origin/main: undefined (the indicator clears)', () => {
    const r = makeRepos();
    try {
      landOnOrigin(r, 'script.md', 'two\n');
      fs.writeFileSync(path.join(r.repo, 'script.md'), 'local edit\n');
      assert.ok(readLocalMainBehind(r.repo));
      git(r.repo, 'checkout', '-q', '--', 'script.md');
      git(r.repo, 'merge', '-q', '--ff-only', 'origin/main');
      assert.strictEqual(readLocalMainBehind(r.repo), undefined);
    } finally {
      removeTree(r.root);
    }
  });

  test('not a git repo: undefined, never throws', () => {
    assert.strictEqual(readLocalMainBehind(os.tmpdir()), undefined);
  });
});
