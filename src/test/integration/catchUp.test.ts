import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CatchUpTimer } from '../../dispatch/catchUpTimer';
import { bootstrapLandedRef, catchUpLandedRef, landedRefName, readLandedRef } from '../../dispatch/landedRef';
import { gitQueueGit, runGit } from '../../dispatch/mergeGit';
import { FakeClock } from '../suite/fakeClock';

/** bw-mjzh.3: the catch-up (docs/design/main-authority.md 4.4) over real git. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function configure(dir: string): void {
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
}

function commit(dir: string, file: string, content = file): string {
  fs.writeFileSync(path.join(dir, file), content);
  git(dir, 'add', file);
  git(dir, 'commit', '-q', '-m', `add ${file}`);
  return git(dir, 'rev-parse', 'HEAD');
}

interface Fixture {
  origin: string;
  repo: string;
  other: string;
}

/** An origin with one commit, the working clone (ref bootstrapped), and a second clone that pushes behind its back. */
async function fixture(root: string): Promise<Fixture> {
  const origin = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  const other = path.join(root, 'other');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', repo);
  configure(repo);
  git(repo, 'remote', 'add', 'origin', origin);
  commit(repo, 'root');
  git(repo, 'push', '-q', 'origin', 'main');
  git(root, 'clone', '-q', origin, other);
  configure(other);
  await bootstrapLandedRef(runGit, repo, 'main');
  return { origin, repo, other };
}

/** A bead branch off the ref with one commit adding `file`. */
function beadBranch(repo: string, name: string, file: string): void {
  git(repo, 'branch', name, landedRefName('main'));
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-cu-wt-'));
  try {
    git(repo, 'worktree', 'add', '-q', wt, name);
    configure(wt);
    commit(wt, file);
  } finally {
    git(repo, 'worktree', 'remove', '--force', wt);
  }
}

suite('catch-up (real git)', function () {
  this.timeout(120000);
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-catchup-'));
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  test('catch-up: direct push: a push to origin main between two lands is replayed under the second land, and both squashes reach origin', async () => {
    const { origin, repo, other } = await fixture(root);
    beadBranch(repo, 'bead/bw-a', 'a');
    beadBranch(repo, 'bead/bw-b', 'b');
    const q = gitQueueGit(repo);

    const first = await q.land('bead/bw-a', 'Land a (bw-a)');
    assert.strictEqual(first.ok, true);

    // A direct push to origin main lands between the two lands.
    git(other, 'pull', '-q', '--ff-only', 'origin', 'main');
    commit(other, 'direct');
    git(other, 'push', '-q', 'origin', 'main');

    const second = await q.land('bead/bw-b', 'Land b (bw-b)');

    assert.strictEqual(second.ok, true, JSON.stringify(second));
    const originLog = git(origin, 'log', '--format=%s', 'main').split('\n');
    assert.deepStrictEqual(originLog.slice(0, 3), ['Land b (bw-b)', 'add direct', 'Land a (bw-a)'], 'both squashes sit on origin after the direct push');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), await readLandedRef(runGit, repo, 'main'), 'the ref and origin agree');
    assert.strictEqual(second.ok && second.pushed, true);
    assert.strictEqual(second.ok && second.commit, git(origin, 'rev-parse', 'main'), 'merged_commit is the replayed squash, not the pre-replay sha');
  });

  test('catch-up: diverged: an origin that no longer contains the ref\'s base leaves the ref unchanged and the land fails naming both tips', async () => {
    const { origin, repo, other } = await fixture(root);
    beadBranch(repo, 'bead/bw-a', 'a');
    const q = gitQueueGit(repo);
    const before = (await readLandedRef(runGit, repo, 'main'))!;

    // Origin's history is rewritten: a new root, force-pushed.
    git(other, 'checkout', '-q', '--orphan', 'fresh');
    git(other, 'rm', '-rf', '-q', '.');
    const rewritten = commit(other, 'unrelated');
    git(other, 'push', '-q', '--force', 'origin', 'fresh:main');

    const result = await q.land('bead/bw-a', 'Land a (bw-a)');

    assert.strictEqual(result.ok, false);
    const reason = result.ok ? '' : result.reason;
    assert.ok(reason.includes(before) && reason.includes(rewritten), `reason names both tips: ${reason}`);
    assert.ok(!/^push of .+ failed:/.test(reason), 'not a retried push race');
    assert.strictEqual(await readLandedRef(runGit, repo, 'main'), before, 'the ref is unchanged');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), rewritten, 'origin is untouched');
  });

  test('catch-up: fast-forward: a ref behind origin follows it by compare-and-swap, and level or ahead does nothing', async () => {
    const { repo, other } = await fixture(root);
    assert.deepStrictEqual((await catchUpLandedRef(runGit, repo, 'main')).kind, 'nothing', 'level');
    const pushed = commit(other, 'direct');
    git(other, 'push', '-q', 'origin', 'main');

    const out = await catchUpLandedRef(runGit, repo, 'main');

    assert.strictEqual(out.kind, 'fast-forwarded');
    assert.strictEqual(await readLandedRef(runGit, repo, 'main'), pushed);
    assert.strictEqual((await catchUpLandedRef(runGit, repo, 'main')).kind, 'nothing');
  });

  test('catch-up: replay: a ref with a pending local land is replayed onto origin\'s tip and pushed, reporting how many', async () => {
    const { origin, repo, other } = await fixture(root);
    beadBranch(repo, 'bead/bw-a', 'a');
    git(repo, 'remote', 'set-url', 'origin', path.join(root, 'nowhere.git'));
    const landed = await gitQueueGit(repo).land('bead/bw-a', 'Land a (bw-a)');
    assert.strictEqual(landed.ok && landed.pushPending, true, 'origin unreachable: the land is pending');
    git(repo, 'remote', 'set-url', 'origin', origin);
    commit(other, 'direct');
    git(other, 'push', '-q', 'origin', 'main');

    const out = await catchUpLandedRef(runGit, repo, 'main');

    assert.strictEqual(out.kind, 'replayed');
    assert.strictEqual(out.kind === 'replayed' && out.count, 1);
    assert.deepStrictEqual(git(origin, 'log', '--format=%s', 'main').split('\n').slice(0, 2), ['Land a (bw-a)', 'add direct']);
  });

  test('catch-up: replay conflict: a replayed land that conflicts with origin names its commit and leaves the ref unchanged', async () => {
    const { repo, other } = await fixture(root);
    beadBranch(repo, 'bead/bw-a', 'a');
    git(repo, 'remote', 'set-url', 'origin', path.join(root, 'nowhere.git'));
    await gitQueueGit(repo).land('bead/bw-a', 'Land a (bw-a)');
    git(repo, 'remote', 'set-url', 'origin', path.join(root, 'origin.git'));
    commit(other, 'a', 'a different a');
    git(other, 'push', '-q', 'origin', 'main');
    const before = await readLandedRef(runGit, repo, 'main');

    const out = await catchUpLandedRef(runGit, repo, 'main');

    assert.strictEqual(out.kind, 'conflict');
    assert.ok(out.kind === 'conflict' && out.subject.includes('bw-a'), JSON.stringify(out));
    assert.strictEqual(await readLandedRef(runGit, repo, 'main'), before);
  });
});

