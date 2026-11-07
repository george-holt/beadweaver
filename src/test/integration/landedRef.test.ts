import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { bootstrapLandedRef, GitRunner, landedRefName, readLandedRef, updateLandedRef } from '../../dispatch/landedRef';
import { gitQueueGit, runGit } from '../../dispatch/mergeGit';

/** bw-mjzh.1: the integration ref (docs/design/main-authority.md 4.1, 4.2) over real git. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function initRepo(dir: string): void {
  git(path.dirname(dir), 'init', '-q', '-b', 'main', dir);
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
}

function commit(dir: string, file: string): string {
  fs.writeFileSync(path.join(dir, file), file);
  git(dir, 'add', file);
  git(dir, 'commit', '-q', '-m', `add ${file}`);
  return git(dir, 'rev-parse', 'HEAD');
}

const noNetwork: GitRunner = async (cwd, args) => {
  if (args[0] === 'fetch' || args[0] === 'ls-remote') {
    throw new Error(`a read touched the network: git ${args.join(' ')}`);
  }
  return runGit(cwd, args);
};

suite('landedRef (real git)', function () {
  this.timeout(60000);
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landed-'));
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  test('landedRef AC1: bootstrap creates refs/beadweaver/main at origin/main when an origin exists, even if local main lags', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    initRepo(repo);
    git(repo, 'remote', 'add', 'origin', origin);
    commit(repo, 'one');
    git(repo, 'push', '-q', 'origin', 'main');
    const two = commit(repo, 'two');
    git(repo, 'push', '-q', 'origin', 'main');
    git(repo, 'reset', '-q', '--hard', 'HEAD~1'); // local main lags origin

    const out = await bootstrapLandedRef(runGit, repo, 'main');

    assert.deepStrictEqual({ created: out.created, source: out.source, sha: out.sha }, { created: true, source: 'origin', sha: two });
    assert.strictEqual(git(repo, 'rev-parse', landedRefName('main')), two);
    assert.strictEqual(git(repo, 'branch', '--list', 'beadweaver*'), '', 'not a branch');
  });

  test('landedRef AC1: bootstrap creates the ref at local main when there is no origin, and leaves an existing ref alone without fetching', async () => {
    const repo = path.join(root, 'repo');
    initRepo(repo);
    const one = commit(repo, 'one');

    const first = await bootstrapLandedRef(noNetwork, repo, 'main');
    assert.deepStrictEqual({ created: first.created, source: first.source, sha: first.sha }, { created: true, source: 'local', sha: one });

    commit(repo, 'two'); // local main moves on; the ref does not follow a read
    const again = await bootstrapLandedRef(noNetwork, repo, 'main');
    assert.deepStrictEqual({ created: again.created, sha: again.sha }, { created: false, sha: one });
  });

  test('landedRef AC1: a compare-and-swap with a stale expected value fails and leaves the ref unchanged', async () => {
    const repo = path.join(root, 'repo');
    initRepo(repo);
    const one = commit(repo, 'one');
    const two = commit(repo, 'two');
    const three = commit(repo, 'three');
    await bootstrapLandedRef(runGit, repo, 'main');
    assert.strictEqual(await readLandedRef(runGit, repo, 'main'), three);

    const stale = await updateLandedRef(runGit, repo, 'main', two, one);
    assert.deepStrictEqual(stale, { ok: false, current: three });
    assert.strictEqual(await readLandedRef(runGit, repo, 'main'), three, 'unchanged');

    assert.deepStrictEqual(await updateLandedRef(runGit, repo, 'main', two, three), { ok: true });
    assert.strictEqual(await readLandedRef(runGit, repo, 'main'), two);
  });
});

suite('QueueGit reads (bw-mjzh.1 R2: no fetch, no ls-remote)', function () {
  this.timeout(60000);
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landed-reads-'));
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  test('QueueGit reads: isOnMain, mainSha, branchMergedTip, findCommitsByMessage and branchStats answer from the ref with a runner that throws on fetch and ls-remote', async () => {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    initRepo(repo);
    git(repo, 'remote', 'add', 'origin', origin);
    commit(repo, 'root');
    git(repo, 'push', '-q', 'origin', 'main');
    const landed = commit(repo, 'landed');
    git(repo, 'push', '-q', 'origin', 'main');
    git(repo, 'branch', 'bead/bw-merged'); // tip is on main
    git(repo, 'checkout', '-q', '-b', 'bead/bw-own');
    commit(repo, 'own');
    git(repo, 'checkout', '-q', 'main');
    await bootstrapLandedRef(runGit, repo, 'main'); // the one fetch, before the reads
    // Origin moves on after bootstrap: a read that fetched would see it, a read of the ref must not.
    const other = path.join(root, 'other');
    git(root, 'clone', '-q', origin, other);
    git(other, 'config', 'user.name', 'T');
    git(other, 'config', 'user.email', 't@example.com');
    git(other, 'config', 'commit.gpgsign', 'false');
    const ahead = commit(other, 'ahead');
    git(other, 'push', '-q', 'origin', 'main');

    const q = gitQueueGit(repo, 'main', undefined, noNetwork);

    assert.strictEqual(await q.isOnMain(landed), true);
    assert.strictEqual(await q.isOnMain(ahead), false, 'origin is ahead of the ref and a read does not look');
    assert.strictEqual(await q.mainSha(), landed);
    assert.strictEqual(await q.branchMergedTip('bead/bw-merged'), landed);
    assert.strictEqual(await q.branchMergedTip('bead/bw-own'), undefined);
    assert.deepStrictEqual(await q.findCommitsByMessage('add landed'), [landed]);
    const stats = await q.branchStats('bead/bw-own');
    assert.strictEqual(stats?.commitCount, 1);
  });

  test('bw-ygrr AC1: a pass checking N beads resolves the landed ref once, not N times, with unchanged results', async function () {
    this.timeout(180000);
    const repo = path.join(root, 'repo');
    initRepo(repo);
    commit(repo, 'root');
    git(repo, 'branch', 'bead/bw-a');
    git(repo, 'checkout', '-q', '-b', 'bead/bw-own');
    const own = commit(repo, 'own');
    git(repo, 'checkout', '-q', 'main');
    const landed = git(repo, 'rev-parse', 'HEAD');
    const branches = ['bead/bw-a', 'bead/bw-own', 'bead/bw-a', 'bead/bw-own'];
    await bootstrapLandedRef(runGit, repo, 'main');

    let resolutions = 0;
    const counting: GitRunner = async (cwd, args) => {
      if (args[0] === 'rev-parse' && args.some((a) => a.startsWith(landedRefName('main')))) {
        resolutions++;
      }
      return runGit(cwd, args);
    };
    const q = gitQueueGit(repo, 'main', undefined, counting);

    const unshared = [];
    for (const b of branches) {
      unshared.push(await q.branchMergedTip(b));
    }
    assert.strictEqual(resolutions, branches.length, 'without a pass, every check resolves the ref (the baseline)');

    resolutions = 0;
    const pass = {};
    const shared = [];
    for (const b of branches) {
      shared.push(await q.branchMergedTip(b, pass));
    }

    assert.strictEqual(resolutions, 1, 'one resolution for the whole pass');
    assert.deepStrictEqual(shared, unshared);
    assert.deepStrictEqual(shared.slice(0, 2), [landed, undefined]);
    assert.notStrictEqual(own, landed);

    // isOnMain (a bead with a recorded merged_commit, and cleanupFacts) shares the same memo
    resolutions = 0;
    const onMainPass = {};
    const onMain = [];
    for (const c of [landed, own, landed, own]) {
      onMain.push(await q.isOnMain(c, onMainPass));
    }
    assert.strictEqual(resolutions, 1, 'isOnMain: one resolution for the whole pass');
    assert.deepStrictEqual(onMain, [true, false, true, false]);
  });
});
