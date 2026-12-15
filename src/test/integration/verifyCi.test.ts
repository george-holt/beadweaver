import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../backend/types';
import type { BeadEvent } from '../../dispatch/events';
import type { CiHost, CiJob, CiReading, CiRun } from '../../dispatch/githubCi';
import type { CiValidatePorts } from '../../dispatch/validateGithubCi';
import { lookupValidationResult, recordValidationResult, type ValidationResultInput } from '../../dispatch/validationResults';
import type { Validation } from '../../dispatch/validations';
import { requiredCi } from '../../dispatch/verifyCi';
import { verifyBead, type VerifyBackend, type VerifyResult } from '../../dispatch/verify';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * Handoff verify of a bead whose gate requires a GitHub CI validation (bw-tfwx.11, docs/design/gates.md "Required GitHub CI"),
 * over real git with a fake gh and a fake push. Verify pushes the branch, stays Verifying while the run is going, and ends on the
 * run's result: green -> Ready to merge, red with new failures -> back to the session, a pass already kept for the tip -> no run.
 */

const CI: Validation = { name: 'ci', commands: [], trigger: 'event', on: 'bead.merge-gate', runsOn: 'githubCi', workflow: 'ci.yml' };

const job = (id: number, name: string, state: CiJob['state']): CiJob => ({ id, name, state });
const runOf = (sha: string, state: CiRun['state'], jobs: CiJob[], branch = 'bead/bw-x'): CiRun => ({ id: 9, name: 'CI', state, url: 'https://github.test/run/9', branch, sha, createdAt: 'x', jobs });
const MOCHA_FAILURE = ['  1 passing', '  1 failing', '  1) the widget', '       renders the widget:', '     AssertionError: boom'].join('\n');

interface Harness {
  root: string;
  repo: string;
  git(...args: string[]): string;
  commit(): string;
  tree(): string;
  dir(): string;
}

function repoHarness(): Harness {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-verify-ci-'));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'root'), 'root');
  git('add', 'root');
  git('commit', '-q', '-m', 'root');
  git('checkout', '-q', '-b', 'bead/bw-x');
  fs.writeFileSync(path.join(repo, 'feature.ts'), 'feature\n');
  git('add', 'feature.ts');
  git('commit', '-q', '-m', 'bead work');
  return { root, repo, git, commit: () => git('rev-parse', 'HEAD'), tree: () => git('rev-parse', 'HEAD^{tree}'), dir: () => path.join(root, 'validation-results') };
}

interface Run {
  result: VerifyResult;
  bead: Issue;
  pushes: string[];
  said: string[];
  events: BeadEvent[];
  reads: number;
  /** The bead's dispatch label at each read of GitHub: what the cockpit shows while the run is going. */
  labelsAtRead: string[][];
  sentBack: VerifyResult[];
}

async function verifyWith(h: Harness, readings: (commit: string) => CiReading[], over: { sendBack?: boolean; failedLog?: string; keep?: (tree: string, commit: string) => ValidationResultInput[]; table?: Validation[] } = {}): Promise<Run> {
  const commit = h.commit();
  for (const input of over.keep?.(h.tree(), commit) ?? []) {
    await recordValidationResult(h.dir(), input);
  }
  const base = queuedBead('bw-x', h.repo);
  const backend = memoryBackend([{ ...base, labels: ['dispatch-verifying'], metadata: { ...base.metadata, handoff_at: new Date().toISOString() } }]);
  const out: Run = { result: undefined as unknown as VerifyResult, bead: base, pushes: [], said: [], events: [], reads: 0, labelsAtRead: [], sentBack: [] };
  const seq = readings(commit);
  const host: CiHost = {
    async runs() {
      out.labelsAtRead.push((backend.all.get('bw-x')?.labels ?? []).filter((l) => l.startsWith('dispatch-')));
      return seq[Math.min(out.reads++, seq.length - 1)];
    },
    async failedLog() {
      return { ok: true, text: over.failedLog ?? '' };
    },
  };
  let clock = 0;
  const ports: CiValidatePorts = {
    host,
    async push(_worktree, branch) {
      out.pushes.push(branch);
      return commit;
    },
    logsDir: async () => path.join(h.root, 'ci-logs'),
    progress: (line) => void out.said.push(line),
    sleep: async () => undefined,
    now: () => (clock += 1000),
  };
  const table = over.table ?? [CI];
  const required = requiredCi({
    table: () => table,
    lookup: (name, tree) => lookupValidationResult(h.dir(), name, tree),
    record: async (input) => void (await recordValidationResult(h.dir(), input)),
    ports: () => ports,
    head: async () => ({ commit, tree: h.tree() }),
  });
  out.result = await verifyBead('bw-x', backend as unknown as VerifyBackend, gitVerifyWorkspace(h.repo), {
    commands: ['node -e "0"'],
    requiredCi: required,
    events: { record: async (_id: string, e: unknown) => void out.events.push(e as BeadEvent) } as never,
    ...(over.sendBack
      ? {
          sendBack: async (r: VerifyResult) => {
            out.sentBack.push(r);
            return true;
          },
        }
      : {}),
  });
  out.bead = backend.all.get('bw-x') as Issue;
  return out;
}

