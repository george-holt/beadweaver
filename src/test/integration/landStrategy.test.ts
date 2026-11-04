import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { CleanupTerminalError, META_BRANCH_COMMIT_COUNT, META_FIRST_COMMIT_AT, META_MERGED_COMMIT, META_PUSH_PENDING } from '../../dispatch/conventions';
import { gitQueueGit, runGit } from '../../dispatch/mergeGit';
import { MergeQueue, QueueGit } from '../../dispatch/mergeQueue';
import type { LandStrategy } from '../../settings/settingsLayers';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * bw-mjzh.7 (docs/design/main-authority.md 4.9, R11): the `landStrategy` setting. The requirement matrix -- dirty main, no
 * origin, unreachable origin, a race, a direct push, a terminal cleanup -- runs once per strategy from this one
 * parameterised suite, and one more test lands a bead as `squash`, flips the setting, lands the next as `merge`, and checks
 * that everything outside the land step answers correctly for both. Real git, real bare origin.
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
const isAncestor = (cwd: string, a: string, b: string): boolean => {
  try {
    git(cwd, 'merge-base', '--is-ancestor', a, b);
    return true;
  } catch {
    return false;
  }
};

for (const strategy of ['squash', 'merge'] as const) {
  defineSuite(strategy);
}
defineFlip();

/** One bead branch of `commits` commits (the first dated `firstDate`, when given) cut from main in `repo`. */
function fixture(root: string) {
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

  function bead(repo: string, id: string, file: string, content: string, push: boolean, firstDate?: string, extraCommit = false): string {
    const wt = path.join(repo, '.beads', 'worktrees', id);
    git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
    fs.writeFileSync(path.join(wt, file), content);
    git(wt, 'add', file);
    const dated = firstDate === undefined ? process.env : { ...process.env, GIT_AUTHOR_DATE: firstDate, GIT_COMMITTER_DATE: firstDate };
    execFileSync('git', ['commit', '-q', '-m', `change ${file}`], { cwd: wt, env: { ...dated, GIT_EDITOR: 'true' } });
    if (extraCommit) {
      fs.writeFileSync(path.join(wt, `${file}.more`), content);
      git(wt, 'add', `${file}.more`);
      git(wt, 'commit', '-q', '-m', `more of ${file}`);
    }
    if (push) {
      git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
    }
    return wt;
  }

  return { setUpRepo, bead };
}

function queueOver(git_: QueueGit, backend: ReturnType<typeof memoryBackend>): MergeQueue {
  return new MergeQueue({
    backend,
    git: git_,
    workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
    commands: PASS,
  });
}

/** What distinguishes the strategies on the ref, asserted in every row: one commit with one parent, or a merge commit over the branch's tip. */
function assertShape(strategy: LandStrategy, repo: string, landed: string, branchTip: string): void {
  const parents = git(repo, 'rev-list', '--parents', '-n', '1', landed).split(' ').length - 1;
  if (strategy === 'merge') {
    assert.strictEqual(parents, 2, 'merge: the land is a merge commit');
    assert.ok(isAncestor(repo, branchTip, landed), 'merge: the tested branch tip is an ancestor of main');
  } else {
    assert.strictEqual(parents, 1, 'squash: the land is one commit');
    assert.ok(!isAncestor(repo, branchTip, landed), 'squash: the branch tip is never on main');
  }
}

