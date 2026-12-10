import * as assert from 'assert';
import type { CiJob, CiReading, CiRun, CiState } from '../../../dispatch/githubCi';
import { ciOfCommit, mergeCiVerdict, type CommitCi } from '../../../dispatch/ciGate';
import { defaultProjectSettings, parseProjectSettings } from '../../../settings/projectSettings';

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