const dispatchLabels = (i: Issue): string[] => (i.labels ?? []).filter((l) => l.startsWith('dispatch-'));
const green = (sha: string): CiRun => runOf(sha, 'passed', [job(1, 'linux', 'passed')]);
const running = (sha: string): CiRun => runOf(sha, 'running', [job(1, 'linux', 'running')]);
const red = (sha: string): CiRun => runOf(sha, 'failed', [job(1, 'linux', 'failed')]);
const reading = (...runs: CiRun[]): CiReading => ({ ok: true, runs });

suite('verify: required ci (real git)', function () {
  this.timeout(120000);
  let h: Harness;
  setup(() => {
    h = repoHarness();
  });
  teardown(() => {
    try {
      fs.rmSync(h.root, { recursive: true, force: true });
    } catch {
      // best effort, like the other real-git suites
    }
  });

  test('verify: required ci: the branch is pushed, the bead stays Verifying with a CI step while the run is going, and is Ready to merge once it is green', async () => {
    const r = await verifyWith(h, (c) => [reading(), reading(running(c)), reading(running(c)), reading(green(c))]);
    assert.deepStrictEqual(r.pushes, ['bead/bw-x']);
    assert.ok(r.reads >= 3, `read GitHub ${r.reads} times`);
    for (const labels of r.labelsAtRead.slice(0, r.reads)) {
      assert.deepStrictEqual(labels, ['dispatch-verifying'], 'Verifying the whole time the run was going');
    }
    assert.strictEqual(r.result.passed, true, JSON.stringify(r.result));
    assert.deepStrictEqual(dispatchLabels(r.bead), ['dispatch-needs-merge']);
    const ci = r.result.checks.find((c) => c.name === 'ci');
    assert.ok(ci?.ok, JSON.stringify(ci));
    assert.deepStrictEqual(
      r.events.filter((e) => e.kind === 'step' && e.step === 'ci').map((e) => (e as { edge: string }).edge),
      ['started', 'ended'],
      'the card shows the CI step',
    );
    const kept = await lookupValidationResult(h.dir(), 'ci', h.tree());
    assert.strictEqual(kept?.state, 'passed');
    assert.strictEqual(kept?.where, 'github-ci');
  });

  test('verify: required ci: a validation that is not required (a manual one) is neither pushed nor waited on', async () => {
    const r = await verifyWith(h, (c) => [reading(green(c))], { table: [{ ...CI, trigger: 'manual', on: undefined }] });
    assert.deepStrictEqual(r.pushes, []);
    assert.strictEqual(r.reads, 0);
    assert.strictEqual(r.result.passed, true);
    assert.strictEqual(r.result.checks.some((c) => c.name === 'ci'), false);
  });

  test('verify: required ci: when GitHub cannot be read the bead waits on the user, and is not sent back to a session that cannot fix it', async () => {
    const r = await verifyWith(h, () => [{ ok: false, why: 'gh-missing', message: 'x' }], { sendBack: true });
    assert.strictEqual(r.result.passed, false);
    assert.deepStrictEqual(r.sentBack, []);
    assert.match(r.result.checks.find((c) => c.name === 'ci')?.detail ?? '', /gh is not installed/);
    assert.deepStrictEqual(dispatchLabels(r.bead), ['dispatch-waiting']);
  });
});

