import * as assert from 'assert';
import type { CiJob, CiReading, CiRun, CiState } from '../../../dispatch/githubCi';
import { ciOfCommit, mergeCiVerdict, requiredCiJobs, requiredCiJobsVerdict, type CommitCi, type MergeCiVerdict } from '../../../dispatch/ciGate';
import type { Validation } from '../../../dispatch/validations';
import { defaultProjectSettings, parseProjectSettings, validationsOf } from '../../../settings/projectSettings';

// bw-skty: Merge waits for a green CI run on the bead's branch when the project turns it on, and a project without it behaves
// as before.

const job = (name: string, state: CiState): CiJob => ({ id: name.length, name, state });
const run = (sha: string, state: CiState, jobs: CiJob[] = [], over: Partial<CiRun> = {}): CiRun => ({
  id: 1,
  name: 'CI',
  state,
  url: 'https://example.invalid/run/1',
  branch: 'bead/bw-x',
  sha,
  createdAt: '2026-12-09T00:00:00Z',
  jobs,
  ...over,
});
const reading = (...runs: CiRun[]): CiReading => ({ ok: true, runs });

suite('ciGate: Merge gate (bw-skty AC2)', () => {
  test('green CI on the branch tip offers Merge', () => {
    const ci = ciOfCommit(reading(run('tip1', 'passed')), 'tip1');
    assert.deepStrictEqual(ci, { state: 'green' });
    assert.deepStrictEqual(mergeCiVerdict(true, ci), { offered: true });
  });

  test('red CI refuses Merge and names the failing job', () => {
    const ci = ciOfCommit(reading(run('tip1', 'failed', [job('unit', 'passed'), job('kit', 'failed')])), 'tip1');
    assert.deepStrictEqual(ci, { state: 'red', failing: ['kit'] });
    const v = mergeCiVerdict(true, ci);
    assert.strictEqual(v.offered, false);
    assert.match((v as { message: string }).message, /kit/);
  });

  test('a run still going refuses Merge and says to wait', () => {
    const ci = ciOfCommit(reading(run('tip1', 'running')), 'tip1');
    assert.deepStrictEqual(ci, { state: 'running' });
    const v = mergeCiVerdict(true, ci);
    assert.strictEqual(v.offered, false);
    assert.match((v as { message: string }).message, /still running/);
  });

  test('no run on this commit (a green run on an older tip does not count) refuses Merge', () => {
    const ci = ciOfCommit(reading(run('older', 'passed')), 'tip1');
    assert.deepStrictEqual(ci, { state: 'none' });
    assert.strictEqual(mergeCiVerdict(true, ci).offered, false);
  });

  test('every workflow on the commit must be green: one red among greens is red', () => {
    const ci = ciOfCommit(reading(run('tip1', 'passed', [], { id: 1, name: 'CI' }), run('tip1', 'failed', [], { id: 2, name: 'Lint' })), 'tip1');
    assert.deepStrictEqual(ci, { state: 'red', failing: ['Lint'] });
  });

  test('the newest run of a workflow wins over a stale red one of the same name', () => {
    const ci = ciOfCommit(reading(run('tip1', 'passed', [], { id: 9 }), run('tip1', 'failed', [], { id: 3 })), 'tip1');
    assert.deepStrictEqual(ci, { state: 'green' });
  });

  test('GitHub unreadable refuses Merge with the reason', () => {
    const ci = ciOfCommit({ ok: false, why: 'gh-missing', message: 'gh missing' }, 'tip1');
    assert.strictEqual(ci.state, 'unreadable');
    const v = mergeCiVerdict(true, ci);
    assert.strictEqual(v.offered, false);
    assert.match((v as { message: string }).message, /gh is not installed/);
  });

  test('the setting off: Merge is offered whatever CI says', () => {
    const cases: CommitCi[] = [{ state: 'red', failing: ['kit'] }, { state: 'running' }, { state: 'none' }];
    for (const ci of cases) {
      assert.deepStrictEqual(mergeCiVerdict(false, ci), { offered: true });
    }
  });
});

// bw-fqhc: one named GitHub CI job (the Linux unit run) can be required at Merge on its own, whether or not `githubCi` is on.
const unitLinux: Validation = { name: 'unit-linux', commands: [], trigger: 'event', on: 'bead.merge-gate', runsOn: 'githubCi', workflow: 'ci.yml', job: 'unit-linux' };
const unitVerdict = (r: CiReading, table: Validation[] = [unitLinux]) => requiredCiJobsVerdict(table, r, 'tip1');
const refusal = (v: MergeCiVerdict) => (v as { message: string }).message;

