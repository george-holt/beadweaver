import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BeadEvent } from '../../../dispatch/events';
import { causeSignature, checkCause, failureDetailsFromLog, groupByCause, knownFlaky } from '../../../dispatch/failureCauses';
import type { CiHost, CiJob, CiReading, CiRun } from '../../../dispatch/githubCi';
import type { CiValidatePorts } from '../../../dispatch/validateGithubCi';
import { requestValidation, type ValidateDeps, type ValidateRunResult } from '../../../dispatch/validateRequest';
import { listValidationResults, recordValidationResult, type ValidationResultInput } from '../../../dispatch/validationResults';
import type { Validation } from '../../../dispatch/validations';
import { MemoryBackend, queuedBead } from '../../fakes/memoryBackend';

/** bw-tfwx.7: failures grouped by cause, a known-flaky failure rerun once and recorded, and a cause required when asking again. */

const SHA = 'c0ffee1234567890';
const CI: Validation = { name: 'ci', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml', agentMayRequest: true };
const LOCAL: Validation = { name: 'unit', commands: ['npm test'], trigger: 'manual', agentMayRequest: true };

/** A mocha-style failed log: each test's number line, then its error, GitHub-prefixed. */
const log = (...fails: Array<[string, string]>): string =>
  fails.flatMap(([name, error], i) => [`linux\tUnit tests\t2026-12-12T10:00:0${i}.0Z   ${i + 1}) ${name}`, `linux\tUnit tests\t2026-12-12T10:00:0${i}.1Z       ${error}`]).join('\n');
const job = (id: number, state: CiJob['state']): CiJob => ({ id, name: 'linux', state });
const run = (id: number, branch: string, sha: string, state: CiRun['state'], jobs: CiJob[]): CiRun => ({ id, name: 'CI', state, url: `https://github.test/run/${id}`, branch, sha, createdAt: 'x', jobs });

interface Harness {
  deps: ValidateDeps;
  said: string[];
  events: BeadEvent[];
  dir: string;
  localRuns: number;
  reruns: number[];
}

/** `localRun` answers each local run in turn (the last one repeats); `runs` is what gh lists, by how many reads have been made since the last rerun. */
function harness(opts: { localRun?: ValidateRunResult[]; ciRuns?: (reads: number, reran: boolean) => CiRun[]; logs?: Record<number, string>; tree?: string } = {}): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-causes-'));
  const h: Harness = { deps: undefined as unknown as ValidateDeps, said: [], events: [], dir, localRuns: 0, reruns: [] };
  let reads = 0;
  const host: CiHost = {
    async runs(): Promise<CiReading> {
      reads += 1;
      return { ok: true, runs: opts.ciRuns ? opts.ciRuns(reads, h.reruns.length > 0) : [] };
    },
    async failedLog(_runId, jobId) {
      return { ok: true, text: opts.logs?.[jobId] ?? '' };
    },
    async rerun(runId) {
      h.reruns.push(runId);
      reads = 0;
      return true;
    },
  };
  const ci: CiValidatePorts = {
    host,
    push: async () => SHA,
    logsDir: async () => path.join(dir, 'ci-logs'),
    progress: (line) => void h.said.push(line),
    sleep: async () => undefined,
    now: () => 0,
    pollMs: 1,
    target: 'main',
  };
  const answers = opts.localRun ?? [{ failingTests: [], failedCommands: [] }];
  h.deps = {
    backend: new MemoryBackend([queuedBead('bw-v', '/wt/bw-v')]),
    events: { record: async (_id, e) => void h.events.push(e) },
    table: () => [CI, LOCAL],
    inspect: async () => ({ commit: SHA, tree: opts.tree ?? 'tree-1', dirty: false }),
    resultsDir: async () => dir,
    run: async () => answers[Math.min(h.localRuns++, answers.length - 1)],
    ci,
  };
  return h;
}

/** Results kept earlier, each a minute after the last so their order is the order written (the store sorts by time). */
let minutes = 0;
const earlier = (dir: string, input: Partial<ValidationResultInput> & Pick<ValidationResultInput, 'tree' | 'state'>): Promise<unknown> =>
  recordValidationResult(dir, { validation: 'unit', requestedBy: 'agent', beads: ['bw-v'], now: new Date(Date.now() - 3_600_000 + 60_000 * minutes++), ...input });