suite('verify: ci send-back (real git)', function () {
  this.timeout(120000);
  let h: Harness;
  setup(() => {
    h = repoHarness();
  });
  teardown(() => {
    try {
      fs.rmSync(h.root, { recursive: true, force: true });
    } catch {
      // best effort
    }
  });

  test('verify: ci send-back: a red run with new failures goes back to the session with the failing tests and the log path', async () => {
    const r = await verifyWith(h, (c) => [reading(), reading(red(c))], { sendBack: true, failedLog: MOCHA_FAILURE });
    assert.strictEqual(r.result.passed, false);
    assert.strictEqual(r.sentBack.length, 1, 'sent back once');
    const ci = r.result.checks.find((c) => c.name === 'ci');
    assert.strictEqual(ci?.ok, false);
    assert.deepStrictEqual(ci?.failingTests, ['the widget']);
    assert.match(ci?.detail ?? '', /new failures: the widget/);
    assert.ok(r.result.logPath && fs.existsSync(r.result.logPath), `log path ${r.result.logPath}`);
    assert.match(r.result.reason ?? '', /ci: .*the widget/);
    assert.deepStrictEqual(dispatchLabels(r.bead), ['dispatch-running'], 'with the session now, never Waiting on the user on the way');
    const kept = await lookupValidationResult(h.dir(), 'ci', h.tree());
    assert.strictEqual(kept?.state, 'failed');
  });

  test('verify: ci send-back: a red run whose every failure is already red on main is not the bead\'s, so the bead is Ready to merge', async () => {
    const onMain = runOf('feedface', 'failed', [job(2, 'linux', 'failed')], 'main');
    const r = await verifyWith(h, (c) => [reading(), reading(red(c), onMain)], { sendBack: true, failedLog: MOCHA_FAILURE });
    assert.strictEqual(r.result.passed, true, JSON.stringify(r.result.checks));
    assert.deepStrictEqual(r.sentBack, []);
    assert.deepStrictEqual(dispatchLabels(r.bead), ['dispatch-needs-merge']);
    // bw-tfwx.17: what the user reads at Ready to merge says so in words, not only that the check passed.
    assert.match(r.result.checks.find((c) => c.name === 'ci')?.detail ?? '', /ci: no new failures \(already red on main: /);
  });
});

suite('verify: ci reuse (real git)', function () {
  this.timeout(120000);
  let h: Harness;
  setup(() => {
    h = repoHarness();
  });
  teardown(() => {
    try {
      fs.rmSync(h.root, { recursive: true, force: true });
    } catch {
      // best effort
    }
  });

  test('verify: ci reuse: a pass the agent already obtained on the same commit is reused: nothing is pushed and GitHub is not read', async () => {
    const r = await verifyWith(h, (c) => [reading(green(c))], { keep: (tree, commit) => [{ validation: 'ci', tree, requestedBy: 'agent', state: 'passed', where: 'github-ci', commit, beads: ['bw-x'] }] });
    assert.deepStrictEqual(r.pushes, []);
    assert.strictEqual(r.reads, 0);
    assert.strictEqual(r.result.passed, true, JSON.stringify(r.result.checks));
    const ci = r.result.checks.find((c) => c.name === 'ci');
    assert.match(ci?.detail ?? '', /reused.*ci.*asked by agent/);
    assert.deepStrictEqual(ci?.reusedResults?.map((x) => x.name), ['ci']);
    assert.deepStrictEqual(dispatchLabels(r.bead), ['dispatch-needs-merge']);
  });

  test('verify: ci reuse: a failed or local result for that tree is no pass, so the run starts', async () => {
    const r = await verifyWith(h, (c) => [reading(), reading(green(c))], {
      keep: (tree) => [
        { validation: 'ci', tree, requestedBy: 'agent', state: 'failed', where: 'github-ci' },
        { validation: 'ci', tree, requestedBy: 'agent', state: 'passed', where: 'local', now: new Date(Date.now() + 5000) },
      ],
    });
    assert.deepStrictEqual(r.pushes, ['bead/bw-x']);
    assert.strictEqual(r.result.passed, true);
  });
});
