import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { filesChanged, FilesChanged, gitIsNewEnough, parseGitVersion } from '../../dispatch/filesChanged';
import { GitRunner } from '../../dispatch/landedRef';
import { runGit } from '../../dispatch/mergeGit';

/** bw-xjhp.6: the Files changed read over a temporary repo, never a real one (docs/testing.md). */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function write(repo: string, file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), content);
}

function commitAll(repo: string, message: string): string {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
}

/** Every observable piece of repository state a trial merge must leave alone. */
function snapshot(repo: string): string {
  return [
    git(repo, 'for-each-ref', '--format=%(refname) %(objectname)'),
    git(repo, 'rev-parse', 'HEAD'),
    git(repo, 'status', '--porcelain'),
    git(repo, 'ls-files', '--stage'),
    git(repo, 'worktree', 'list', '--porcelain'),
    fs.readdirSync(repo).sort().join(','),
  ].join('\n--\n');
}

suite('files changed (bw-xjhp.6, real git in a temporary repo)', function () {
  this.timeout(60000);
  let root: string;
  let repo: string;
  const input = { branch: 'bead/bw-x', mainRef: 'main' };

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-files-'));
    repo = path.join(root, 'repo');
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    write(repo, 'a.txt', 'one\ntwo\nthree\n');
    write(repo, 'gone.txt', 'bye\n');
    commitAll(repo, 'base');
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  function branchWithChanges(): void {
    git(repo, 'checkout', '-q', '-b', 'bead/bw-x');
    write(repo, 'a.txt', 'one\ntwo\nthree\nfour\nfive\n');
    write(repo, 'src/deep/new.ts', 'x\ny\n');
    write(repo, 'logo.bin', Buffer.from([0, 1, 2, 0, 255, 0]));
    fs.rmSync(path.join(repo, 'gone.txt'));
    commitAll(repo, 'bead work');
    git(repo, 'checkout', '-q', 'main');
  }

  const files = (r: FilesChanged) => {
    assert.strictEqual(r.kind, 'files', JSON.stringify(r));
    return r.kind === 'files' ? r : (undefined as never);
  };

  test('files changed: every file Merge would change, with status and line counts, a binary file marked, and a total', async () => {
    branchWithChanges();

    const r = files(await filesChanged(runGit, repo, input));

    const by = Object.fromEntries(r.files.map((f) => [f.path, f]));
    assert.deepStrictEqual(Object.keys(by).sort(), ['a.txt', 'gone.txt', 'logo.bin', 'src/deep/new.ts']);
    assert.deepStrictEqual([by['a.txt'].status, by['a.txt'].added, by['a.txt'].removed], ['modified', 2, 0]);
    assert.deepStrictEqual([by['src/deep/new.ts'].status, by['src/deep/new.ts'].added], ['added', 2]);
    assert.deepStrictEqual([by['gone.txt'].status, by['gone.txt'].removed], ['deleted', 1]);
    assert.deepStrictEqual([by['logo.bin'].status, by['logo.bin'].binary, by['logo.bin'].added], ['added', true, undefined]);
    assert.deepStrictEqual(r.total, { files: 4, added: 4, removed: 1 });
    assert.deepStrictEqual(r.conflicts, []);
  });

  test('files changed: a change already on the target is not listed, only what Merge would add', async () => {
    branchWithChanges();
    write(repo, 'other.txt', 'target only\n');
    commitAll(repo, 'target moves');

    const r = files(await filesChanged(runGit, repo, input));

    assert.ok(!r.files.some((f) => f.path === 'other.txt'), 'a file only the target changed does not differ from the trial result');
    assert.strictEqual(r.files.length, 4);
  });

  test('files changed: a bead with no branch and no merged commit is none', async () => {
    assert.deepStrictEqual(await filesChanged(runGit, repo, { mainRef: 'main' }), { kind: 'none' });
  });

  test('files changed: git older than 2.38 is said plainly, and no merge is tried', async () => {
    const seen: string[][] = [];
    const old: GitRunner = async (cwd, args) => {
      seen.push(args);
      return args[0] === '--version' ? { code: 0, stdout: 'git version 2.30.2', stderr: '' } : runGit(cwd, args);
    };
    branchWithChanges();

    const r = await filesChanged(old, repo, input);

    assert.deepStrictEqual(r, { kind: 'old-git', version: '2.30.2' });
    assert.ok(!seen.some((a) => a[0] === 'merge-tree'));
    assert.deepStrictEqual([gitIsNewEnough('git version 2.38.0'), gitIsNewEnough('git version 2.37.9'), gitIsNewEnough('git version 3.0.0'), parseGitVersion('nonsense')], [true, false, true, undefined]);
  });

  test('trial merge conflict: the conflicting files are marked and listed', async () => {
    git(repo, 'checkout', '-q', '-b', 'bead/bw-x');
    write(repo, 'a.txt', 'one\nBEAD\nthree\n');
    write(repo, 'fine.txt', 'ok\n');
    commitAll(repo, 'bead work');
    git(repo, 'checkout', '-q', 'main');
    write(repo, 'a.txt', 'one\nMAIN\nthree\n');
    commitAll(repo, 'main edits the same line');

    const r = files(await filesChanged(runGit, repo, input));

    assert.deepStrictEqual(r.conflicts, ['a.txt']);
    assert.deepStrictEqual(r.files.filter((f) => f.conflict).map((f) => f.path), ['a.txt']);
    assert.ok(r.files.some((f) => f.path === 'fine.txt' && !f.conflict));
  });

  test('trial merge leaves every branch, the index and every worktree as they were, and starts nothing', async () => {
    branchWithChanges();
    write(repo, 'a.txt', 'one\nMAIN\nthree\n'); // a conflicting target too
    commitAll(repo, 'main edits');
    git(repo, 'worktree', 'add', '-q', path.join(root, 'wt'), 'bead/bw-x');
    write(repo, 'untracked.txt', 'mine\n');
    const before = snapshot(repo);
    const wtBefore = snapshot(path.join(root, 'wt'));
    const ran: string[] = [];
    const spy: GitRunner = (cwd, args) => (ran.push(args.join(' ')), runGit(cwd, args));

    await filesChanged(spy, repo, input);
    await filesChanged(spy, repo, input);

    assert.strictEqual(snapshot(repo), before);
    assert.strictEqual(snapshot(path.join(root, 'wt')), wtBefore);
    assert.ok(ran.some((c) => c.startsWith('merge-tree --write-tree')), 'the trial merge ran');
    assert.ok(!ran.some((c) => /^(merge |checkout|reset|update-ref|fetch|push|commit|rebase|switch|worktree|add)/.test(c)), ran.join('\n'));
  });

  test('files changed merged: a merged bead lists the files its merge commit changed against its parent', async () => {
    branchWithChanges();
    git(repo, 'merge', '--squash', 'bead/bw-x');
    const merged = commitAll(repo, 'squash of bw-x');

    const r = files(await filesChanged(runGit, repo, { ...input, mergedCommit: merged }));

    assert.strictEqual(r.merged, merged);
    assert.deepStrictEqual(r.files.map((f) => f.path).sort(), ['a.txt', 'gone.txt', 'logo.bin', 'src/deep/new.ts']);
    assert.deepStrictEqual(r.total, { files: 4, added: 4, removed: 1 });
  });

  test('files changed: a branch that is gone, or a refused name, is unavailable with a reason', async () => {
    const gone = await filesChanged(runGit, repo, { branch: 'bead/missing', mainRef: 'main' });
    const bad = await filesChanged(runGit, repo, { branch: '--output=x', mainRef: 'main' });

    assert.strictEqual(gone.kind, 'unavailable');
    assert.strictEqual(bad.kind, 'unavailable');
  });
});
