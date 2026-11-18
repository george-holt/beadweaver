import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { bootstrapLandedRef, describeCatchUp, GitRunner, landedRefName } from '../../dispatch/landedRef';
import { gitQueueGit, runGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import type { PrHost } from '../../dispatch/prLanding';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * bw-aakf: a Stealth repo that lands locally, with an origin that has no copy of the target branch (it exists only
 * locally). Nothing may fetch `origin/<target>`, and a bead squashed onto the local target is still seen as merged.
 */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
}

const TARGET = 'feature/local-only';

suite('local-only target branch on a locally landing repo (bw-aakf)', function () {
  this.timeout(120000);
  let root: string;
  let repo: string;
  let wt: string;
  let fetches: string[];
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-local-target-'));
    const origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
    fetches = [];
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
    git(repo, 'checkout', '-q', '-b', TARGET); // never pushed: origin has no copy
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    wt = path.join(repo, '.beads', 'worktrees', 'bw-a');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-a', wt, TARGET);
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
    git(wt, 'add', 'a.txt');
    git(wt, 'commit', '-q', '-m', 'add a.txt (bw-a)');
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  /** A runner that records every fetch and fails it the way git does for a ref origin lacks. */
  const recording: GitRunner = async (cwd, args) => {
    if (args[0] === 'fetch' || args[0] === 'ls-remote') {
      fetches.push(args.join(' '));
    }
    return runGit(cwd, args);
  };

  test('AC1: bootstrap with localOnly seeds the integration ref from the local target and fetches nothing', async () => {
    const out = await bootstrapLandedRef(recording, repo, TARGET, { localOnly: true });
    assert.deepStrictEqual({ created: out.created, source: out.source }, { created: true, source: 'local' });
    assert.strictEqual(git(repo, 'rev-parse', landedRefName(TARGET)), git(repo, 'rev-parse', TARGET));
    assert.deepStrictEqual(fetches, []);
  });

  test('AC1: the queue git port of a locally landing repo reads isOnMain and catchUp without fetching origin/<target>', async () => {
    const q = gitQueueGit(repo, TARGET, undefined, recording, undefined, () => true);
    const tip = git(repo, 'rev-parse', 'bead/bw-a');
    assert.strictEqual(await q.isOnMain(tip), false, 'the unmerged bead is not on the target');
    assert.strictEqual(await q.branchMergedTip('bead/bw-a'), undefined);
    const caught = await q.catchUp?.();
    assert.strictEqual(caught?.kind, 'local-landing');
    assert.match(describeCatchUp(caught!), /lands locally/);
    assert.deepStrictEqual(fetches, []);
  });

  test('AC2: a bead squashed onto the local target is recognised as merged, and its worktree and branch are cleaned up', async () => {
    const q = gitQueueGit(repo, TARGET, undefined, recording, undefined, () => true);
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const noHost: PrHost = {
      preflight: async () => assert.fail('a local land must not preflight gh'),
      find: async () => assert.fail('no pull request'),
      create: async () => assert.fail('no pull request'),
      state: async () => assert.fail('no pull request'),
    };
    const queue = new MergeQueue({
      backend,
      git: q,
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
      pullRequests: { stealth: () => true, local: () => true, host: noHost, base: TARGET },
    });
    const out = await queue.process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));

    assert.strictEqual(await q.isOnMain(git(repo, 'rev-parse', TARGET)), true, 'the squash on the local target is recognised as merged');
    assert.strictEqual(backend.all.get('bw-a')?.status, 'closed');
    assert.strictEqual(fs.existsSync(wt), false, 'worktree removed');
    assert.strictEqual(git(repo, 'branch', '--list', 'bead/bw-a'), '', 'branch removed');
    assert.deepStrictEqual(fetches, [], 'no fetch of origin/<target> anywhere on the local path');
  });

  test('AC3: without local landing the same repo still seeds the ref from origin (and fails the fetch when origin lacks the target)', async () => {
    const q = gitQueueGit(repo, TARGET, undefined, recording, undefined, () => false);
    await assert.rejects(() => q.isOnMain(git(repo, 'rev-parse', 'bead/bw-a')), /fetch of origin/);
    assert.ok(fetches.some((f) => f.startsWith('fetch origin')), 'origin was fetched as before');
    const none = await bootstrapLandedRef(recording, repo, 'main'); // origin has main: seeded from it
    assert.strictEqual(none.source, 'origin');
  });
});
