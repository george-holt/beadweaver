import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { META_FAILURE_REASON, META_MERGED_COMMIT } from '../../dispatch/conventions';
import type { BeadEvent } from '../../dispatch/events';
import { CHECKS_POLL_SECONDS, ChecksGate, ChecksHost, ChecksState, foldChecks, ghChecksHost, stagingBranch, waitForChecks } from '../../dispatch/landChecks';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { parseProjectSettings } from '../../settings/projectSettings';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * bw-vbsy.11: a bead reaches origin's main only after GitHub's checks pass on its commit. Real git, a real bare origin whose
 * `update` hook behaves like a required-checks rule (a push to main is declined unless the commit was approved), and a fake
 * checks service standing in for GitHub: it answers what a script tells it and approves a commit only when it says `passed`.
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

/** The fake checks service: answers `script` in order (the last answer repeats) and records what origin looked like at each read. */
class FakeChecks implements ChecksHost {
  readonly reads: { sha: string; stagingAt: string; mainAt: string }[] = [];
  constructor(
    private readonly origin: string,
    private readonly approved: string,
    private readonly script: ChecksState[],
  ) {}
  async read(sha: string): Promise<ChecksState> {
    const staging = stagingBranch(sha);
    const at = (ref: string): string => {
      try {
        return git(this.origin, 'rev-parse', '--verify', '--quiet', ref);
      } catch {
        return '';
      }
    };
    this.reads.push({ sha, stagingAt: at(`refs/heads/${staging}`), mainAt: at('refs/heads/main') });
    const answer = this.script[Math.min(this.reads.length - 1, this.script.length - 1)];
    if (answer.state === 'passed') {
      fs.appendFileSync(this.approved, `${sha}\n`);
    }
    return answer;
  }
}

