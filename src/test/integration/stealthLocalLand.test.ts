import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { META_MERGED_COMMIT } from '../../dispatch/conventions';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import type { PrHost } from '../../dispatch/prLanding';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/** Stealth's local land over real git (bw-perw): squash onto the local target branch, push nothing, no gh. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
}

suite('stealth local land (real git, no gh)', function () {
  this.timeout(180000);
  let root: string;
  let origin: string;
  let repo: string;
  let wt: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-local-land-'));
    origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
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
    wt = path.join(repo, '.beads', 'worktrees', 'bw-a');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-a', wt, 'main');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
    git(wt, 'add', 'a.txt');
    git(wt, 'commit', '-q', '-m', 'add a.txt (bw-a)');
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  /** A host that fails the test if the queue touches it: a local land needs no gh and no GitHub remote. */
  const noHost: PrHost = {
    preflight: async () => assert.fail('a local land must not preflight gh'),
    find: async () => assert.fail('a local land must not look for a pull request'),
    create: async () => assert.fail('a local land must not open a pull request'),
    state: async () => assert.fail('a local land must not read a pull request'),
  };
  const queueFor = (backend: ReturnType<typeof memoryBackend>) =>
    new MergeQueue({
      backend,
      git: gitQueueGit(repo, undefined, undefined, undefined, undefined, () => true),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
      pullRequests: { stealth: () => true, local: () => true, host: noHost, base: 'main' },
    });
  const originRefs = () => git(origin, 'for-each-ref', '--format=%(refname) %(objectname)');

  test('AC2: squashes onto local main with the bead id stripped, pushes nothing and closes with merged_commit set', async () => {
    const refsBefore = originRefs();
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    const tip = git(repo, 'rev-parse', 'main');
    assert.strictEqual(git(repo, 'rev-list', '--count', 'main'), '2', 'one squash commit on local main');
    assert.strictEqual(git(repo, 'log', '-1', '--format=%s', 'main'), 'Title of', 'no bead id in the subject');
    assert.ok(!/bw-/.test(git(repo, 'log', '-1', '--format=%B', 'main')), 'no bead id in the commit');
    assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'a', 'the checkout carries the change');
    assert.strictEqual(originRefs(), refsBefore, 'nothing pushed: origin has exactly the refs it had');
    assert.strictEqual(backend.all.get('bw-a')?.status, 'closed');
    assert.strictEqual(backend.all.get('bw-a')?.metadata?.[META_MERGED_COMMIT], tip, 'merged_commit is the squash');
  });

  test('AC4: a dirty main checkout refuses with a reason and moves nothing', async () => {
    fs.writeFileSync(path.join(repo, 'root'), 'edited');
    const mainBefore = git(repo, 'rev-parse', 'main');
    const refsBefore = originRefs();
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'returned', JSON.stringify(out[0]));
    assert.match((out[0] as { reason: string }).reason, /uncommitted changes/);
    assert.strictEqual(git(repo, 'rev-parse', 'main'), mainBefore, 'local main did not move');
    assert.strictEqual(fs.readFileSync(path.join(repo, 'root'), 'utf8'), 'edited', "the user's edit is untouched");
    assert.strictEqual(originRefs(), refsBefore);
    assert.notStrictEqual(backend.all.get('bw-a')?.status, 'closed');
  });

  test('AC4: a target checked out in another worktree refuses with a reason and moves nothing', async () => {
    git(repo, 'checkout', '-q', '-b', 'scratch');
    const other = path.join(root, 'other');
    git(repo, 'worktree', 'add', '-q', other, 'main');
    const mainBefore = git(repo, 'rev-parse', 'main');
    const refsBefore = originRefs();
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'returned', JSON.stringify(out[0]));
    assert.ok((out[0] as { reason: string }).reason.includes(other.replace(/\\/g, '/')) || (out[0] as { reason: string }).reason.includes(other), (out[0] as { reason: string }).reason);
    assert.strictEqual(git(repo, 'rev-parse', 'main'), mainBefore);
    assert.strictEqual(originRefs(), refsBefore);
    assert.notStrictEqual(backend.all.get('bw-a')?.status, 'closed');
  });

  /** bw-unfa: a commit on local main that origin and refs/beadweaver/main do not have (an earlier local land). */
  const landLocalOnlyCommit = () => {
    fs.writeFileSync(path.join(repo, 'earlier.txt'), 'earlier');
    git(repo, 'add', 'earlier.txt');
    git(repo, 'commit', '-q', '-m', 'earlier local land');
  };
  const pinned = (commands: string[]) => (backend: ReturnType<typeof memoryBackend>) =>
    new MergeQueue({
      backend,
      git: gitQueueGit(repo, undefined, undefined, undefined, undefined, () => true),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path), { baseRef: 'refs/heads/main' }),
      commands,
      pullRequests: { stealth: () => true, local: () => true, host: noHost, base: 'main' },
    });

  test('bw-unfa AC1/AC5: a bead that lacks an earlier local land verifies on the local tip, lands, and its tree is the verified one', async () => {
    landLocalOnlyCommit();
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const out = await pinned(['node -e "process.exit(0)"'])(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    assert.strictEqual(git(repo, 'rev-list', '--count', 'main'), '3');
    assert.ok(fs.existsSync(path.join(repo, 'earlier.txt')) && fs.existsSync(path.join(repo, 'a.txt')));
  });

  test('bw-unfa AC2/AC3/AC5: the target moving between verify and landing re-verifies on the new tip and lands once, never an unverified commit', async () => {
    const script = path.join(root, 'move-once.js');
    const marker = path.join(root, 'ran');
    fs.writeFileSync(
      script,
      `const fs=require('fs'),cp=require('child_process');const n=fs.existsSync(${JSON.stringify(marker)})?+fs.readFileSync(${JSON.stringify(marker)},'utf8'):0;` +
        `fs.writeFileSync(${JSON.stringify(marker)},String(n+1));` +
        `if(n===0){cp.execFileSync('git',['-C',${JSON.stringify(repo)},'commit','--allow-empty','-q','-m','moved'])}`,
    );
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const out = await pinned([`node "${script}"`])(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    assert.strictEqual(fs.readFileSync(marker, 'utf8'), '2', `verify ran again on the moved tip; log: ${git(repo, 'log', '--format=%s', 'main')}`);
    assert.strictEqual(git(repo, 'log', '-2', '--format=%s', 'main').split('\n')[1], 'moved', 'the squash sits on the moved tip');
    assert.strictEqual(git(repo, 'rev-list', '--count', 'main'), '3', 'exactly one squash landed');
  });

  test('bw-unfa AC4: the post-land message tells a moved base from verify and landing using different bases', async () => {
    const commitOn = (parent: string) => git(repo, 'commit-tree', `${parent}^{tree}`, '-p', parent, '-m', 'squash');
    const first = git(repo, 'rev-parse', 'main');

    const pinnedWs = gitVerifyWorkspace(wt, { baseRef: 'refs/heads/main' });
    await pinnedWs.prepare!();
    landLocalOnlyCommit();
    const moved = await pinnedWs.checkLanded!(commitOn(git(repo, 'rev-parse', 'main')));
    assert.ok(!moved.ok && /the base moved since verify/.test(moved.detail) && !/different bases/.test(moved.detail), JSON.stringify(moved));
    await pinnedWs.dispose!();

    const unpinned = gitVerifyWorkspace(wt);
    await unpinned.prepare!();
    const different = await unpinned.checkLanded!(commitOn(git(repo, 'rev-parse', 'main')));
    assert.ok(!different.ok && /verify and landing used different bases/.test(different.detail) && !/moved since/.test(different.detail), JSON.stringify(different));
    await unpinned.dispose!();
    assert.notStrictEqual(first, git(repo, 'rev-parse', 'main'));
  });

  test('AC4: a conflicting squash leaves the checkout and main exactly as they were', async () => {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'different');
    git(repo, 'add', 'a.txt');
    git(repo, 'commit', '-q', '-m', 'add a.txt elsewhere');
    const mainBefore = git(repo, 'rev-parse', 'main');
    const backend = memoryBackend([queuedBead('bw-a', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
    assert.strictEqual(git(repo, 'rev-parse', 'main'), mainBefore);
    assert.strictEqual(git(repo, 'status', '--porcelain'), '', 'checkout clean again');
  });
});