suite('failure causes: grouping', () => {
  test('failing tests with the same first error are one cause with a count, whatever path or number differs', () => {
    const causes = groupByCause([
      { name: 'a', error: "Error: EBUSY: resource busy, rmdir 'C:\\Users\\x\\wt-17\\a'" },
      { name: 'b', error: "Error: EBUSY: resource busy, rmdir 'C:\\Users\\x\\wt-42\\b'" },
      { name: 'c', error: "Error: EBUSY: resource busy, rmdir 'C:\\Users\\x\\wt-9\\c'" },
      { name: 'd', error: 'AssertionError: expected 1 to equal 2' },
      { name: 'e' },
    ]);
    assert.strictEqual(causes.length, 2);
    assert.strictEqual(causes[0].count, 3);
    assert.deepStrictEqual(causes[0].tests, ['a', 'b', 'c']);
    assert.strictEqual(causes[1].count, 1);
    assert.strictEqual(causeSignature('Error: at 0123abc def'), causeSignature('Error: at 9999999 def'));
  });

  test('a log gives each failing test its first error line, and a name shown twice is one test', () => {
    const text = [
      '  1) first',
      '  2) second',
      '  1) first:',
      '     Error: boom',
      '        at Object.<anonymous> (x.js:1:1)',
      '  2) second:',
      '     AssertionError: nope',
    ].join('\n');
    assert.deepStrictEqual(failureDetailsFromLog(text), [
      { name: 'first', error: 'Error: boom' },
      { name: 'second', error: 'AssertionError: nope' },
    ]);
  });

  test('a GitHub CI run of forty failing tests with one error is reported as one cause with a count of 40', async () => {
    const fails: Array<[string, string]> = Array.from({ length: 40 }, (_, i) => [`test ${i}`, `Error: EBUSY: resource busy, rmdir 'C:\\wt-${i}\\x'`]);
    const h = harness({
      ciRuns: () => [run(2, 'bead/bw-v', SHA, 'failed', [job(20, 'failed')])],
      logs: { 20: log(...fails) },
    });
    const out = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(out.exitCode, 1, out.stdout);
    assert.match(out.stdout, /failure causes:\n {2}- 40 tests: Error: EBUSY/);
    assert.strictEqual(out.stdout.match(/^ {2}- \d+ tests?:/gm)?.length, 1, out.stdout);
    const kept = await listValidationResults(h.dir);
    assert.strictEqual(kept[0].causes?.[0].count, 40);
  });

  test('a local run groups its failing tests by the first line of each message', async () => {
    const h = harness({
      localRun: [
        {
          failingTests: ['p', 'q', 'r'],
          failedCommands: ['npm test'],
          results: [
            { id: 'p', outcome: 'failed', message: 'Error: db locked\n  at x' },
            { id: 'q', outcome: 'failed', message: 'Error: db locked\n  at y' },
            { id: 'r', outcome: 'failed', message: 'Error: other' },
          ],
        },
      ],
    });
    const out = await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    assert.match(out.stdout, /- 2 tests: Error: db locked/);
    assert.match(out.stdout, /- 1 test: Error: other/);
  });
});

