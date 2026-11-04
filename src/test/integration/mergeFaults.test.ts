/**
 * Merge path failures (bw-jztx.11): fault injection against the real git adapters.
 *
 * Each case injects one fault at one step of `gitQueueGit.land` (and the landing steps of
 * `pushPrBranch` and `gitBatchGit.landChain`) in a sealed temp repo plus bare origin, then asserts the
 * recovery rule on whatever state the fault left behind:
 *
 *   - the integration ref and origin main are exactly where they were, or exactly one complete squash commit on top (a land never moves the main checkout's own main);
 *     never a half-built squash (no MERGE_HEAD / SQUASH_MSG / unmerged paths in the main checkout);
 *   - the land did not report success when it failed, so the queue stamps no merged_commit and closes nothing;
 *   - the error names the step that failed;
 *   - no temp folder (`bw-land-*`, `bw-batch-*`) and no extra worktree is left behind;
 *   - the bead branch is untouched;
 *   - a land that stands on the ref but could not be pushed reports pushPending, and a later push carries it.
 *
 * A "full disk" or "killed git" is simulated by the hook that would print that error and exit non-zero (a real
 * full disk cannot be produced portably, and must never be produced on the machine running the suite). The
 * hooks run at the exact point the real failure would: pre-commit for a commit that cannot write, pre-push for
 * a client killed mid-push, pre-receive for a remote that cannot write the pack.
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitBatchGit, gitQueueGit } from '../../dispatch/mergeGit';

const MESSAGE = 'Squash bw-fault (bw-fault)';
const BRANCH = 'bead/bw-fault';

let realTmp: string;
let sealedTmp: string; // os.tmpdir() while a case runs, so a leaked bw-land-* folder is attributable to it
let repo: string;
let origin: string;
const saved: Record<string, string | undefined> = {};

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** git writes object files read-only; on Windows rmSync (even with force) fails EPERM on them. */
function removeTree(root: string): void {
  if (!fs.existsSync(root)) {
    return;
  }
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
  clear(root);
  fs.rmSync(root, { recursive: true, force: true });
}

function writeHook(gitDir: string, name: string, body: string): void {
  const dir = path.join(gitDir, 'hooks');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(file, 0o755);
}

interface Before {
  base: string;
  originMain: string;
  branchTip: string;
}

function setupRepo(): Before {
  sealedTmp = fs.mkdtempSync(path.join(realTmp, 'bw-faults-'));
  for (const key of ['TEMP', 'TMP', 'TMPDIR']) {
    saved[key] = process.env[key];
    process.env[key] = sealedTmp;
  }
  repo = fs.mkdtempSync(path.join(sealedTmp, 'repo-'));
  origin = fs.mkdtempSync(path.join(sealedTmp, 'origin-'));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'T');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'root'), 'root');
  git(repo, 'add', 'root');
  git(repo, 'commit', '-q', '-m', 'root');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'checkout', '-q', '-b', BRANCH);
  fs.writeFileSync(path.join(repo, 'feature'), 'feature');
  git(repo, 'add', 'feature');
  git(repo, 'commit', '-q', '-m', 'feature');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'update-ref', 'refs/beadweaver/main', git(repo, 'rev-parse', 'main')); // the integration ref, bootstrapped (bw-mjzh.1)
  return {
    base: git(repo, 'rev-parse', 'main'),
    originMain: git(origin, 'rev-parse', 'refs/heads/main'),
    branchTip: git(repo, 'rev-parse', `refs/heads/${BRANCH}`),
  };
}

