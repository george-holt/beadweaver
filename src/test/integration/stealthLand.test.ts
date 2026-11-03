import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { META_PR_BRANCH, META_PR_URL } from '../../dispatch/conventions';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import type { PrHost } from '../../dispatch/prLanding';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/** Stealth's land over real git and a bare origin (bw-dfsv.6), with gh shimmed: the branch, its one commit, and main left alone. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
}

suite('stealth land (real git, shimmed gh)', function () {
  this.timeout(180000);
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stealth-land-'));
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  test('opens PR: pushes one id-free branch with one id-free commit and leaves origin main where it was', async () => {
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
    const mainBefore = git(origin, 'rev-parse', 'main');

    const creates: { branch: string; title: string; body: string }[] = [];
    const host: PrHost = {
      preflight: async () => ({ ok: true }),
      find: async () => undefined,
      state: async () => ({ state: 'OPEN' }),
      create: async (args) => {
        creates.push(args);
        return 'https://github.com/example/repo/pull/7';
      },
    };
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
      pullRequests: { stealth: () => true, host, base: 'main' },
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'pr-opened');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), mainBefore, "origin's main unchanged");
    const heads = git(origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n').filter((b) => b !== 'main' && b !== 'bead/bw-a');
    assert.deepStrictEqual(heads, ['title-of']);
    assert.strictEqual(git(origin, 'rev-list', '--count', `main..${heads[0]}`), '1', 'one commit');
    assert.strictEqual(git(origin, 'log', '-1', '--format=%s', heads[0]), 'Title of');
    assert.ok(!/bw-/.test(git(origin, 'log', '-1', '--format=%B', heads[0])), 'no bead id in the commit');
    assert.strictEqual(creates.length, 1);
    assert.ok(!/bw-/.test(creates[0].title + creates[0].body));
    assert.strictEqual(backend.all.get('bw-a')?.metadata?.[META_PR_URL], 'https://github.com/example/repo/pull/7');
    assert.strictEqual(backend.all.get('bw-a')?.metadata?.[META_PR_BRANCH], heads[0]);
  });
});
