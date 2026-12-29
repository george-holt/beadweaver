import * as assert from 'assert';
import { foldChecks, waitForChecks, type ChecksHost, type ChecksState } from '../../../dispatch/landChecks';

suite('A cancelled GitHub check is not a failed one (bw-nqnp)', () => {
  const run = (name: string, conclusion: string) => ({ name, status: 'completed', conclusion });

  test('only a cancelled check: the state is cancelled, with nothing failing', () => {
    assert.deepStrictEqual(foldChecks([run('build', 'success'), run('latency-bench (macos-latest)', 'cancelled')], []), {
      state: 'cancelled',
      cancelled: ['latency-bench (macos-latest)'],
      pending: [],
    });
  });

  test('a failure next to a cancelled check: failed, and the cancelled one is kept apart', () => {
    assert.deepStrictEqual(foldChecks([run('build', 'failure'), run('bench', 'cancelled'), { name: 'lint', status: 'in_progress' }], []), {
      state: 'failed',
      failing: ['build'],
      cancelled: ['bench'],
      pending: ['lint'],
    });
  });

  test('a plain failure is named without a suffix; another conclusion is said in words', () => {
    const folded = foldChecks([run('build', 'failure'), run('e2e', 'timed_out')], [{ context: 'ci/a', state: 'failure' }, { context: 'ci/b', state: 'error' }]);
    assert.deepStrictEqual(folded, { state: 'failed', failing: ['build', 'e2e (timed out)', 'ci/a', 'ci/b (error)'], cancelled: [], pending: [] });
  });

  test('the wait before landing ends at once on a cancelled check: not landed, and the reason says cancelled, not failed', async () => {
    let reads = 0;
    const host: ChecksHost = { read: async (): Promise<ChecksState> => (reads++, { state: 'cancelled', cancelled: ['bench'], pending: [] }) };
    let t = 0;
    const out = await waitForChecks(host, 'f'.repeat(40), { timeoutMs: 100, pollMs: 10, now: () => t, sleep: async (ms) => void (t += ms) });
    assert.deepStrictEqual(out, { ok: false, kind: 'failed', reason: "GitHub's checks did not finish on ffffffffffff: bench was cancelled" });
    assert.strictEqual(reads, 1);
  });

  test('the wait names what failed, and the cancelled checks after it', async () => {
    const host: ChecksHost = { read: async () => ({ state: 'failed', failing: ['build'], cancelled: ['bench', 'lint'], pending: [] }) };
    const out = await waitForChecks(host, 'f'.repeat(40), { timeoutMs: 100, pollMs: 10, now: () => 0, sleep: async () => undefined });
    assert.deepStrictEqual(out, { ok: false, kind: 'failed', reason: "GitHub's checks failed on ffffffffffff: build (bench, lint were cancelled)" });
  });
});