function defineSuite(strategy: LandStrategy): void {
  suite(`landStrategy matrix: ${strategy} (bw-mjzh.7, R11)`, function () {
    this.timeout(180000);
    let root: string;
    const gitFor = (repo: string, runner = runGit): QueueGit => gitQueueGit(repo, 'main', undefined, runner === runGit ? undefined : runner, () => strategy);

    setup(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landstrat-'));
    });
    teardown(() => removeTree(root));

    test(`landStrategy ${strategy}: dirty main -- an uncommitted change to a file the land touches is left alone; the ref and origin main are at the land`, async () => {
      const { setUpRepo, bead } = fixture(root);
      const { origin, repo } = setUpRepo(true);
      const wt = bead(repo, 'bw-d', 'shared.txt', 'base\nfrom the bead\n', true);
      const tip = git(wt, 'rev-parse', 'HEAD');
      fs.writeFileSync(path.join(repo, 'shared.txt'), 'base\nmy own uncommitted edit\n');
      const mainBefore = git(repo, 'rev-parse', 'main');
      const backend = memoryBackend([queuedBead('bw-d', wt)]);

      const out = await queueOver(gitFor(repo), backend).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.strictEqual((out[0] as { warning?: string }).warning, undefined);
      const landed = git(repo, 'rev-parse', 'refs/beadweaver/main');
      assert.strictEqual(backend.all.get('bw-d')?.metadata?.[META_MERGED_COMMIT], landed);
      assert.strictEqual(git(origin, 'rev-parse', 'main'), landed);
      assert.strictEqual(git(repo, 'rev-parse', 'main'), mainBefore, 'local main did not move');
      assert.strictEqual(fs.readFileSync(path.join(repo, 'shared.txt'), 'utf8'), 'base\nmy own uncommitted edit\n');
      assert.strictEqual(git(repo, 'show', `${landed}:shared.txt`), 'base\nfrom the bead');
      assertShape(strategy, repo, landed, tip);
    });

    test(`landStrategy ${strategy}: no origin -- the ref is seeded from local main, the land and cleanup work, and no push is attempted`, async () => {
      const { setUpRepo, bead } = fixture(root);
      const { repo } = setUpRepo(false);
      const wt = bead(repo, 'bw-n', 'n.txt', 'n', false);
      const tip = git(wt, 'rev-parse', 'HEAD');
      const backend = memoryBackend([queuedBead('bw-n', wt)]);

      const out = await queueOver(gitFor(repo), backend).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      const landed = git(repo, 'rev-parse', 'refs/beadweaver/main');
      assert.strictEqual(backend.all.get('bw-n')?.metadata?.[META_MERGED_COMMIT], landed);
      assert.ok(!backend.all.get('bw-n')?.metadata?.[META_PUSH_PENDING]);
      assert.strictEqual(git(repo, 'remote'), '');
      assert.strictEqual(git(repo, 'branch', '--list', 'bead/bw-n'), '', 'cleanup ran');
      assert.ok(!fs.existsSync(wt), 'worktree removed');
      assertShape(strategy, repo, landed, tip);
    });

    test(`landStrategy ${strategy}: origin unreachable -- the bead closes with push_pending, its cleanup waits, and the next land pushes both`, async () => {
      const { setUpRepo, bead } = fixture(root);
      const { origin, repo } = setUpRepo(true);
      const wtA = bead(repo, 'bw-a', 'a.txt', 'a', true);
      const wtB = bead(repo, 'bw-b', 'b.txt', 'b', true);
      await gitFor(repo).isOnMain(git(repo, 'rev-parse', 'HEAD'));
      git(repo, 'remote', 'set-url', 'origin', path.join(root, 'nowhere.git'));
      const backend = memoryBackend([queuedBead('bw-a', wtA), queuedBead('bw-b', wtB)]);
      const queue = queueOver(gitFor(repo), backend);

      const first = await queue.process([backend.all.get('bw-a') as Issue]);

      assert.strictEqual(first[0].kind, 'merged', JSON.stringify(first[0]));
      const landedA = git(repo, 'rev-parse', 'refs/beadweaver/main');
      const a = backend.all.get('bw-a') as Issue;
      assert.strictEqual(a.status, 'closed');
      assert.strictEqual(a.metadata?.[META_MERGED_COMMIT], landedA);
      assert.strictEqual(a.metadata?.[META_PUSH_PENDING], landedA);
      assert.notStrictEqual(git(origin, 'rev-parse', 'main'), landedA);
      assert.notStrictEqual(git(repo, 'branch', '--list', 'bead/bw-a'), '', 'cleanup of its branch waits');

      git(repo, 'remote', 'set-url', 'origin', origin);
      const second = await queue.process([backend.all.get('bw-b') as Issue]);

      assert.strictEqual(second[0].kind, 'merged', JSON.stringify(second[0]));
      const landedB = git(repo, 'rev-parse', 'refs/beadweaver/main');
      assert.strictEqual(git(origin, 'rev-parse', 'main'), landedB, 'the push carried both lands');
      assert.ok(isAncestor(origin, landedA, landedB));
      assert.ok(!(backend.all.get('bw-a') as Issue).metadata?.[META_PUSH_PENDING], 'the flag is cleared');
      assert.strictEqual(git(repo, 'branch', '--list', 'bead/bw-a'), '', 'and its branch is cleaned up now');
    });

    test(`landStrategy ${strategy}: race -- two lands on one clone: one compare-and-swap fails and retries, and both lands end on the ref`, async () => {
      const { setUpRepo, bead } = fixture(root);
      const { origin, repo } = setUpRepo(true);
      bead(repo, 'bw-x', 'x.txt', 'x', false);
      bead(repo, 'bw-y', 'y.txt', 'y', false);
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
      await gitFor(repo).isOnMain(git(repo, 'rev-parse', 'HEAD'));
      const slowLand = gitFor(repo, slow).land('bead/bw-x', 'x');
      await reachedSwap;
      const quick = await gitFor(repo).land('bead/bw-y', 'y');
      assert.ok(quick.ok, JSON.stringify(quick));
      release();
      const raced = await slowLand;

      assert.ok(raced.ok, JSON.stringify(raced));
      assert.strictEqual(swaps, 2, 'the first land swapped twice: one lost, one won');
      const tip = git(repo, 'rev-parse', 'refs/beadweaver/main');
      assert.ok(isAncestor(repo, quick.commit, tip));
      assert.ok(isAncestor(repo, raced.commit, tip));
      assert.strictEqual(git(repo, 'show', `${tip}:x.txt`), 'x');
      assert.strictEqual(git(repo, 'show', `${tip}:y.txt`), 'y');
      assert.strictEqual(git(origin, 'rev-parse', 'main'), tip, 'origin has both');
    });

    test(`landStrategy ${strategy}: direct push -- a push to origin main between two lands is caught up under the second land, and both lands reach origin`, async () => {
      const { setUpRepo, bead } = fixture(root);
      const { origin, repo } = setUpRepo(true);
      bead(repo, 'bw-a', 'a.txt', 'a', false);
      bead(repo, 'bw-b', 'b.txt', 'b', false);
      const q = gitFor(repo);
      const first = await q.land('bead/bw-a', 'Land a (bw-a)');
      assert.ok(first.ok, JSON.stringify(first));

      const other = path.join(root, 'other');
      git(root, 'clone', '-q', origin, other);
      git(other, 'config', 'user.name', 'T');
      git(other, 'config', 'user.email', 't@example.com');
      git(other, 'config', 'commit.gpgsign', 'false');
      fs.writeFileSync(path.join(other, 'direct.txt'), 'direct');
      git(other, 'add', '.');
      git(other, 'commit', '-q', '-m', 'add direct');
      git(other, 'push', '-q', 'origin', 'main');

      const second = await q.land('bead/bw-b', 'Land b (bw-b)');

      assert.ok(second.ok, JSON.stringify(second));
      const tip = git(origin, 'rev-parse', 'main');
      assert.strictEqual(tip, git(repo, 'rev-parse', 'refs/beadweaver/main'), 'the ref and origin agree');
      assert.strictEqual(git(origin, 'show', `${tip}:direct.txt`), 'direct');
      assert.strictEqual(git(origin, 'show', `${tip}:a.txt`), 'a');
      assert.strictEqual(git(origin, 'show', `${tip}:b.txt`), 'b');
      assert.ok(second.ok && isAncestor(origin, second.commit, tip), "the land's recorded commit is on origin's main");
      assert.ok(first.ok && (strategy === 'merge' ? isAncestor(origin, first.commit, tip) : git(origin, 'log', '--format=%s', 'main').includes('Land a (bw-a)')), 'the first land is on origin too');
      if (strategy === 'merge') {
        assert.ok(isAncestor(origin, git(repo, 'rev-parse', 'bead/bw-b'), tip), "the bead's own commits were not rewritten by the catch-up");
      }
    });

    test(`landStrategy ${strategy}: cleanup terminal -- an origin tip no copy of this bead ever held, with no local branch left, is terminal and nothing is deleted`, async () => {
      const { setUpRepo, bead } = fixture(root);
      const { origin, repo } = setUpRepo(true);
      const wt = bead(repo, 'bw-t', 't.txt', 't', true);
      git(repo, 'worktree', 'remove', '--force', wt);
      git(repo, 'branch', '-D', 'bead/bw-t');
      const other = path.join(root, 'other');
      git(root, 'clone', '-q', '-b', 'bead/bw-t', origin, other);
      git(other, 'config', 'user.name', 'T');
      git(other, 'config', 'user.email', 't@example.com');
      git(other, 'config', 'commit.gpgsign', 'false');
      fs.writeFileSync(path.join(other, 'theirs.txt'), 'someone else');
      git(other, 'add', '.');
      git(other, 'commit', '-q', '-m', 'someone else pushed');
      git(other, 'push', '-q', 'origin', 'bead/bw-t');
      const originTip = git(origin, 'rev-parse', 'bead/bw-t');

      await assert.rejects(() => gitFor(repo).removeBranch('bead/bw-t'), (e: unknown) => e instanceof CleanupTerminalError);
      assert.strictEqual(git(origin, 'rev-parse', 'bead/bw-t'), originTip, "origin's branch is untouched");
    });
  });
}

