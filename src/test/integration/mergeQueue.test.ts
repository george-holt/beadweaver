import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { META_AUTO_RESOLVED_CONFLICT, META_MERGED_COMMIT } from '../../dispatch/conventions';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * One end-to-end run of the merge queue over real git and a real check command (bw-qhru.5). The queue's logic is
 * tested against FakeRepo in src/test/suite/dispatch/mergeQueue.test.ts; the git adapter itself is held to the
 * same assertions as the fake by src/test/contracts. This test only proves the real pieces are wired together.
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

suite('MergeQueue end to end (real git, real check command)', function () {
  this.timeout(60000);
  let root: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-queue-'));
  });
  teardown(() => removeTree(root));

  test('a passing bead is squash-merged, pushed, recorded, closed and cleaned up, with the real check command run in its worktree', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-a');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-a', wt, 'main');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
    git(wt, 'add', 'a.txt');
    git(wt, 'commit', '-q', '-m', 'add a.txt');
    git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-a');

    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(require(\'fs\').existsSync(\'a.txt\')?0:1)"'], // proves the check ran in the bead's checkout
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    const squash = git(repo, 'rev-parse', 'main');
    assert.strictEqual(git(repo, 'rev-list', '--count', 'HEAD'), '2');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), squash, 'main pushed');
    assert.match(git(repo, 'log', '-1', '--format=%B', squash), /Title of bw-a[\s\S]*Summary of bw-a/);
    const done = backend.all.get('bw-a') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');
    assert.strictEqual(git(repo, 'branch', '--list', 'bead/bw-a'), '');
    assert.ok(!fs.existsSync(wt), 'worktree removed');
  });

  test('bw-hvjk AC1: a push rejected by a racing push to origin is retried (re-fetch, re-squash, re-push) and lands once the race stops', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main'); // the setup push: establishes origin before the hook engages
    // A pre-receive hook on the bare origin, installed only now: rejects the first two pushes to main (simulating
    // another push winning the race each time), then lets the third through -- red, red, green.
    fs.mkdirSync(path.join(origin, 'hooks'), { recursive: true });
    const counter = path.join(origin, 'reject-count').split(path.sep).join('/');
    fs.writeFileSync(
      path.join(origin, 'hooks', 'pre-receive'),
      `#!/bin/sh\ncounter="${counter}"\n[ -f "$counter" ] || echo 0 > "$counter"\nn=$(cat "$counter")\nif [ "$n" -lt 2 ]; then\n  echo $((n + 1)) > "$counter"\n  exit 1\nfi\nexit 0\n`,
      { mode: 0o755 },
    );
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-r');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-r', wt, 'main');
    fs.writeFileSync(path.join(wt, 'r.txt'), 'r');
    git(wt, 'add', 'r.txt');
    git(wt, 'commit', '-q', '-m', 'add r.txt');

    const backend = memoryBackend([queuedBead('bw-r', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'main'), 'pushed on the third attempt');
  });

  test('bw-vwgq.1 AC1: a refused local fast-forward after a successful push still ends Merged, merged_commit set to the pushed commit, warning reported', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-d');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-d', wt, 'main');
    fs.writeFileSync(path.join(wt, 'd.txt'), 'd');
    git(wt, 'add', 'd.txt');
    git(wt, 'commit', '-q', '-m', 'add d.txt');
    // The main checkout (`repo`'s own HEAD is `main`) is left dirty in exactly the file the squash is about to
    // add: the push below still reaches origin, but the local fast-forward afterward refuses on this file
    // (bw-upxw's warning path) -- local main is now behind origin.
    fs.writeFileSync(path.join(repo, 'd.txt'), 'uncommitted, untracked');

    const backend = memoryBackend([queuedBead('bw-d', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    assert.match((out[0] as { warning?: string }).warning ?? '', /local main checkout has local changes/);
    const squash = git(origin, 'rev-parse', 'main');
    assert.notStrictEqual(git(repo, 'rev-parse', 'main'), squash, 'the local fast-forward was refused, as set up');
    const done = backend.all.get('bw-d') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash, 'merged_commit set to the pushed commit');
    assert.strictEqual(done.status, 'closed');
  });

  test('bw-vwgq.1 AC2 (bw-hxca): re-landing an already-landed branch while local main is behind origin self-heals to Merged', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-h');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-h', wt, 'main');
    fs.writeFileSync(path.join(wt, 'h.txt'), 'h');
    git(wt, 'add', 'h.txt');
    git(wt, 'commit', '-q', '-m', 'add h.txt');

    // Simulate a crash between `land()` pushing and the queue writing `merged_commit` (bw-buqh): land the
    // branch directly, once, with the exact message the queue itself would build, and leave the main checkout
    // dirty in the added file so the local fast-forward is refused -- local main never learns of this commit.
    fs.writeFileSync(path.join(repo, 'h.txt'), 'uncommitted, untracked');
    const message = 'Title of bw-h (bw-h)\n\nSummary of bw-h';
    const first = await gitQueueGit(repo).land('bead/bw-h', message);
    assert.ok(first.ok, JSON.stringify(first));
    const landedCommit = (first as { commit: string }).commit;
    assert.notStrictEqual(git(repo, 'rev-parse', 'main'), landedCommit, 'local main did not follow, as set up');

    const backend = memoryBackend([queuedBead('bw-h', wt)]); // no merged_commit metadata: "crashed" before the write
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    const done = backend.all.get('bw-h') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], landedCommit, 'self-healed onto the already-landed commit');
    assert.strictEqual(done.status, 'closed');
  });

  test('bw-vwgq.6 AC2: land() pushes but its temp folder cannot be deleted (EBUSY): the bead still ends Merged, merged_commit recorded, closed', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-e');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-e', wt, 'main');
    fs.writeFileSync(path.join(wt, 'e.txt'), 'e');
    git(wt, 'add', 'e.txt');
    git(wt, 'commit', '-q', '-m', 'add e.txt');

    const backend = memoryBackend([queuedBead('bw-e', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo, 'main', async (d) => {
        throw Object.assign(new Error(`EBUSY: resource busy or locked, rmdir '${d}'`), { code: 'EBUSY' });
      }),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    const squash = git(origin, 'rev-parse', 'main');
    const done = backend.all.get('bw-e') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash, 'merged_commit set to the pushed commit');
    assert.strictEqual(done.status, 'closed');
  });

  /** A bead branch, and a later main commit, that conflict on the same file -- the pre-land check's own rebase
   * (`gitVerifyWorkspace.prepare`, in a temporary checkout) fails on it before the squash ever runs. */
  function setUpPreLandConflict(root: string): { origin: string; repo: string; wt: string } {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'root');
    git(repo, 'add', 'shared.txt');
    git(repo, 'commit', '-q', '-m', 'add shared.txt');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-c');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-c', wt, 'main');
    fs.writeFileSync(path.join(wt, 'shared.txt'), 'branch edit');
    git(wt, 'add', 'shared.txt');
    git(wt, 'commit', '-q', '-m', 'branch edit');
    git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-c');
    // main moves on the same line after the branch was cut: the pre-land check's own rebase conflicts on it.
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'main edit');
    git(repo, 'add', 'shared.txt');
    git(repo, 'commit', '-q', '-m', 'main edit');
    git(repo, 'push', '-q', 'origin', 'main');
    return { origin, repo, wt };
  }

  test('bw-vwgq.3 AC1: a pre-land rebase conflict is rebased in its worktree, resolved, re-verified and landed, with auto_resolved_conflict recorded', async () => {
    const { repo, wt } = setUpPreLandConflict(root);
    const backend = memoryBackend([queuedBead('bw-c', wt)]);
    const resolveCalls: { conflicts: readonly string[]; dir: string }[] = [];
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
      resolveConflict: async (_issue, conflicts, dir) => {
        resolveCalls.push({ conflicts, dir });
        for (const f of conflicts) {
          fs.writeFileSync(path.join(dir, f), 'resolved');
          git(dir, 'add', f);
        }
        git(dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'rebase', '--continue');
      },
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    assert.strictEqual(resolveCalls.length, 1, 'exactly one resolution session');
    assert.deepStrictEqual(resolveCalls[0].conflicts, ['shared.txt']);
    assert.strictEqual(resolveCalls[0].dir, wt, 'resolved in the bead\'s own worktree, not a temporary checkout');
    const done = backend.all.get('bw-c') as Issue;
    assert.match(String(done.metadata?.[META_AUTO_RESOLVED_CONFLICT]), /shared\.txt/);
    assert.strictEqual(done.status, 'closed');
  });

  test('bw-vwgq.3 AC2: a pre-land rebase conflict whose resolution does not finish goes Stuck naming the files, main untouched and the rebase aborted', async () => {
    const { origin, repo, wt } = setUpPreLandConflict(root);
    const before = { main: git(repo, 'rev-parse', 'main'), origin: git(origin, 'rev-parse', 'main') };
    const backend = memoryBackend([queuedBead('bw-c', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
      resolveConflict: async () => undefined, // gives up: leaves the rebase paused
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
    assert.match((out[0] as { reason: string }).reason, /conflicts in: shared\.txt.*auto-resolution attempted/s);
    assert.strictEqual(git(repo, 'rev-parse', 'main'), before.main, 'main untouched');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), before.origin, 'origin untouched');
    assert.throws(() => git(wt, 'rev-parse', '-q', '--verify', 'REBASE_HEAD')); // no REBASE_HEAD: the paused rebase was aborted
    const done = backend.all.get('bw-c') as Issue;
    assert.strictEqual(done.metadata?.[META_AUTO_RESOLVED_CONFLICT], undefined);
    assert.strictEqual(done.status, 'in_progress', 'not merged');
  });
});
