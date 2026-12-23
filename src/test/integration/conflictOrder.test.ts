import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { holdReason, orderConflicts } from '../../dispatch/conflictOrder';
import { GitRunner } from '../../dispatch/landedRef';
import { runGit } from '../../dispatch/mergeGit';

/** bw-wdea: the order conflicting beads are fixed in, over a temporary repo, never a real one (docs/testing.md). */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function put(repo: string, file: string, content: string): void {
  fs.writeFileSync(path.join(repo, file), content);
}

function commitAll(repo: string, message: string): void {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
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

suite('conflict order (bw-wdea, real git in a temporary repo)', function () {
  this.timeout(60000);
  let root: string;
  let repo: string;
  let target: string;

  /** Main edits f1..f4; A conflicts in f1 (and with B in g), B in f2+f3 (and with A in g), C only in f4. */
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-order-'));
    repo = path.join(root, 'repo');
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    for (const f of ['f1', 'f2', 'f3', 'f4', 'g']) {
      put(repo, f, 'base\n');
    }
    commitAll(repo, 'base');
    const branch = (name: string, edits: Record<string, string>) => {
      git(repo, 'checkout', '-q', '-b', `bead/${name}`, 'main');
      for (const [f, c] of Object.entries(edits)) {
        put(repo, f, c);
      }
      commitAll(repo, name);
      git(repo, 'checkout', '-q', 'main');
    };
    branch('bw-a', { f1: 'a\n', g: 'from a\n' });
    branch('bw-b', { f2: 'b\n', f3: 'b\n', g: 'from b\n' });
    branch('bw-c', { f4: 'c\n' });
    for (const f of ['f1', 'f2', 'f3', 'f4']) {
      put(repo, f, 'main\n');
    }
    commitAll(repo, 'main moves');
    target = git(repo, 'rev-parse', 'main');
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  const bead = (n: string) => ({ id: `bw-${n}`, branch: `bead/bw-${n}` });

  test('conflicting beads go one at a time, the smallest conflict first; a bead that conflicts with none is not held', async () => {
    const r = await orderConflicts(runGit, repo, target, [bead('b'), bead('a'), bead('c')]);

    assert.deepStrictEqual(r.sizes, { 'bw-b': 2, 'bw-a': 1, 'bw-c': 1 });
    assert.deepStrictEqual([...r.go].sort(), ['bw-a', 'bw-c']);
    assert.deepStrictEqual(r.held, { 'bw-b': 'bw-a' });
  });

  test('a bead already fixed against the target (no conflict) goes ahead of the conflicting beads it conflicts with', async () => {
    git(repo, 'checkout', '-q', 'bead/bw-b');
    git(repo, 'merge', '-q', '-X', 'theirs', 'main');
    git(repo, 'checkout', '-q', 'main');

    const r = await orderConflicts(runGit, repo, target, [bead('a'), bead('b')]);

    assert.strictEqual(r.sizes['bw-b'], 0);
    assert.deepStrictEqual(r.go, ['bw-b']);
    assert.deepStrictEqual(r.held, { 'bw-a': 'bw-b' });
  });

  test('beads that conflict with nothing else in the set are all free', async () => {
    const r = await orderConflicts(runGit, repo, target, [bead('a'), bead('c')]);

    assert.deepStrictEqual([...r.go].sort(), ['bw-a', 'bw-c']);
    assert.deepStrictEqual(r.held, {});
  });

  test('finding the order writes nothing to any branch, index or worktree, and only merge-tree touches git', async () => {
    const ran: string[] = [];
    const spy: GitRunner = async (cwd, args) => {
      ran.push(args[0]);
      return runGit(cwd, args);
    };
    const before = snapshot(repo);

    await orderConflicts(spy, repo, target, [bead('a'), bead('b'), bead('c')]);

    assert.strictEqual(snapshot(repo), before);
    assert.ok(ran.length > 0 && ran.every((c) => c === 'merge-tree'), ran.join(','));
  });

  test('a bead is not held behind a peer whose branch has no commits beyond the target (bw-nbqb)', async () => {
    git(repo, 'branch', 'bead/bw-tip', target);
    git(repo, 'branch', 'bead/bw-old', `${target}~1`);

    assert.strictEqual(await holdReason(runGit, repo, target, bead('a'), [bead('tip'), bead('old')]), undefined);
  });

  test('a branch git cannot read is not held and does not hold others', async () => {
    const r = await orderConflicts(runGit, repo, target, [bead('a'), { id: 'bw-z', branch: 'bead/bw-missing' }]);

    assert.deepStrictEqual(r.unreadable, ['bw-z']);
    assert.deepStrictEqual([...r.go].sort(), ['bw-a', 'bw-z']);
    assert.deepStrictEqual(r.held, {});
  });
});