function defineFlip(): void {
  suite('landStrategy: flip (bw-mjzh.7, R11)', function () {
    this.timeout(180000);
    let root: string;
    setup(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landflip-'));
    });
    teardown(() => removeTree(root));

    test('landStrategy: flip -- bead A lands as squash, the setting flips, bead B lands as merge; isOnMain, cleanup, self-heal by subject and lead time answer for both', async () => {
      const { setUpRepo, bead } = fixture(root);
      const { origin, repo } = setUpRepo(true);
      const wtA = bead(repo, 'bw-a', 'a.txt', 'a', true, '2019-03-04T05:06:07Z');
      const wtB = bead(repo, 'bw-b', 'b.txt', 'b', true, '2020-01-02T03:04:05Z', true);
      const tipA = git(wtA, 'rev-parse', 'HEAD');
      const tipB = git(wtB, 'rev-parse', 'HEAD');
      let strategy: LandStrategy = 'squash';
      const real = gitQueueGit(repo, 'main', undefined, undefined, () => strategy);
      let originReads = 0;
      const counted: QueueGit = { ...real, originBranch: (b) => ((originReads += 1), real.originBranch(b)) };
      const backend = memoryBackend([queuedBead('bw-a', wtA), queuedBead('bw-b', wtB)]);
      const queue = queueOver(counted, backend);

      const a = await queue.process([backend.all.get('bw-a') as Issue]);
      assert.strictEqual(a[0].kind, 'merged', JSON.stringify(a[0]));
      assert.strictEqual(originReads, 1, 'squash: step 0 reads origin once per land');

      strategy = 'merge'; // the setting flips between beads, with no migration
      const b = await queue.process([backend.all.get('bw-b') as Issue]);
      assert.strictEqual(b[0].kind, 'merged', JSON.stringify(b[0]));
      assert.strictEqual(originReads, 1, 'merge: step 0 does not read origin');

      const mergedA = String(backend.all.get('bw-a')?.metadata?.[META_MERGED_COMMIT]);
      const mergedB = String(backend.all.get('bw-b')?.metadata?.[META_MERGED_COMMIT]);
      assertShape('squash', repo, mergedA, tipA);
      assertShape('merge', repo, mergedB, tipB);
      assert.strictEqual(git(origin, 'rev-parse', 'main'), mergedB);

      // isOnMain answers for both, through the one question, with no look at history shape
      assert.strictEqual(await real.isOnMain(mergedA), true);
      assert.strictEqual(await real.isOnMain(mergedB), true);
      assert.strictEqual(await real.isOnMain('0'.repeat(40)), false);

      // cleanup: branches (local and origin), worktrees
      for (const id of ['bw-a', 'bw-b']) {
        assert.strictEqual(git(repo, 'branch', '--list', `bead/${id}`), '', `${id}: local branch deleted`);
        assert.strictEqual(git(origin, 'branch', '--list', `bead/${id}`), '', `${id}: origin branch deleted`);
        assert.ok(!fs.existsSync(path.join(repo, '.beads', 'worktrees', id)), `${id}: worktree removed`);
        assert.strictEqual(backend.all.get(id)?.status, 'closed');
      }

      // self-heal by subject: the same first line finds each land, whichever strategy made it
      assert.deepStrictEqual(await real.findCommitsByMessage('Title of bw-a (bw-a)'), [mergedA]);
      assert.deepStrictEqual(await real.findCommitsByMessage('Title of bw-b (bw-b)'), [mergedB]);

      // lead time and commit count: A off the branch (squash), B off the merge's second parent
      const metaA = backend.all.get('bw-a')?.metadata ?? {};
      const metaB = backend.all.get('bw-b')?.metadata ?? {};
      assert.strictEqual(new Date(String(metaA[META_FIRST_COMMIT_AT])).toISOString(), '2019-03-04T05:06:07.000Z');
      assert.strictEqual(metaA[META_BRANCH_COMMIT_COUNT], '1');
      assert.strictEqual(new Date(String(metaB[META_FIRST_COMMIT_AT])).toISOString(), '2020-01-02T03:04:05.000Z');
      assert.strictEqual(
        metaB[META_BRANCH_COMMIT_COUNT],
        git(repo, 'rev-list', '--count', `${mergedB}^1..${mergedB}^2`),
        "B's count is the merge's second-parent side",
      );
    });
  });
}
