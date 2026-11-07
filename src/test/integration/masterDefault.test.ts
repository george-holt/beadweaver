import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { META_MERGED_COMMIT } from '../../dispatch/conventions';
import { bootstrapLandedRef, catchUpLandedRef } from '../../dispatch/landedRef';
import { gitLocalMainGit, readLocalMainBehind, updateMain } from '../../dispatch/localMainBehind';
import { forgetMainRefs } from '../../dispatch/mainBranch';
import { gitBatchGit, gitMergeGit, gitQueueGit, gitRevertGit, runGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * bw-ktag AC3: a repo whose origin's default branch is `master` (the shape of the jastudy repo: cloned, so
 * origin/HEAD -> origin/master, and no branch named main anywhere). Before the fix every default mainRef was the
 * literal `main`: activation logged `couldn't find remote ref main` and the queue could not land a bead.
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

suite('a repo whose default branch is master (bw-ktag)', function () {
  this.timeout(180000);
  let root: string;
  let origin: string;
  let repo: string;

  setup(() => {
    forgetMainRefs();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-master-'));
    origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
    const seed = path.join(root, 'seed');
    git(root, 'init', '-q', '--bare', '-b', 'master', origin);
    git(root, 'init', '-q', '-b', 'master', seed);
    git(seed, 'config', 'user.name', 'T');
    git(seed, 'config', 'user.email', 't@example.com');
    git(seed, 'config', 'commit.gpgsign', 'false');
    git(seed, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(seed, 'root'), 'root');
    git(seed, 'add', 'root');
    git(seed, 'commit', '-q', '-m', 'add root');
    git(seed, 'push', '-q', 'origin', 'master');
    git(root, 'clone', '-q', origin, repo); // origin/HEAD -> origin/master, as a real clone has
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    assert.strictEqual(git(repo, 'branch', '--list', 'main'), '', 'the fixture has no main anywhere');
  });
  teardown(() => removeTree(root));

  test('activation: the landed-ref bootstrap and catch-up (as extension.ts calls them) name master, not main', async () => {
    const boot = await bootstrapLandedRef(runGit, repo, 'master');
    assert.strictEqual(boot.created, true);
    assert.strictEqual(boot.source, 'origin');
    assert.strictEqual(git(repo, 'rev-parse', 'refs/beadweaver/master'), git(origin, 'rev-parse', 'master'));
    const caught = await catchUpLandedRef(runGit, repo, 'master');
    assert.notStrictEqual(caught.kind, 'refused', JSON.stringify(caught));
    assert.strictEqual(git(repo, 'for-each-ref', 'refs/beadweaver/main'), '', 'no main-named integration ref is created');
  });

  test('the local-main status bar read and Update main name master', async () => {
    await bootstrapLandedRef(runGit, repo, 'master');
    assert.strictEqual(await readLocalMainBehind(gitLocalMainGit(runGit, repo, 'master')), undefined, 'master is level with what landed');
    const u = await updateMain(gitLocalMainGit(runGit, repo, 'master'), 'master');
    assert.doesNotMatch(JSON.stringify(u), /local main does not exist|refs\/beadweaver\/main/);
  });

  test('the git adapters default to master', async () => {
    assert.strictEqual(await gitMergeGit(repo).isOnMain!(git(repo, 'rev-parse', 'HEAD')), true);
    await bootstrapLandedRef(runGit, repo, 'master');
    assert.strictEqual(await gitQueueGit(repo).mainSha(), git(repo, 'rev-parse', 'refs/beadweaver/master'));
    assert.ok(gitBatchGit(repo));
    assert.ok(gitRevertGit(repo));
  });

  test('a bead is squash-merged through the queue onto master, pushed, recorded and closed', async () => {
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-m');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-m', wt, 'master');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
    git(wt, 'add', 'a.txt');
    git(wt, 'commit', '-q', '-m', 'add a.txt');
    git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-m');

    const backend = memoryBackend([queuedBead('bw-m', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(require(\'fs\').existsSync(\'a.txt\')?0:1)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    const squash = git(repo, 'rev-parse', 'refs/beadweaver/master');
    assert.strictEqual(git(origin, 'rev-parse', 'master'), squash, 'master pushed');
    assert.strictEqual(git(origin, 'branch', '--list', 'main'), '', 'no main created on origin');
    const done = backend.all.get('bw-m') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');
  });
});
