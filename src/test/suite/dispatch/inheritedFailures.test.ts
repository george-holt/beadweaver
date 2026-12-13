import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BeadEvent } from '../../../dispatch/events';
import type { CiHost, CiJob, CiReading, CiRun } from '../../../dispatch/githubCi';
import { splitInherited } from '../../../dispatch/mainBaseline';
import type { CiValidatePorts } from '../../../dispatch/validateGithubCi';
import { requestValidation, type ValidateDeps } from '../../../dispatch/validateRequest';
import { listValidationResults } from '../../../dispatch/validationResults';
import type { Validation } from '../../../dispatch/validations';
import { MemoryBackend, queuedBead } from '../../fakes/memoryBackend';

/** bw-tfwx.6: a failure already red on the target is reported as not the bead's, on GitHub CI and on this computer. */

const SHA = 'c0ffee1234567890';
const CI: Validation = { name: 'ci', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml', agentMayRequest: true };
const LOCAL: Validation = { name: 'unit', commands: ['npm test'], trigger: 'manual', agentMayRequest: true };

const log = (...names: string[]): string => names.map((n, i) => `linux\tUnit tests\t2026-12-12T10:00:0${i}.0Z   ${i + 1}) ${n}`).join('\n');
const job = (id: number, state: CiJob['state']): CiJob => ({ id, name: 'linux', state });
const run = (id: number, branch: string, sha: string, state: CiRun['state'], jobs: CiJob[]): CiRun => ({ id, name: 'CI', state, url: `https://github.test/run/${id}`, branch, sha, createdAt: 'x', jobs });

interface Harness {
  deps: ValidateDeps;
  said: string[];
  events: BeadEvent[];
  dir: string;
}

/** `logs` is the failed log by job id; `runs` what gh lists (newest first). */
function ciHarness(runs: CiRun[], logs: Record<number, string>, baseline?: (worktree: string, v: Validation) => Promise<readonly string[] | undefined>): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-inherited-'));
  const h: Harness = { deps: undefined as unknown as ValidateDeps, said: [], events: [], dir };
  const host: CiHost = {
    async runs(): Promise<CiReading> {
      return { ok: true, runs };
    },
    async failedLog(_runId, jobId) {
      return { ok: true, text: logs[jobId] ?? '' };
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
  h.deps = {
    backend: new MemoryBackend([queuedBead('bw-v', '/wt/bw-v')]),
    events: { record: async (_id, e) => void h.events.push(e) },
    table: () => [CI, LOCAL],
    inspect: async () => ({ commit: SHA, tree: 'tree-1', dirty: false }),
    resultsDir: async () => dir,
    run: async () => ({ failingTests: ['x'], failedCommands: ['npm test'] }),
    ci,
    ...(baseline ? { baseline } : {}),
  };
  return h;
}

suite('inherited failures: split (bw-tfwx.6 AC1)', () => {
  test('splitInherited separates tests that fail newly from tests already failing on the target', () => {
    assert.deepStrictEqual(splitInherited(['a', 'b', 'c'], ['b', 'z']), { newlyFailing: ['a', 'c'], inherited: ['b'], compared: true });
  });

  test('a failed GitHub CI result lists what fails newly and what is already red on the target latest finished run', async () => {
    const h = ciHarness(
      [
        run(2, 'bead/bw-v', SHA, 'failed', [job(20, 'failed')]),
        run(1, 'main', 'aaaa', 'failed', [job(10, 'failed')]),
      ],
      { 20: log('old flake', 'new break'), 10: log('old flake') },
    );
    const out = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(out.exitCode, 1, out.stdout);
    assert.match(out.stdout, /^failed: ci on c0ffee1/);
    assert.match(out.stdout, /new with this bead:\n {2}- new break/);
    assert.match(out.stdout, /already failing on main, not this bead's:\n {2}- old flake/);
    assert.doesNotMatch(out.stdout, /new with this bead:[^]*- old flake[^]*already failing/);
    const kept = await listValidationResults(h.dir);
    assert.deepStrictEqual(kept[0].failingTests, ['new break']);
    assert.deepStrictEqual(kept[0].inheritedFailures, ['old flake']);
  });
});

suite('inherited failures: no new failures (bw-tfwx.6 AC2)', () => {
  test('a GitHub CI run whose only failures are already red on the target reads no new failures and passes', async () => {
    const h = ciHarness(
      [
        run(2, 'bead/bw-v', SHA, 'failed', [job(20, 'failed')]),
        run(1, 'main', 'aaaa', 'failed', [job(10, 'failed')]),
      ],
      { 20: log('old flake'), 10: log('old flake', 'another') },
    );
    const out = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(out.exitCode, 0, out.stdout);
    assert.match(out.stdout, /^passed: ci on c0ffee1 \(GitHub CI\): no new failures/);
    assert.match(out.stdout, /already failing on main, not this bead's:\n {2}- old flake/);
    const kept = await listValidationResults(h.dir);
    assert.strictEqual(kept[0].state, 'passed');
    assert.deepStrictEqual(kept[0].inheritedFailures, ['old flake']);
    const result = h.events.find((e) => e.kind === 'validation' && e.edge === 'result');
    assert.strictEqual(result?.kind === 'validation' && result.state, 'passed');
  });

  test('a failed job whose log names no test is never read as inherited', async () => {
    const h = ciHarness(
      [
        run(2, 'bead/bw-v', SHA, 'failed', [job(20, 'failed')]),
        run(1, 'main', 'aaaa', 'failed', [job(10, 'failed')]),
      ],
      { 20: 'linux\tBuild\t2026-12-12T10:00:00.0Z error TS2304: cannot find name', 10: log('old flake') },
    );
    const out = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(out.exitCode, 1, out.stdout);
    assert.match(out.stdout, /^failed:/);
  });

  test('a local run whose failing tests are all already red on the target reads no new failures and passes', async () => {
    const h = ciHarness([], {}, async () => ['x', 'y']);
    const out = await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    assert.strictEqual(out.exitCode, 0, out.stdout);
    assert.match(out.stdout, /^passed: unit on c0ffee1: no new failures/);
  });
});

suite('inherited failures: no baseline (bw-tfwx.6 AC3)', () => {
  test('with no finished run on the target every failure is the bead and the report says no comparison was possible', async () => {
    const h = ciHarness(
      [
        run(2, 'bead/bw-v', SHA, 'failed', [job(20, 'failed')]),
        run(1, 'main', 'aaaa', 'running', [job(10, 'running')]),
      ],
      { 20: log('old flake') },
    );
    const out = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(out.exitCode, 1, out.stdout);
    assert.match(out.stdout, /no comparison was possible: no finished run on main/);
    assert.match(out.stdout, /new with this bead:\n {2}- old flake/);
  });

  test('splitInherited with no baseline counts every failure as the bead', () => {
    assert.deepStrictEqual(splitInherited(['a'], undefined), { newlyFailing: ['a'], inherited: [], compared: false });
  });
});

suite('inherited failures: local (bw-tfwx.6 AC4)', () => {
  test('a local run splits new failures from those already red on the target, and one new failure keeps it failed', async () => {
    const h = ciHarness([], {}, async () => ['y']);
    const out = await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    assert.strictEqual(out.exitCode, 1, out.stdout);
    assert.match(out.stdout, /new with this bead:\n {2}- x/);
  });

  test('a local run with no baseline says no comparison was possible and counts every failure as the bead', async () => {
    const h = ciHarness([], {}, async () => undefined);
    const out = await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    assert.strictEqual(out.exitCode, 1, out.stdout);
    assert.match(out.stdout, /no comparison was possible/);
  });

  test('a local run with no baseline port keeps the earlier report', async () => {
    const h = ciHarness([], {});
    const out = await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    assert.strictEqual(out.exitCode, 1, out.stdout);
    assert.match(out.stdout, /^failed: unit/);
    assert.match(out.stdout, /failing tests:\n {2}- x/);
  });
});
