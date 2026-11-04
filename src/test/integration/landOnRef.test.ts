import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { META_MERGED_COMMIT, META_PUSH_PENDING } from '../../dispatch/conventions';
import { gitQueueGit, runGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * bw-mjzh.2 (design 4.3, docs/design/main-authority.md): a land squashes in a temporary detached worktree onto the
 * integration ref `refs/beadweaver/main`, moves the ref by compare-and-swap, and pushes the ref to origin's main,
 * plain. Local `main` and its working tree are neither the base nor the target. Real git, real bare origin.
 */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
}

function removeTree(dir: string): void {
  const clear = (d: string): void => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        clear(full);
      } else {
        fs.chmodSync(full, 0o666);
      }
    }
  };
  clear(dir);
  fs.rmSync(dir, { recursive: true, force: true });
}

const PASS = ['node -e "process.exit(0)"'];

suite('land onto the ref (bw-mjzh.2)', function () {
  this.timeout(180000);
  let root: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landref-'));
  });
  teardown(() => removeTree(root));

  function setUpRepo(withOrigin: boolean): { origin: string; repo: string } {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'base\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'add root');
    if (withOrigin) {
      git(root, 'init', '-q', '--bare', '-b', 'main', origin);
      git(repo, 'remote', 'add', 'origin', origin);
      git(repo, 'push', '-q', '-u', 'origin', 'main');
    }
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    return { origin, repo };
  }

  function bead(repo: string, id: string, file: string, content: string, push: boolean): string {
    const wt = path.join(repo, '.beads', 'worktrees', id);
    git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
    fs.writeFileSync(path.join(wt, file), content);
    git(wt, 'add', file);
    git(wt, 'commit', '-q', '-m', `change ${file}`);
    if (push) {
      git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
    }
    return wt;
  }

  const queueFor = (repo: string, backend: ReturnType<typeof memoryBackend>): MergeQueue =>
    new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: PASS,
    });

  test('land: dirty main -- an uncommitted change to a file the squash touches is left alone; the ref and origin main are at the squash (R1)', async () => {
    const { origin, repo } = setUpRepo(true);
    const wt = bead(repo, 'bw-d', 'shared.txt', 'base\nfrom the bead\n', true);
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'base\nmy own uncommitted edit\n');
    const mainBefore = git(repo, 'rev-parse', 'main');
    const backend = memoryBackend([queuedBead('bw-d', wt)]);

    const out = await queueFor(repo, backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    assert.strictEqual((out[0] as { warning?: string }).warning, undefined, 'a dirty main is no warning: nothing touches it');
    const squash = git(repo, 'rev-parse', 'refs/beadweaver/main');
    assert.strictEqual(backend.all.get('bw-d')?.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(git(origin, 'rev-parse', 'main'), squash, 'origin main is at the squash');
    assert.strictEqual(git(repo, 'rev-parse', 'main'), mainBefore, 'local main did not move');
    assert.strictEqual(fs.readFileSync(path.join(repo, 'shared.txt'), 'utf8'), 'base\nmy own uncommitted edit\n', 'the working tree is untouched');
    assert.strictEqual(git(repo, 'show', `${squash}:shared.txt`), 'base\nfrom the bead');
  });

  test('land: no origin -- the ref is seeded from local main, the land and cleanup work, and no push is attempted (R4)', async () => {
    const { repo } = setUpRepo(false);
    const wt = bead(repo, 'bw-n', 'n.txt', 'n', false);
    const backend = memoryBackend([queuedBead('bw-n', wt)]);

    const out = await queueFor(repo, backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    const squash = git(repo, 'rev-parse', 'refs/beadweaver/main');
    assert.strictEqual(backend.all.get('bw-n')?.metadata?.[META_MERGED_COMMIT], squash);
    assert.ok(!backend.all.get('bw-n')?.metadata?.[META_PUSH_PENDING], 'nothing is pending without an origin');
    assert.strictEqual(git(repo, 'remote'), '', 'still no remote: no push could have been attempted');
    assert.strictEqual(git(repo, 'branch', '--list', 'bead/bw-n'), '', 'cleanup ran');
    assert.ok(!fs.existsSync(wt), 'worktree removed');
  });

  test('land: origin unreachable -- the bead closes with push_pending, its cleanup waits, and the next land pushes it and clears the flag (R5)', async () => {
    const { origin, repo } = setUpRepo(true);
    const wtA = bead(repo, 'bw-a', 'a.txt', 'a', true);
    const wtB = bead(repo, 'bw-b', 'b.txt', 'b', true);
    await gitQueueGit(repo).isOnMain(git(repo, 'rev-parse', 'HEAD')); // the ref was bootstrapped while origin was reachable
    git(repo, 'remote', 'set-url', 'origin', path.join(root, 'nowhere.git'));
    const backend = memoryBackend([queuedBead('bw-a', wtA), queuedBead('bw-b', wtB)]);
    const queue = queueFor(repo, backend);

    const first = await queue.process([backend.all.get('bw-a') as Issue]);

    assert.strictEqual(first[0].kind, 'merged', JSON.stringify(first[0]));
    const a = backend.all.get('bw-a') as Issue;
    const squashA = git(repo, 'rev-parse', 'refs/beadweaver/main');
    assert.strictEqual(a.status, 'closed', 'the bead closes: the land stands locally');
    assert.strictEqual(a.metadata?.[META_MERGED_COMMIT], squashA);
    assert.strictEqual(a.metadata?.[META_PUSH_PENDING], squashA, 'push_pending names the commit not yet on origin');
    assert.notStrictEqual(git(origin, 'rev-parse', 'main'), squashA, 'origin does not have it');
    assert.notStrictEqual(git(repo, 'branch', '--list', 'bead/bw-a'), '', 'cleanup of its branch waits');
    assert.ok(fs.existsSync(wtA), 'and so does its worktree');

    git(repo, 'remote', 'set-url', 'origin', origin);
    const second = await queue.process([backend.all.get('bw-b') as Issue]);

    assert.strictEqual(second[0].kind, 'merged', JSON.stringify(second[0]));
    const squashB = git(repo, 'rev-parse', 'refs/beadweaver/main');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), squashB, 'the push carried both lands');
    git(origin, 'merge-base', '--is-ancestor', squashA, squashB);
    const settled = backend.all.get('bw-a') as Issue;
    assert.ok(!settled.metadata?.[META_PUSH_PENDING], 'the flag is cleared');
    assert.strictEqual(git(repo, 'branch', '--list', 'bead/bw-a'), '', 'and its branch is cleaned up now');
    assert.ok(!fs.existsSync(wtA), 'and its worktree');
  });

  test('land: race -- two lands on one clone: one compare-and-swap fails and retries, and both squashes end on the ref (R6)', async () => {
    const { origin, repo } = setUpRepo(true);
    bead(repo, 'bw-x', 'x.txt', 'x', false);
    bead(repo, 'bw-y', 'y.txt', 'y', false);
    // The first land is held at its swap of the ref until the second has landed completely, so its swap must lose.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let parked: () => void = () => undefined;
    const reachedSwap = new Promise<void>((resolve) => (parked = resolve));
    let swaps = 0;
    const slow = async (cwd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> => {
      if (args[0] === 'update-ref' && args[1] === 'refs/beadweaver/main' && !/^0+$/.test(args[3] ?? '')) {
        swaps += 1;
        if (swaps === 1) {
          parked();
          await held;
        }
      }
      return runGit(cwd, args);
    };
    await gitQueueGit(repo).isOnMain(git(repo, 'rev-parse', 'HEAD')); // bootstraps the ref before either land
    const slowLand = gitQueueGit(repo, 'main', undefined, slow).land('bead/bw-x', 'x');
    await reachedSwap;
    const quick = await gitQueueGit(repo).land('bead/bw-y', 'y');
    assert.ok(quick.ok, JSON.stringify(quick));
    release();
    const raced = await slowLand;

    assert.ok(raced.ok, JSON.stringify(raced));
    assert.strictEqual(swaps, 2, 'the first land swapped twice: one lost, one won');
    const tip = git(repo, 'rev-parse', 'refs/beadweaver/main');
    git(repo, 'merge-base', '--is-ancestor', quick.commit, tip);
    git(repo, 'merge-base', '--is-ancestor', raced.commit, tip);
    assert.strictEqual(git(repo, 'show', `${tip}:x.txt`), 'x');
    assert.strictEqual(git(repo, 'show', `${tip}:y.txt`), 'y');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), tip, 'origin has both');
  });
});