suite('land behind GitHub checks (bw-vbsy.11)', function () {
  this.timeout(180000);
  let root: string;
  let origin: string;
  let repo: string;
  let approved: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landchecks-'));
    origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
    approved = path.join(root, 'approved.txt');
    fs.writeFileSync(approved, '');
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(repo, 'remote', 'add', 'origin', origin);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    // A required-checks rule: main takes a commit only once the checks service approved that exact commit.
    const list = approved.replace(/\\/g, '/');
    fs.writeFileSync(
      path.join(origin, 'hooks', 'update'),
      `#!/bin/sh\nif [ "$1" = "refs/heads/main" ] && ! grep -qx "$3" "${list}"; then echo "GH006: required status checks have not passed on $3" >&2; exit 1; fi\nexit 0\n`,
      { mode: 0o755 },
    );
  });
  teardown(() => removeTree(root));

  function bead(id: string, file: string): string {
    const wt = path.join(repo, '.beads', 'worktrees', id);
    git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
    fs.writeFileSync(path.join(wt, file), id);
    git(wt, 'add', file);
    git(wt, 'commit', '-q', '-m', `change ${file}`);
    git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
    return wt;
  }

  function queue(backend: ReturnType<typeof memoryBackend>, gate: ChecksGate | undefined, events: BeadEvent[] = []): MergeQueue {
    return new MergeQueue({
      backend,
      git: gitQueueGit(repo, undefined, undefined, undefined, undefined, undefined, () => gate),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: PASS,
      checksRequired: () => gate !== undefined,
      events: { record: async (_id, e) => void events.push(e) },
    });
  }

  const gateOf = (host: ChecksHost, timeoutMs = 60_000): ChecksGate => ({ host, timeoutMs, pollMs: 5 });
  const branches = (): string => git(origin, 'for-each-ref', '--format=%(refname)', 'refs/heads/');

  test('AC1: checks pass -- the commit is staged, main moves only after the pass, the staging branch is gone and the bead merges', async () => {
    const wt = bead('bw-ok', 'ok.txt');
    const backend = memoryBackend([queuedBead('bw-ok', wt)]);
    const checks = new FakeChecks(origin, approved, [{ state: 'none' }, { state: 'pending', pending: ['build-test'] }, { state: 'passed', names: ['build-test'] }]);
    const events: BeadEvent[] = [];
    const mainBefore = git(origin, 'rev-parse', 'main');

    const out = await queue(backend, gateOf(checks), events).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    const squash = git(repo, 'rev-parse', 'refs/beadweaver/main');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), squash, 'origin main is at the checked commit');
    assert.strictEqual(backend.all.get('bw-ok')?.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(checks.reads.length, 3, 'polled until the checks passed');
    for (const r of checks.reads) {
      assert.strictEqual(r.stagingAt, squash, 'while the checks ran, the commit sat on its staging branch');
      assert.strictEqual(r.mainAt, mainBefore, 'and main had not moved');
    }
    assert.ok(!branches().includes('beadweaver/staging'), `the staging branch is deleted once main holds it: ${branches()}`);
    const steps = events.filter((e) => e.kind === 'step' && e.step === 'checks') as { edge: string; outcome?: string; detail?: string }[];
    assert.deepStrictEqual(steps.map((s) => `${s.edge}${s.outcome ? `:${s.outcome}` : ''}`), ['started', 'ended:passed'], 'the wait shows on the bead');
    assert.match(steps[0].detail ?? '', /waiting for GitHub's checks/);
  });

  test('AC2: a failed check -- main, the ref and origin are untouched, the staging branch is deleted and the bead waits with the check named', async () => {
    const wt = bead('bw-red', 'red.txt');
    const backend = memoryBackend([queuedBead('bw-red', wt)]);
    const checks = new FakeChecks(origin, approved, [{ state: 'pending', pending: ['build-test'] }, { state: 'failed', failing: ['build-test (failure)'], cancelled: [], pending: [] }]);
    await gitQueueGit(repo).isOnMain(git(repo, 'rev-parse', 'HEAD')); // bootstraps the integration ref from origin's main
    const refBefore = git(repo, 'rev-parse', 'refs/beadweaver/main');
    const mainBefore = git(origin, 'rev-parse', 'main');
    const events: BeadEvent[] = [];

    const out = await queue(backend, gateOf(checks), events).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
    const issue = backend.all.get('bw-red') as Issue;
    assert.match(String(issue.metadata?.[META_FAILURE_REASON]), /build-test \(failure\)/, 'the reason names the failing check');
    assert.ok(issue.labels?.includes('dispatch-waiting'), `back on the user: ${issue.labels}`);
    assert.strictEqual(issue.status, 'in_progress', 'not closed');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), mainBefore, 'origin main did not move');
    assert.strictEqual(git(repo, 'rev-parse', 'refs/beadweaver/main'), refBefore, 'the integration ref is back at its base');
    assert.ok(!branches().includes('beadweaver/staging'), `no staging branch is left behind: ${branches()}`);
    assert.strictEqual(issue.metadata?.[META_MERGED_COMMIT], undefined, 'nothing is recorded as merged');
    const ended = events.find((e) => e.kind === 'step' && e.step === 'checks' && e.edge === 'ended') as { outcome?: string } | undefined;
    assert.strictEqual(ended?.outcome, 'failed');
  });

  test('AC2: checks that never finish -- after the timeout main is untouched and the bead is back at Ready to merge', async () => {
    const wt = bead('bw-slow', 'slow.txt');
    const backend = memoryBackend([queuedBead('bw-slow', wt)]);
    const checks = new FakeChecks(origin, approved, [{ state: 'pending', pending: ['build-test'] }]);
    const mainBefore = git(origin, 'rev-parse', 'main');

    const out = await queue(backend, gateOf(checks, 60)).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'returned', JSON.stringify(out[0]));
    assert.match((out[0] as { reason: string }).reason, /did not finish within .* \(still running: build-test\)/);
    assert.ok(backend.all.get('bw-slow')?.labels?.includes('dispatch-needs-merge'));
    assert.strictEqual(git(origin, 'rev-parse', 'main'), mainBefore);
    assert.ok(!branches().includes('beadweaver/staging'));
  });

  test('a GitHub that cannot be read -- the bead goes back to Ready to merge with the reason, main untouched', async () => {
    const wt = bead('bw-gh', 'gh.txt');
    const backend = memoryBackend([queuedBead('bw-gh', wt)]);
    const broken: ChecksHost = {
      async read() {
        throw new Error('gh api failed: not logged in');
      },
    };
    const mainBefore = git(origin, 'rev-parse', 'main');

    const out = await queue(backend, gateOf(broken)).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'returned', JSON.stringify(out[0]));
    assert.match((out[0] as { reason: string }).reason, /not logged in/);
    assert.strictEqual(git(origin, 'rev-parse', 'main'), mainBefore);
  });

  test('beads queued behind a waiting one land one after another, each only after its own checks passed', async () => {
    const wtA = bead('bw-a', 'a.txt');
    const wtB = bead('bw-b', 'b.txt');
    const backend = memoryBackend([queuedBead('bw-a', wtA), queuedBead('bw-b', wtB)]);
    const checks = new FakeChecks(origin, approved, [{ state: 'pending', pending: ['build-test'] }, { state: 'passed', names: ['build-test'] }]);

    const out = await queue(backend, gateOf(checks)).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged'], JSON.stringify(out));
    const shas = new Set(checks.reads.map((r) => r.sha));
    assert.strictEqual(shas.size, 2, 'each commit was checked');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), git(repo, 'rev-parse', 'refs/beadweaver/main'));
    assert.ok(!branches().includes('beadweaver/staging'));
  });

  test('requireChecks off (the default) -- no staging, no wait: the land pushes main straight, and a checks rule would decline it', async () => {
    const wt = bead('bw-off', 'off.txt');
    const backend = memoryBackend([queuedBead('bw-off', wt)]);
    const events: BeadEvent[] = [];
    const mainBefore = git(origin, 'rev-parse', 'main');

    const out = await queue(backend, undefined, events).process([...backend.all.values()]);

    // The origin here enforces the rule, so the straight push is declined: exactly what the setting exists to avoid.
    assert.notStrictEqual(out[0].kind, 'merged', 'a straight push does not pass a required-checks rule');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), mainBefore);
    assert.strictEqual(events.filter((e) => e.kind === 'step' && e.step === 'checks').length, 0, 'no checks step is recorded when the setting is off');
  });
});