suite('failure causes: flaky rerun', () => {
  test('knownFlaky names a test that failed in one result and passed in another on the same tree', async () => {
    const h = harness();
    await earlier(h.dir, { tree: 't0', state: 'failed', failingTests: ['flake', 'solid'] });
    await earlier(h.dir, { tree: 't0', state: 'failed', failingTests: ['solid'] });
    assert.deepStrictEqual(knownFlaky(await listValidationResults(h.dir), 'unit', ['flake', 'solid', 'new']), ['flake']);
    assert.deepStrictEqual(knownFlaky(await listValidationResults(h.dir), 'other', ['flake']), []);
  });

  test('a local failure of a known-flaky test is run again once before it is reported', async () => {
    const h = harness({ localRun: [{ failingTests: ['flake'], failedCommands: ['npm test'] }, { failingTests: ['flake'], failedCommands: ['npm test'] }, { failingTests: [], failedCommands: [] }] });
    await earlier(h.dir, { tree: 't0', state: 'failed', failingTests: ['flake'] });
    await earlier(h.dir, { tree: 't0', state: 'passed' });
    const out = await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    assert.strictEqual(h.localRuns, 2, 'one run and one rerun, not a third');
    assert.strictEqual(out.exitCode, 1, out.stdout);
    assert.match(out.stdout, /failing tests:\n {2}- flake/);
  });

  test('a failure of a test not known to be flaky is run once', async () => {
    const h = harness({ localRun: [{ failingTests: ['solid'], failedCommands: ['npm test'] }] });
    await earlier(h.dir, { tree: 't0', state: 'failed', failingTests: ['flake'] });
    await earlier(h.dir, { tree: 't0', state: 'passed' });
    await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    assert.strictEqual(h.localRuns, 1);
  });

  test('a GitHub CI failure of a known-flaky test has its failed jobs rerun once and is judged on the rerun', async () => {
    const h = harness({
      ciRuns: (reads, reran) => {
        if (!reran) {
          return [run(2, 'bead/bw-v', SHA, 'failed', [job(20, 'failed')])];
        }
        return reads === 1 ? [run(2, 'bead/bw-v', SHA, 'running', [job(21, 'running')])] : [run(2, 'bead/bw-v', SHA, 'passed', [job(21, 'passed')])];
      },
      logs: { 20: log(['flake', 'Error: timed out']) },
    });
    await earlier(h.dir, { validation: 'ci', tree: 't0', state: 'failed', failingTests: ['flake'] });
    await earlier(h.dir, { validation: 'ci', tree: 't0', state: 'passed' });
    const out = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.deepStrictEqual(h.reruns, [2]);
    assert.strictEqual(out.exitCode, 0, out.stdout);
    assert.match(out.stdout, /^passed: ci on c0ffee1/);
    assert.ok(h.said.some((l) => /rerunning the failed jobs once: flake is known/.test(l)), h.said.join('\n'));
  });

  test('a GitHub CI failure that is not known flaky is never rerun', async () => {
    const h = harness({ ciRuns: () => [run(2, 'bead/bw-v', SHA, 'failed', [job(20, 'failed')])], logs: { 20: log(['solid', 'Error: x']) } });
    const out = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.deepStrictEqual(h.reruns, []);
    assert.strictEqual(out.exitCode, 1, out.stdout);
  });
});

suite('failure causes: flaky recorded', () => {
  test('a failure that passes on its rerun is recorded as flaky and the request passes', async () => {
    const h = harness({ localRun: [{ failingTests: ['flake'], failedCommands: ['npm test'] }, { failingTests: [], failedCommands: [] }] });
    await earlier(h.dir, { tree: 't0', state: 'failed', failingTests: ['flake'] });
    await earlier(h.dir, { tree: 't0', state: 'passed' });
    const out = await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    assert.strictEqual(out.exitCode, 0, out.stdout);
    assert.match(out.stdout, /^passed: unit on c0ffee1/);
    assert.match(out.stdout, /flaky, passed on a rerun and not counted against this bead:\n {2}- flake/);
    const kept = (await listValidationResults(h.dir)).filter((r) => r.tree === 'tree-1');
    assert.strictEqual(kept[kept.length - 1].state, 'passed');
    assert.deepStrictEqual(kept[kept.length - 1].flaky, ['flake']);
    assert.ok(kept.some((r) => r.state === 'failed'), 'the first, failed attempt is kept as history');
    const result = h.events.find((e) => e.kind === 'validation' && e.edge === 'result');
    assert.deepStrictEqual(result?.kind === 'validation' && result.flaky, ['flake']);
  });

  test('only the tests that passed on the rerun are flaky; one that fails again still counts against the bead', async () => {
    const h = harness({
      localRun: [
        { failingTests: ['flake', 'broken'], failedCommands: ['npm test'] },
        { failingTests: ['broken'], failedCommands: ['npm test'] },
      ],
    });
    await earlier(h.dir, { tree: 't0', state: 'failed', failingTests: ['flake'] });
    await earlier(h.dir, { tree: 't0', state: 'passed' });
    const out = await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    assert.strictEqual(out.exitCode, 1, out.stdout);
    assert.match(out.stdout, /failing tests:\n {2}- broken\n/);
    assert.match(out.stdout, /flaky, passed on a rerun[^\n]*\n {2}- flake/);
  });

  test('a GitHub CI failure that passes on its rerun is kept as flaky', async () => {
    const h = harness({
      ciRuns: (reads, reran) => (!reran ? [run(2, 'bead/bw-v', SHA, 'failed', [job(20, 'failed')])] : [run(2, 'bead/bw-v', SHA, reads === 1 ? 'running' : 'passed', [job(21, reads === 1 ? 'running' : 'passed')])]),
      logs: { 20: log(['flake', 'Error: timed out']) },
    });
    await earlier(h.dir, { validation: 'ci', tree: 't0', state: 'failed', failingTests: ['flake'] });
    await earlier(h.dir, { validation: 'ci', tree: 't0', state: 'passed' });
    await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    const kept = (await listValidationResults(h.dir)).filter((r) => r.tree === 'tree-1');
    assert.deepStrictEqual(kept[kept.length - 1].flaky, ['flake']);
    assert.strictEqual(kept[kept.length - 1].state, 'passed');
  });
});