function teardownRepo(): void {
  for (const key of ['TEMP', 'TMP', 'TMPDIR']) {
    if (saved[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = saved[key];
    }
  }
  removeTree(sealedTmp);
}

/** The invariants every fault x step case must hold, whatever the outcome. */
function assertRecoveryRule(before: Before, outcome: { ok: boolean; commit?: string; pushPending?: boolean }): void {
  const originNow = git(origin, 'rev-parse', 'refs/heads/main');
  const refNow = git(repo, 'rev-parse', 'refs/beadweaver/main');
  // a land never moves the main checkout's own main (bw-mjzh.2)
  assert.strictEqual(git(repo, 'rev-parse', 'refs/heads/main'), before.base, 'local main moved');
  // origin and the ref are unchanged, or one complete squash commit on top of base (never anything in between)
  for (const [where, sha] of [['origin', originNow], ['ref', refNow]] as const) {
    if (sha !== before.base) {
      assert.strictEqual(git(repo, 'rev-parse', `${sha}^`), before.base, `${where} main moved to something other than one commit on base`);
      assert.strictEqual(git(repo, 'log', '-1', '--format=%s', sha), MESSAGE.split('\n')[0], `${where} main's new commit is the squash`);
      assert.strictEqual(git(repo, 'show', `${sha}:feature`), 'feature', `${where} main's new commit carries the branch's work`);
    }
  }
  if (outcome.ok && outcome.pushPending) {
    assert.strictEqual(refNow, outcome.commit, 'a pending land is the commit on the ref');
    assert.strictEqual(originNow, before.originMain, 'and origin does not have it');
  } else if (outcome.ok) {
    assert.strictEqual(originNow, outcome.commit, 'a reported land is the commit that is on origin');
    assert.strictEqual(refNow, outcome.commit, 'and on the ref');
  } else {
    assert.strictEqual(refNow, before.base, 'a failed land leaves the ref where it was');
    assert.strictEqual(git(repo, 'rev-parse', `refs/heads/${BRANCH}`), before.branchTip, 'the bead branch is untouched');
  }
  // no half-built squash in the main checkout
  for (const marker of ['MERGE_HEAD', 'SQUASH_MSG', 'CHERRY_PICK_HEAD', 'REBASE_HEAD']) {
    assert.ok(!fs.existsSync(path.join(repo, '.git', marker)), `${marker} left in the main checkout`);
  }
  assert.strictEqual(git(repo, 'diff', '--name-only', '--diff-filter=U'), '', 'unmerged paths in the main checkout');
  // nothing leaked
  const leaked = fs.readdirSync(sealedTmp).filter((n) => /^bw-(land|batch|revert)-/.test(n));
  assert.deepStrictEqual(leaked, [], 'temp folders left behind');
  const worktrees = git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree '));
  assert.strictEqual(worktrees.length, 1, `extra worktrees registered: ${worktrees.join(', ')}`);
}

type Outcome = { ok: boolean; commit?: string; reason?: string; warning?: string; pushPending?: boolean };

/** Runs `step`, folding a throw into an outcome so one table can hold both kinds of failure. */
async function attempt(step: () => Promise<Outcome>): Promise<Outcome & { threw?: string }> {
  try {
    return await step();
  } catch (e) {
    return { ok: false, threw: e instanceof Error ? e.message : String(e) };
  }
}

suite('merge path faults (bw-jztx.11): gitQueueGit.land, fault x step', () => {
  let before: Before;
  setup(() => {
    realTmp = fs.realpathSync(os.tmpdir());
    before = setupRepo();
  });
  teardown(teardownRepo);

  const land = (): Promise<Outcome & { threw?: string }> => attempt(() => gitQueueGit(repo).land(BRANCH, MESSAGE));

  test('push: origin vanishes -> the land stands on the ref with pushPending, origin and local main unchanged (bw-mjzh.2)', async () => {
    const gone = `${origin}-gone`;
    fs.renameSync(origin, gone);
    try {
      const r = await land();
      assert.strictEqual(r.ok, true, JSON.stringify(r));
      assert.strictEqual(r.pushPending, true);
      assert.deepStrictEqual(fs.readdirSync(sealedTmp).filter((n) => n.startsWith('bw-land-')), []);
      fs.renameSync(gone, origin);
      assertRecoveryRule(before, r);
    } finally {
      if (fs.existsSync(gone)) {
        fs.renameSync(gone, origin);
      }
    }
  });

  test('worktree add: the worktrees dir cannot be created -> throws naming worktree, nothing changed', async () => {
    fs.writeFileSync(path.join(repo, '.git', 'worktrees'), 'not a directory');
    const r = await land();
    fs.rmSync(path.join(repo, '.git', 'worktrees'), { force: true });
    assert.match(String(r.threw), /git worktree failed/);
    assertRecoveryRule(before, { ok: false });
  });

  for (const [label, body, expected] of [
    ['git killed (exit 137)', 'exit 137', /git commit failed/],
    ['disk full', 'echo "error: unable to write file: No space left on device" >&2\nexit 1', /No space left on device/],
  ] as const) {
    test(`commit: ${label} -> throws naming commit, nothing pushed, temp folder removed`, async () => {
      writeHook(path.join(repo, '.git'), 'pre-commit', body);
      const r = await land();
      assert.match(String(r.threw), expected);
      assert.match(String(r.threw), /git commit failed/);
      assert.strictEqual(git(origin, 'rev-parse', 'refs/heads/main'), before.originMain, 'nothing was pushed');
      assertRecoveryRule(before, { ok: false });
    });
  }

  for (const [label, where, body, expected] of [
    ['remote rejects the push', 'origin', 'echo "remote: rejected" >&2\nexit 1', /push of main failed/],
    ['remote disk full', 'origin', 'echo "fatal: write error: No space left on device" >&2\nexit 1', /No space left on device/],
    ['client killed before the push', 'repo', 'exit 137', /push of main failed/],
  ] as const) {
    test(`push: ${label} -> not landed, error names the push, main unchanged everywhere`, async () => {
      if (where === 'origin') {
        writeHook(origin, 'pre-receive', body);
      } else {
        writeHook(path.join(repo, '.git'), 'pre-push', body);
      }
      const r = await land();
      assert.strictEqual(r.ok, false);
      assert.match(String(r.reason), expected);
      assert.match(String(r.reason), /push of main failed/);
      assert.strictEqual(git(origin, 'rev-parse', 'refs/heads/main'), before.originMain);
      assert.strictEqual(git(repo, 'rev-parse', 'main'), before.base);
      assertRecoveryRule(before, { ok: false });
    });
  }

  test('an index.lock in the main checkout does not matter: a land never touches that checkout (bw-mjzh.2)', async () => {
    const lock = path.join(repo, '.git', 'index.lock');
    fs.writeFileSync(lock, '');
    const r = await land();
    fs.rmSync(lock, { force: true });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.warning, undefined);
    assertRecoveryRule(before, r);
  });

  test('ref lock: refs/beadweaver/main.lock -> not landed, error names the ref update, nothing pushed, temp folder removed', async () => {
    const lock = path.join(repo, '.git', 'refs', 'beadweaver', 'main.lock');
    fs.writeFileSync(lock, '');
    const r = await land();
    fs.rmSync(lock, { force: true });
    assert.strictEqual(r.ok, false, JSON.stringify(r));
    assert.match(String(r.reason), /update of refs\/beadweaver\/main failed/);
    assert.strictEqual(git(origin, 'rev-parse', 'refs/heads/main'), before.originMain, 'nothing was pushed');
    assertRecoveryRule(before, { ok: false });
  });

  test('pushPrBranch: remote rejects the push -> not pushed, error names the PR branch, temp folder removed', async () => {
    writeHook(origin, 'pre-receive', 'echo "remote: rejected" >&2\nexit 1');
    const r = await attempt(() => gitQueueGit(repo).pushPrBranch!(BRANCH, 'bead-pr', MESSAGE) as Promise<Outcome>);
    assert.strictEqual(r.ok, false);
    assert.match(String(r.reason), /push of bead-pr failed/);
    assert.strictEqual(git(origin, 'branch', '--list', 'bead-pr'), '');
    assertRecoveryRule(before, { ok: false });
  });
});