suite('ciGate: a required GitHub CI job at Merge (bw-fqhc AC2-4)', () => {
  test('AC4: the job green on the tip offers Merge, whatever the other jobs say', () => {
    const r = reading(run('tip1', 'failed', [job('unit-linux', 'passed'), job('kit-tests (windows-latest)', 'failed')]));
    assert.deepStrictEqual(unitVerdict(r), { offered: true });
  });

  test('AC2: the job red refuses Merge and names it', () => {
    const v = unitVerdict(reading(run('tip1', 'failed', [job('unit-linux', 'failed')])));
    assert.strictEqual(v.offered, false);
    assert.match(refusal(v), /unit-linux/);
    assert.match(refusal(v), /failed/);
  });

  test('AC2: the job running (or queued) refuses Merge and names it', () => {
    for (const state of ['running', 'waiting'] as const) {
      const v = unitVerdict(reading(run('tip1', 'running', [job('unit-linux', state)])));
      assert.strictEqual(v.offered, false);
      assert.match(refusal(v), /unit-linux/);
      assert.match(refusal(v), /still running/);
    }
  });

  test('AC2: the job missing on the tip refuses Merge and names it: no run on that commit, a run without the job, an older tip', () => {
    for (const r of [reading(), reading(run('tip1', 'passed', [job('other', 'passed')])), reading(run('older', 'passed', [job('unit-linux', 'passed')]))]) {
      const v = unitVerdict(r);
      assert.strictEqual(v.offered, false);
      assert.match(refusal(v), /unit-linux/);
      assert.match(refusal(v), /not run|no job/);
    }
  });

  test('AC2: GitHub unreadable refuses Merge, naming the job', () => {
    const v = unitVerdict({ ok: false, why: 'signed-out', message: 'x' });
    assert.strictEqual(v.offered, false);
    assert.match(refusal(v), /unit-linux/);
    assert.match(refusal(v), /signed out/);
  });

  test('AC2: a job of another workflow with the same name does not count', () => {
    const v = unitVerdict(reading(run('tip1', 'passed', [job('unit-linux', 'passed')], { name: 'Lint' })));
    assert.strictEqual(v.offered, false);
  });

  test('the workflow may be named by file or by name, and the newest run of it wins', () => {
    const newer = run('tip1', 'passed', [job('unit-linux', 'passed')], { id: 9 });
    const stale = run('tip1', 'failed', [job('unit-linux', 'failed')], { id: 3 });
    for (const workflow of ['ci.yml', 'CI', '.github/workflows/ci.yml']) {
      assert.deepStrictEqual(unitVerdict(reading(stale, newer), [{ ...unitLinux, workflow }]), { offered: true }, workflow);
    }
  });

  test('AC3/AC4: nothing required, or only validations that are not a required GitHub CI job: Merge is offered', () => {
    assert.deepStrictEqual(requiredCiJobsVerdict([], { ok: false, why: 'gh-missing', message: 'x' }, 'tip1'), { offered: true });
    const others: Validation[] = [
      { ...unitLinux, on: 'bead.merged' },
      { ...unitLinux, trigger: 'manual' },
      { name: 'gate', commands: ['npm test'], trigger: 'event', on: 'bead.merge-gate' },
    ];
    assert.deepStrictEqual(requiredCiJobsVerdict(others, { ok: false, why: 'gh-missing', message: 'x' }, 'tip1'), { offered: true });
  });

  test('AC3: the requirement is read from the table, not from `githubCi`: the setting is off in the project that requires it', () => {
    const settings = parseProjectSettings({ validations: [{ name: 'unit-linux', runsOn: 'githubCi', workflow: 'ci.yml', job: 'unit-linux', trigger: 'event', on: 'bead.merge-gate' }] });
    assert.strictEqual('githubCi' in settings, false);
    assert.deepStrictEqual(requiredCiJobs(validationsOf(settings)).map((v) => v.name), ['unit-linux']);
    assert.strictEqual(unitVerdict(reading(run('tip1', 'running', [job('unit-linux', 'running')])), validationsOf(settings)).offered, false);
  });
});

suite('ciGate: setting default (bw-skty AC3)', () => {
  test('a project that does not name githubCi has it off, as before', () => {
    assert.strictEqual('githubCi' in defaultProjectSettings(), false);
    assert.strictEqual('githubCi' in parseProjectSettings({}), false);
    assert.strictEqual('githubCi' in parseProjectSettings({ githubCi: 'yes' }), false);
    assert.strictEqual('githubCi' in parseProjectSettings({ githubCi: false }), false);
  });

  test('githubCi: true turns it on', () => {
    assert.strictEqual(parseProjectSettings({ githubCi: true }).githubCi, true);
  });
});
