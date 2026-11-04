import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { META_MERGED_COMMIT } from '../../dispatch/conventions';
import { MergeBatch } from '../../dispatch/mergeBatch';
import { gitBatchGit } from '../../dispatch/mergeGit';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead as bead } from '../fakes/memoryBackend';

/**
 * One end-to-end batch against real git (bw-nnwt): the batch logic's own cases run in the unit tier against FakeRepo
 * (src/test/suite/dispatch/mergeBatch.test.ts), and the git side is held to that fake by the BatchGit contract
 * (src/test/contracts/batchGit.*). This keeps the two wired together through the real adapter once.
 */
let root: string;
let repo: string;
let origin: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** git writes object files read-only; on Windows rmSync (even with force) fails EPERM on them. */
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

function commitIn(cwd: string, file: string, content = file): string {
  fs.writeFileSync(path.join(cwd, file), content);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', `add ${file}`);
  return git(cwd, 'rev-parse', 'HEAD');
}

/** A bead branch with one commit, pushed, in its own worktree; returns the worktree path. */
function makeBead(id: string, file: string): string {
  const wt = path.join(repo, '.beads', 'worktrees', id);
  git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
  commitIn(wt, file);
  git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
  return wt;
}

suite('MergeBatch (scratch repo + local bare origin, bw-bqxx)', function () {
  this.timeout(120000); // real git and a real check command

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-batch-test-'));
    origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    commitIn(repo, 'root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
  });
  teardown(() => removeTree(root));

  test('end to end through gitBatchGit: two queued beads are checked once together, squashed onto main, pushed, closed and cleaned up', async () => {
    const backend = memoryBackend([bead('bw-a', makeBead('bw-a', 'a.txt')), bead('bw-b', makeBead('bw-b', 'b.txt'))]);
    const before = git(repo, 'rev-parse', 'main');

    const out = await new MergeBatch({
      backend,
      git: gitBatchGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    }).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged']);
    assert.strictEqual(git(repo, 'rev-list', '--count', 'refs/beadweaver/main'), '3', 'root + one squash commit per bead');
    assert.strictEqual(git(repo, 'rev-parse', 'refs/beadweaver/main~2'), before);
    assert.strictEqual(git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'refs/beadweaver/main'), 'pushed');
    for (const id of ['bw-a', 'bw-b']) {
      const b = backend.all.get(id) as Issue;
      assert.strictEqual(b.status, 'closed', `${id} closed`);
      assert.ok(git(repo, 'rev-list', 'refs/beadweaver/main').split('\n').includes(String(b.metadata?.[META_MERGED_COMMIT])), `${id}'s merged_commit is on the ref`);
      assert.ok(!fs.existsSync(path.join(repo, '.beads', 'worktrees', id)), `${id} worktree removed`);
      assert.strictEqual(git(repo, 'branch', '--list', `bead/${id}`), '', `${id} branch removed`);
      assert.strictEqual(git(origin, 'branch', '--list', `bead/${id}`), '', `${id} branch removed on origin`);
    }
    assert.ok(git(repo, 'ls-tree', '--name-only', 'refs/beadweaver/main').includes('a.txt') && git(repo, 'ls-tree', '--name-only', 'refs/beadweaver/main').includes('b.txt'), 'both landed on the ref');
    assert.ok(!fs.existsSync(path.join(repo, 'a.txt')), 'and the main checkout was not touched');
  });
});
