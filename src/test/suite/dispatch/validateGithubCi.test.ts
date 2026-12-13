import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BeadEvent } from '../../../dispatch/events';
import type { CiHost, CiJob, CiReading, CiRun } from '../../../dispatch/githubCi';
import { failingTestsFromLog, runsFor, type CiValidatePorts } from '../../../dispatch/validateGithubCi';
import { requestValidation, type ValidateDeps } from '../../../dispatch/validateRequest';
import { listValidationResults } from '../../../dispatch/validationResults';
import type { Validation } from '../../../dispatch/validations';
import { MemoryBackend, queuedBead } from '../../fakes/memoryBackend';

/** bw-tfwx.4: `bw validate` of a validation that runs on GitHub CI, against a fake gh and a fake push. */

const SHA = 'c0ffee1234567890';
const TABLE: Validation[] = [
  { name: 'ci', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml', agentMayRequest: true },
  { name: 'ci-linux', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml', job: 'linux', agentMayRequest: true },
];

const job = (id: number, name: string, state: CiJob['state']): CiJob => ({ id, name, state });
const run = (jobs: CiJob[], state: CiRun['state'], sha = SHA): CiRun => ({ id: 7, name: 'CI', state, url: 'https://github.test/run/7', branch: 'bead/bw-v', sha, createdAt: 'x', jobs });
const ok = (...runs: CiRun[]): CiReading => ({ ok: true, runs });

interface Harness {
  deps: ValidateDeps;
  said: string[];
  events: BeadEvent[];
  pushes: Array<[string, string]>;
  /** The lines printed before the nth read of GitHub. */
  saidAtRead: string[][];
  dir: string;
  reads: number;
}

/** `readings` are what gh returns, one per read; the last repeats. `log` is a failed job's log. */
function harness(readings: CiReading[], over: { dirty?: boolean; pushTip?: string | undefined; failedLog?: string; startTimeoutMs?: number; pushThrows?: string } = {}): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-validate-ci-'));
  const h: Harness = { deps: undefined as unknown as ValidateDeps, said: [], events: [], pushes: [], saidAtRead: [], dir, reads: 0 };
  const host: CiHost = {
    async runs() {
      h.saidAtRead.push([...h.said]);
      return readings[Math.min(h.reads++, readings.length - 1)];
    },
    async failedLog() {
      return { ok: true, text: over.failedLog ?? 'nothing' };
    },
  };
  let clock = 0;
  const ci: CiValidatePorts = {
    host,
    async push(worktree, branch) {
      if (over.pushThrows) {
        throw new Error(over.pushThrows);
      }
      h.pushes.push([worktree, branch]);
      return 'pushTip' in over ? over.pushTip : SHA;
    },
    logsDir: async () => path.join(dir, 'ci-logs'),
    progress: (line) => void h.said.push(line),
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
    pollMs: 10_000,
    startTimeoutMs: over.startTimeoutMs ?? 120_000,
  };
  h.deps = {
    backend: new MemoryBackend([queuedBead('bw-v', '/wt/bw-v')]),
    events: { record: async (_id, e) => void h.events.push(e) },
    table: () => TABLE,
    inspect: async () => ({ commit: SHA, tree: 'tree-1', dirty: over.dirty ?? false }),
    resultsDir: async () => dir,
    run: async () => {
      throw new Error('a GitHub CI validation never runs locally');
    },
    ci,
  };
  return h;
}

const FAILED_LOG = [
  'linux\tUnit tests\t2026-12-12T10:00:00.1Z   1) bw validate: push',
  'linux\tUnit tests\t2026-12-12T10:00:00.2Z        pushes only the bead branch:',
  'linux\tUnit tests\t2026-12-12T10:00:01.0Z   1) bw validate: push',
  'linux\tUnit tests\t2026-12-12T10:00:01.1Z   2) other suite',
].join('\n');

suite('bw validate: job progress (bw-tfwx.4)', () => {
  test('a line for each job is printed as it finishes, before the whole run ends, with its state, failing tests and failed log path', async () => {
    const h = harness(
      [
        ok(), // before the push: gh works, no run yet
        ok(), // after the push: not started
        ok(run([job(1, 'linux', 'running'), job(2, 'windows', 'running')], 'running')),
        ok(run([job(1, 'linux', 'failed'), job(2, 'windows', 'running')], 'running')),
        ok(run([job(1, 'linux', 'failed'), job(2, 'windows', 'passed')], 'failed')),
      ],
      { failedLog: FAILED_LOG },
    );
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(r.exitCode, 1, r.stdout);

    const linux = h.said.findIndex((l) => l.startsWith('job linux: failed'));
    const windows = h.said.findIndex((l) => l.startsWith('job windows: passed'));
    assert.ok(linux !== -1 && windows !== -1 && linux < windows, h.said.join('\n'));
    // linux's line was printed on the read that showed windows still running: before the run ended.
    assert.ok(h.saidAtRead[h.saidAtRead.length - 1].some((l) => l.startsWith('job linux: failed')), 'printed before the last read');
    assert.ok(!h.saidAtRead[h.saidAtRead.length - 1].some((l) => l.startsWith('job windows')));
    assert.match(h.said[linux], /failing tests:\n\s+- bw validate: push\n\s+- other suite/);
    const log = /log: (.+)$/m.exec(h.said[linux])?.[1];
    assert.ok(log && fs.readFileSync(log, 'utf8').includes('bw validate: push'), `the failed log is on disk: ${h.said[linux]}`);
    assert.strictEqual(h.said.filter((l) => l.startsWith('job linux')).length, 1, 'each job is printed once');
  });

  test('failingTestsFromLog reads mocha, node:test and tap failures once each, without GitHub\'s job, step and time prefix', () => {
    assert.deepStrictEqual(failingTestsFromLog(FAILED_LOG), ['bw validate: push', 'other suite']);
    assert.deepStrictEqual(failingTestsFromLog('✖ a b (12.5ms)\nnot ok 3 - c d\nok 1 - fine'), ['a b', 'c d']);
  });

  test('runsFor keeps the runs on the commit for the named workflow, by file name or name, and any workflow when none is named', () => {
    const other = { ...run([], 'passed'), id: 8, name: 'Release' };
    const elsewhere = run([], 'passed', 'deadbeef');
    const all = [run([], 'passed'), other, elsewhere];
    assert.deepStrictEqual(runsFor(all, SHA, TABLE[0]).map((r) => r.id), [7]);
    assert.deepStrictEqual(runsFor(all, SHA, { name: 'githubCi', commands: [], trigger: 'manual', runsOn: 'githubCi' }).map((r) => r.id), [7, 8]);
  });
});

suite('bw validate: ci result (bw-tfwx.4)', () => {
  test('a green run ends with passed (exit 0) and the result is recorded for the pushed commit and tree', async () => {
    const h = harness([ok(), ok(run([job(1, 'linux', 'running')], 'running')), ok(run([job(1, 'linux', 'passed')], 'passed'))]);
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci', reason: 'before handoff' }, h.deps);
    assert.strictEqual(r.exitCode, 0, r.stdout);
    assert.match(r.stdout, /^passed: ci on c0ffee1 \(GitHub CI\)/m);
    const [kept] = await listValidationResults(h.dir);
    assert.deepStrictEqual([kept.validation, kept.state, kept.commit, kept.tree, kept.where, kept.requestedBy], ['ci', 'passed', SHA, 'tree-1', 'github-ci', 'agent']);
    const result = h.events.filter((e) => e.kind === 'validation' && e.edge === 'result');
    assert.deepStrictEqual(result.map((e) => e.kind === 'validation' && e.state), ['passed']);
    assert.deepStrictEqual(h.pushes, [['/wt/bw-v', 'bead/bw-v']]);
  });

  test('a red run ends with failed (exit 1), its failing tests and log, and records the failed result', async () => {
    const h = harness([ok(), ok(run([job(1, 'linux', 'failed')], 'failed'))], { failedLog: FAILED_LOG });
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(r.exitCode, 1, r.stdout);
    assert.match(r.stdout, /^failed: ci on c0ffee1/m);
    assert.match(r.stdout, /- bw validate: push/);
    const [kept] = await listValidationResults(h.dir);
    assert.strictEqual(kept.state, 'failed');
    assert.deepStrictEqual(kept.failingTests, ['bw validate: push', 'other suite']);
    assert.ok(kept.logPath && fs.existsSync(kept.logPath));
  });

  test('a validation that names one job is judged by that job alone, and a second request on the same tree reuses the result without pushing', async () => {
    const h = harness([ok(), ok(run([job(1, 'linux', 'passed'), job(2, 'windows', 'failed')], 'failed'))], { failedLog: FAILED_LOG });
    const first = await requestValidation({ beadId: 'bw-v', validation: 'ci-linux' }, h.deps);
    assert.strictEqual(first.exitCode, 0, first.stdout);
    const again = await requestValidation({ beadId: 'bw-v', validation: 'ci-linux' }, h.deps);
    assert.match(again.stdout, /^reused: ci-linux already passed/m);
    assert.strictEqual(h.pushes.length, 1);
  });

  test('a cancelled run ends stopped (exit 1) and is kept as cancelled, never as a pass', async () => {
    const h = harness([ok(), ok(run([job(1, 'linux', 'stopped')], 'stopped'))]);
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(r.exitCode, 1);
    assert.match(r.stdout, /^stopped:/m);
    assert.deepStrictEqual((await listValidationResults(h.dir)).map((x) => x.state), ['cancelled']);
  });
});

suite('bw validate: ci unavailable (bw-tfwx.4)', () => {
  const unavailable = (r: { exitCode: number; stdout: string }): void => {
    assert.strictEqual(r.exitCode, 2, r.stdout);
    assert.match(r.stdout, /^unavailable: /m);
    assert.match(r.stdout, /no result was recorded/);
  };

  test('with gh missing the request says so, pushes nothing and records no result', async () => {
    const h = harness([{ ok: false, why: 'gh-missing', message: 'gone' }]);
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    unavailable(r);
    assert.match(r.stdout, /gh is not installed/);
    assert.deepStrictEqual(h.pushes, []);
    assert.deepStrictEqual(await listValidationResults(h.dir), []);
  });

  test('with gh signed out the request says so and records no result', async () => {
    const h = harness([{ ok: false, why: 'signed-out', message: 'out' }]);
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    unavailable(r);
    assert.match(r.stdout, /signed out/);
    assert.deepStrictEqual(await listValidationResults(h.dir), []);
    const res = h.events.find((e) => e.kind === 'validation' && e.edge === 'result');
    assert.strictEqual(res?.kind === 'validation' && res.state, 'unavailable');
  });

  test('when no run starts within two minutes the request says so after pushing, and records no result', async () => {
    const h = harness([ok()]);
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    unavailable(r);
    assert.match(r.stdout, /no run started for c0ffee1 within 120 seconds/);
    assert.strictEqual(h.pushes.length, 1);
    assert.deepStrictEqual(await listValidationResults(h.dir), []);
  });

  test('a run for another commit does not count as the run for this one', async () => {
    const h = harness([ok(run([job(1, 'linux', 'passed')], 'passed', 'deadbeef'))]);
    unavailable(await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps));
  });

  test('a push that origin refuses, or that is not at the latest commit, is unavailable and records no result', async () => {
    const refused = harness([ok()], { pushThrows: 'not an ancestor' });
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, refused.deps);
    unavailable(r);
    assert.match(r.stdout, /push of bead\/bw-v failed \(not an ancestor\)/);
    const behind = harness([ok()], { pushTip: 'abc1234deadbeef' });
    unavailable(await requestValidation({ beadId: 'bw-v', validation: 'ci' }, behind.deps));
    assert.deepStrictEqual(await listValidationResults(behind.dir), []);
  });

  test('uncommitted changes are refused before anything is pushed', async () => {
    const h = harness([ok()], { dirty: true });
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(r.exitCode, 2);
    assert.match(r.stdout, /uncommitted changes/);
    assert.deepStrictEqual(h.pushes, []);
  });
});