suite('GitHub checks reading (bw-vbsy.11)', () => {
  test('the setting: off unless requireChecks is exactly true, a bad timeout is dropped, and a default file reads as before', () => {
    assert.strictEqual('requireChecks' in parseProjectSettings({}), false);
    assert.strictEqual('requireChecks' in parseProjectSettings({ requireChecks: 'yes' }), false);
    assert.strictEqual(parseProjectSettings({ requireChecks: true }).requireChecks, true);
    assert.strictEqual(parseProjectSettings({ requireChecks: true, checksTimeoutMinutes: 45 }).checksTimeoutMinutes, 45);
    assert.strictEqual('checksTimeoutMinutes' in parseProjectSettings({ checksTimeoutMinutes: 0 }), false);
  });

  test('foldChecks: a failure wins over a pending run, pending over a pass, and nothing reported is none', () => {
    assert.deepStrictEqual(foldChecks([], []), { state: 'none' });
    assert.deepStrictEqual(foldChecks([{ name: 'build', status: 'completed', conclusion: 'success' }, { name: 'lint', status: 'completed', conclusion: 'skipped' }], []), { state: 'passed', names: ['build', 'lint'] });
    assert.deepStrictEqual(foldChecks([{ name: 'build', status: 'in_progress' }], [{ context: 'ci/x', state: 'success' }]), { state: 'pending', pending: ['build'] });
    assert.deepStrictEqual(foldChecks([{ name: 'build', status: 'in_progress' }, { name: 'test', status: 'completed', conclusion: 'cancelled' }], [{ context: 'ci/x', state: 'error' }]), {
      state: 'failed',
      failing: ['ci/x (error)'],
      cancelled: ['test'], // bw-nqnp: a cancelled check is kept apart from the failed ones
      pending: ['build'],
    });
  });

  test('ghChecksHost: reads check runs and statuses through gh api and folds them', async () => {
    const calls: string[][] = [];
    const host = ghChecksHost(
      () => '/repo',
      async (command, args) => {
        calls.push([command, ...args]);
        return args.some((a) => a.endsWith('/check-runs'))
          ? { code: 0, stdout: '{"name":"build-test","status":"completed","conclusion":"success"}\n', stderr: '' }
          : { code: 0, stdout: '', stderr: '' };
      },
    );
    assert.deepStrictEqual(await host.read('abc123'), { state: 'passed', names: ['build-test'] });
    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(calls[0].slice(0, 4), ['gh', 'api', '--paginate', 'repos/{owner}/{repo}/commits/abc123/check-runs']);
    await assert.rejects(ghChecksHost(() => '/repo', async () => ({ code: 1, stdout: '', stderr: 'gh: not logged in' })).read('abc'), /not logged in/);
  });

  test('waitForChecks: passes as soon as GitHub says so, fails at once on a failure, times out on silence', async () => {
    let t = 0;
    const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) };
    const scripted = (answers: ChecksState[]): ChecksHost => {
      let i = 0;
      return { read: async () => answers[Math.min(i++, answers.length - 1)] };
    };
    const opts = { timeoutMs: 100, pollMs: 10, ...clock };
    assert.deepStrictEqual(await waitForChecks(scripted([{ state: 'none' }, { state: 'passed', names: ['a', 'b'] }]), 'f'.repeat(40), opts), { ok: true, detail: '2 checks passed on ffffffffffff' });
    const failed = await waitForChecks(scripted([{ state: 'failed', failing: ['build'], cancelled: [], pending: ['x'] }]), 'f'.repeat(40), opts);
    assert.deepStrictEqual(failed, { ok: false, kind: 'failed', reason: "GitHub's checks failed on ffffffffffff: build" });
    const silent = await waitForChecks(scripted([{ state: 'none' }]), 'f'.repeat(40), opts);
    assert.strictEqual(silent.ok, false);
    assert.strictEqual((silent as { kind: string }).kind, 'timeout');
    assert.match((silent as { reason: string }).reason, /none reported/);
    assert.ok(CHECKS_POLL_SECONDS > 0);
  });
});