suite('merge path faults (bw-jztx.11): gitBatchGit.landChain', () => {
  let before: Before;
  let tip: string;
  setup(() => {
    realTmp = fs.realpathSync(os.tmpdir());
    before = setupRepo();
    tip = git(repo, 'commit-tree', `${BRANCH}^{tree}`, '-p', 'main', '-m', MESSAGE);
  });
  teardown(teardownRepo);

  test('push: remote rejects -> not landed, error names the push, main unchanged everywhere', async () => {
    writeHook(origin, 'pre-receive', 'echo "remote: rejected" >&2\nexit 1');
    const r = await attempt(() => gitBatchGit(repo, 'main', sealedTmp).landChain(tip) as Promise<Outcome>);
    assert.strictEqual(r.ok, false);
    assert.match(String(r.reason), /push of main failed/);
    assert.strictEqual(git(origin, 'rev-parse', 'refs/heads/main'), before.originMain);
    assertRecoveryRule(before, { ok: false });
  });

  test('ref lock: refs/beadweaver/main.lock -> not landed, error names the ref update, nothing pushed', async () => {
    const lock = path.join(repo, '.git', 'refs', 'beadweaver', 'main.lock');
    fs.writeFileSync(lock, '');
    const r = await attempt(() => gitBatchGit(repo, 'main', sealedTmp).landChain(tip) as Promise<Outcome>);
    fs.rmSync(lock, { force: true });
    assert.strictEqual(r.ok, false, JSON.stringify(r));
    assert.match(String(r.reason), /update of refs\/beadweaver\/main failed/);
    assert.strictEqual(git(origin, 'rev-parse', 'refs/heads/main'), before.originMain, 'nothing was pushed');
    assert.strictEqual(git(repo, 'rev-parse', 'refs/beadweaver/main'), before.base);
  });
});
