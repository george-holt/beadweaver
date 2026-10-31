import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { revertMergedBead } from '../../dispatch/autoRevert';
import { META_MERGED_COMMIT, META_REVERT_BEAD, META_REVERTED_BY, META_REVERTS_COMMIT } from '../../dispatch/conventions';
import { gitQueueGit, gitRevertGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { applyHumanRevertReturn, humanRevertReturns } from '../../dispatch/reconcile';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { MemoryBackend } from '../fakes/memoryBackend';

/**
 * bw-jktu end to end: a scratch repo with a local bare origin, a merged bead the human reverts, the real merge queue
 * landing the revert, and the reconciler's record that the bead is ready again. Decisions are in suite/dispatch/revertVerb.test.ts.
 */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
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

suite('revert verb end to end (real git, real merge queue)', function () {
  this.timeout(60000);
  let root: string;
  let repo: string;
  let mergedSha: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-revert-verb-'));
    const origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    fs.writeFileSync(path.join(repo, 'root.txt'), 'root');
    git(repo, 'add', 'root.txt');
    git(repo, 'commit', '-q', '-m', 'add root');
    fs.writeFileSync(path.join(repo, 'change.txt'), 'the merged change');
    git(repo, 'add', 'change.txt');
    git(repo, 'commit', '-q', '-m', 'Add the change (bw-done)');
    mergedSha = git(repo, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(repo, 'later.txt'), 'later work');
    git(repo, 'add', 'later.txt');
    git(repo, 'commit', '-q', '-m', 'Later, unrelated work');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
  });
  teardown(() => removeTree(root));

  const deps = (backend: MemoryBackend) => ({
    backend,
    git: gitRevertGit(repo),
    worktreeDir: (id: string) => path.join(repo, '.beads', 'worktrees', id).split(path.sep).join('/'),
    now: () => new Date(),
  });
  const mergedBead = (): Issue => ({ id: 'bw-done', title: 'Add the change', status: 'closed', priority: 2, issueType: 'task', labels: [], dependencies: [], metadata: { [META_MERGED_COMMIT]: mergedSha } });

  test('after the queue merges the revert, origin/main no longer has the change and the bead is ready with reverted_by set', async () => {
    const backend = new MemoryBackend([mergedBead()]);

    const out = await revertMergedBead(deps(backend), 'bw-done', 'the change is wrong');
    assert.ok(out.ok, JSON.stringify(out));
    const revert = [...backend.all.values()].find((i) => i.metadata?.[META_REVERTS_COMMIT] === mergedSha) as Issue;
    assert.ok(revert, 'a revert bead was made');
    assert.strictEqual(backend.all.get('bw-done')?.status, 'open');
    assert.deepStrictEqual(humanRevertReturns([...backend.all.values()]), [], 'not ready while the revert is unmerged');

    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(require(\'fs\').existsSync(\'change.txt\')?1:0)"'],
    });
    const merged = await queue.process([...backend.all.values()]);
    assert.strictEqual(merged[0].kind, 'merged', JSON.stringify(merged[0]));

    git(repo, 'fetch', '-q', 'origin', 'main');
    const tree = git(repo, 'ls-tree', '-r', '--name-only', 'origin/main');
    assert.strictEqual(tree.includes('change.txt'), false, 'the change is gone from origin/main');
    assert.ok(tree.includes('later.txt'), 'later work is kept');

    const owed = humanRevertReturns([...backend.all.values()]);
    assert.strictEqual(owed.length, 1);
    await applyHumanRevertReturn(backend, owed[0]);

    const original = backend.all.get('bw-done') as Issue;
    assert.strictEqual(original.status, 'open');
    assert.strictEqual(original.metadata?.[META_REVERTED_BY], revert.id);
    assert.strictEqual(original.metadata?.[META_REVERT_BEAD], revert.id);
    assert.deepStrictEqual(original.labels ?? [], [], 'no dispatch label');
    assert.ok(original.dependencies.every((d) => backend.all.get(d.dependsOnId)?.status === 'closed'), 'nothing open blocks it');
  });
});