suite('failure causes: fix reason', () => {
  const ask = (h: Harness, extra: { cause?: string; category?: string } = {}) => requestValidation({ beadId: 'bw-v', validation: 'unit', ...extra }, h.deps);

  test('asking again after a failed result without a cause and category is refused and nothing runs', async () => {
    const h = harness();
    await earlier(h.dir, { tree: 't0', state: 'failed', failingTests: ['x'] });
    const out = await ask(h);
    assert.strictEqual(out.exitCode, 2, out.stdout);
    assert.match(out.stdout, /^refused: .*--cause .*--category/);
    assert.strictEqual(h.localRuns, 0);
    const refused = h.events.find((e) => e.kind === 'validation' && e.edge === 'result');
    assert.strictEqual(refused?.kind === 'validation' && refused.state, 'refused');
  });

  test('a one-sentence cause and a category run the request and are written to the journal', async () => {
    const h = harness();
    await earlier(h.dir, { tree: 't0', state: 'failed', failingTests: ['x'] });
    const out = await ask(h, { cause: 'The parser dropped the last line of the file.', category: 'code' });
    assert.strictEqual(out.exitCode, 0, out.stdout);
    assert.strictEqual(h.localRuns, 1);
    const requested = h.events.find((e) => e.kind === 'validation' && e.edge === 'requested');
    assert.ok(requested?.kind === 'validation');
    assert.strictEqual(requested.cause, 'The parser dropped the last line of the file.');
    assert.strictEqual(requested.category, 'code');
  });

  test('an unknown category, a second sentence or a missing half is refused', async () => {
    for (const extra of [
      { cause: 'It broke.', category: 'bad-luck' },
      { cause: 'It broke. Then it broke again.', category: 'code' },
      { cause: 'It broke.' },
      { category: 'code' },
    ]) {
      const h = harness();
      await earlier(h.dir, { tree: 't0', state: 'failed' });
      const out = await ask(h, extra);
      assert.strictEqual(out.exitCode, 2, `${JSON.stringify(extra)}: ${out.stdout}`);
      assert.strictEqual(h.localRuns, 0);
    }
  });

  test('the first request, and a request after a pass, need no cause', async () => {
    const first = harness();
    assert.strictEqual((await ask(first)).exitCode, 0);
    const later = harness();
    await earlier(later.dir, { tree: 't0', state: 'passed' });
    assert.strictEqual((await ask(later)).exitCode, 0);
  });

  test('a failure by another bead does not ask this bead for a cause', async () => {
    const h = harness();
    await earlier(h.dir, { tree: 't0', state: 'failed', beads: ['bw-other'] });
    assert.strictEqual((await ask(h)).exitCode, 0);
  });

  test('checkCause accepts one sentence with a known category', () => {
    assert.deepStrictEqual(checkCause(' Timeout in the setup hook. ', 'flaky'), { ok: true, cause: 'Timeout in the setup hook.', category: 'flaky' });
  });
});