suite('catch-up: timer', () => {
  test('catch-up: timer: with live sessions, exactly one catch-up per catchUpMinutes interval; a store change adds none; no live session, none', async () => {
    const clock = new FakeClock();
    let live = true;
    let calls = 0;
    const timer = new CatchUpTimer({ minutes: () => 5, live: () => live, catchUp: async () => void calls++, clock });
    timer.start();

    await clock.advance(4 * 60_000);
    assert.strictEqual(calls, 0, 'not yet');
    timer.storeChanged(); // a store change is not a trigger
    await clock.advance(60_000);
    assert.strictEqual(calls, 1, 'one at the interval');
    await clock.advance(5 * 60_000);
    assert.strictEqual(calls, 2, 'one per interval');

    live = false;
    await clock.advance(15 * 60_000);
    assert.strictEqual(calls, 2, 'no live session: none');

    timer.dispose();
    live = true;
    await clock.advance(15 * 60_000);
    assert.strictEqual(calls, 2, 'disposed: none');
  });

  test('catch-up: timer: 0 minutes is off, and a slow catch-up is never overlapped', async () => {
    const clock = new FakeClock();
    let calls = 0;
    const off = new CatchUpTimer({ minutes: () => 0, live: () => true, catchUp: async () => void calls++, clock });
    off.start();
    await clock.advance(60 * 60_000);
    assert.strictEqual(calls, 0);
    off.dispose();

    let release: () => void = () => undefined;
    let started = 0;
    const slow = new CatchUpTimer({
      minutes: () => 1,
      live: () => true,
      catchUp: () => {
        started++;
        return new Promise<void>((r) => (release = r));
      },
      clock,
    });
    slow.start();
    await clock.advance(3 * 60_000);
    assert.strictEqual(started, 1, 'ticks during a running catch-up are skipped');
    release();
    slow.dispose();
  });
});
