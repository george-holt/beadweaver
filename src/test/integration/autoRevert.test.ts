import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { respondToRedMain } from '../../dispatch/autoRevert';
import { LABEL_WAITING, META_CULPRIT_BEAD, META_CULPRIT_COMMIT, META_MERGED_COMMIT, META_REVERT_BEAD, META_REVERTS_COMMIT } from '../../dispatch/conventions';
import { META_RED_COMMIT, META_RED_SINCE, META_RED_TEST } from '../../dispatch/intervalChecks';
import { GitRunner, landedRefName } from '../../dispatch/landedRef';
import { gitQueueGit, gitRevertGit, runGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { MemoryBackend } from '../fakes/memoryBackend';

/**
 * bw-zwmx.3 end to end: a scratch repo with a local bare origin, a merged change that broke a test, the automatic
 * revert bead, and the real merge queue landing it. The decision logic is in suite/dispatch/autoRevert.test.ts.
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

const TITLE = 'the change must not exist';

suite('autoRevert end to end (real git, real merge queue)', function () {
  this.timeout(60000);
  let root: string;
  let origin: string;
  let repo: string;
  let culpritSha: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-revert-'));
    origin = path.join(root, 'origin.git');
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
    fs.writeFileSync(path.join(repo, 'change.txt'), 'the culprit change');
    git(repo, 'add', 'change.txt');
    git(repo, 'commit', '-q', '-m', 'Add the change (bw-culprit)');
    culpritSha = git(repo, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(repo, 'later.txt'), 'later work');
    git(repo, 'add', 'later.txt');
    git(repo, 'commit', '-q', '-m', 'Later, unrelated work');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
  });
  teardown(() => removeTree(root));

  function backendWithRed(): MemoryBackend {
    const issue = (id: string, over: Partial<Issue>): Issue => ({ id, title: `Title of ${id}`, status: 'open', priority: 2, issueType: 'task', labels: [], dependencies: [], ...over });
    return new MemoryBackend([
      issue('bw-culprit', { status: 'closed', metadata: { [META_MERGED_COMMIT]: culpritSha } }),
      issue('bw-red', {
        issueType: 'bug',
        metadata: { [META_RED_TEST]: TITLE, [META_RED_SINCE]: 'g', [META_RED_COMMIT]: 'r', [META_CULPRIT_COMMIT]: culpritSha, [META_CULPRIT_BEAD]: 'bw-culprit' },
      }),
    ]);
  }

  const revertDeps = (backend: MemoryBackend) => ({
    backend,
    git: gitRevertGit(repo),
    worktreeDir: (id: string) => path.join(repo, '.beads', 'worktrees', id).split(path.sep).join('/'),
    now: () => new Date(),
  });

  test("the queue merges the revert bead and origin/main no longer contains the culprit's change", async () => {
    const backend = backendWithRed();
    assert.ok(fs.existsSync(path.join(repo, 'change.txt')));

    await respondToRedMain('revert', revertDeps(backend), [TITLE]);

    const revert = [...backend.all.values()].find((i) => i.metadata?.[META_REVERTS_COMMIT] === culpritSha) as Issue;
    assert.ok(revert, 'a revert bead was made');
    assert.strictEqual(git(repo, 'log', '-1', '--format=%s', revert.metadata?.git_branch as string), `Revert "Add the change (bw-culprit)"`);

    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      // red while the culprit's change is in the checkout, green once the revert removed it
      commands: ['node -e "process.exit(require(\'fs\').existsSync(\'change.txt\')?1:0)"'],
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    git(repo, 'fetch', '-q', 'origin', 'main');
    assert.strictEqual(git(repo, 'ls-tree', '-r', '--name-only', 'origin/main').includes('change.txt'), false, 'the change is gone from origin/main');
    assert.ok(git(repo, 'ls-tree', '-r', '--name-only', 'origin/main').includes('later.txt'), 'later work is kept');
    assert.strictEqual(backend.all.get(revert.id)?.status, 'closed');
  });

  test('autoRevert base (bw-mjzh.4 AC4): the revert branch is cut from the integration ref, not local main or origin, and no fetch runs', async () => {
    // The ref is ahead of local main and origin (landed, push pending); origin is made unreachable so a fetch would fail.
    git(repo, 'checkout', '-q', '--detach');
    fs.writeFileSync(path.join(repo, 'on-ref.txt'), 'landed on the ref only');
    git(repo, 'add', 'on-ref.txt');
    git(repo, 'commit', '-q', '-m', 'Landed on the ref only');
    const refTip = git(repo, 'rev-parse', 'HEAD');
    git(repo, 'update-ref', landedRefName('main'), refTip);
    git(repo, 'checkout', '-q', 'main');
    git(repo, 'remote', 'set-url', 'origin', path.join(root, 'gone.git'));
    const noNetwork: GitRunner = async (cwd, args) => {
      if (args[0] === 'fetch' || args[0] === 'ls-remote') {
        throw new Error(`network git ran: git ${args.join(' ')}`);
      }
      return runGit(cwd, args);
    };
    const dir = path.join(repo, '.beads', 'worktrees', 'bw-rev').split(path.sep).join('/');

    const made = await gitRevertGit(repo, 'main', noNetwork).createBranch('bead/bw-rev', dir, culpritSha);

    assert.strictEqual(made.ok, true, JSON.stringify(made));
    assert.strictEqual(git(repo, 'rev-parse', 'bead/bw-rev~1'), refTip, 'the revert sits directly on the ref');
    assert.ok(fs.existsSync(path.join(dir, 'on-ref.txt')), "the ref's work is in the revert branch");
    assert.ok(!fs.existsSync(path.join(dir, 'change.txt')), 'the culprit change is reverted');
    assert.ok(!fs.existsSync(path.join(repo, '.git', 'FETCH_HEAD')), 'a fetch ran (FETCH_HEAD exists)');
  });

  test('a revert that removes a whole test file and a test from a surviving file lands through the queue with no one editing its handoff (bw-ksjc AC1)', async () => {
    fs.writeFileSync(path.join(repo, 'old.test.js'), "test('keep me', () => {});\n");
    git(repo, 'add', 'old.test.js');
    git(repo, 'commit', '-q', '-m', 'An older test');
    fs.writeFileSync(path.join(repo, 'old.test.js'), "test('keep me', () => {});\ntest('added by the culprit', () => {});\n");
    fs.writeFileSync(path.join(repo, 'new.test.js'), "test('whole new file', () => {});\n");
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'Add tests (bw-tests)');
    const testsSha = git(repo, 'rev-parse', 'HEAD');
    git(repo, 'push', '-q', 'origin', 'main');
    assert.deepStrictEqual(await gitRevertGit(repo).addedTests?.(testsSha), ['new.test.js', 'added by the culprit']);
    const backend = backendWithRed();
    await backend.setMetadata('bw-red', META_CULPRIT_COMMIT, testsSha);

    await respondToRedMain('revert', revertDeps(backend), [TITLE]);
    const revert = [...backend.all.values()].find((i) => i.metadata?.[META_REVERTS_COMMIT] === testsSha) as Issue;
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "0"'],
    });
    const out = await queue.process([...backend.all.values()].filter((i) => i.id === revert.id));

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    git(repo, 'fetch', '-q', 'origin', 'main');
    assert.strictEqual(git(repo, 'ls-tree', '-r', '--name-only', 'origin/main').includes('new.test.js'), false);
  });

  test('a revert that conflicts leaves no branch and no worktree, and the red-main bead waits', async () => {
    fs.writeFileSync(path.join(repo, 'change.txt'), 'edited since');
    git(repo, 'commit', '-q', '-am', 'Edit the change');
    git(repo, 'push', '-q', 'origin', 'main');
    const backend = backendWithRed();

    await respondToRedMain('revert', revertDeps(backend), [TITLE]);

    assert.strictEqual(git(repo, 'branch', '--list', 'bead/*'), '');
    assert.strictEqual(git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length, 1, 'only the main checkout');
    const red = backend.all.get('bw-red') as Issue;
    assert.ok((red.labels ?? []).includes(LABEL_WAITING));
    assert.strictEqual(red.metadata?.[META_REVERT_BEAD], undefined);
    assert.match(String(red.metadata?.failure_reason), /^revert does not apply cleanly/);
  });
});
