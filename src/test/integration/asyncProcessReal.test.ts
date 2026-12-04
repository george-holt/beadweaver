import * as assert from 'assert';
import { runBuffer, runText } from '../../backend/gitAsync';

/**
 * bw-qmry AC1, with a real child process (the unit tier may not start one): while a command that takes 300 ms runs,
 * the event loop keeps turning, which a `spawnSync` would not allow. The unit tier covers the converted callers
 * with slow fakes (src/test/suite/dispatch/noSyncProcess.test.ts).
 */
suite('async process helpers keep the host answering (real child, bw-qmry)', () => {
  const SLOW_MS = 300;
  const sleeper = ['-e', `setTimeout(() => process.stdout.write('done'), ${SLOW_MS})`];

  async function turnsWhile<T>(work: Promise<T>): Promise<{ result: T; turns: number }> {
    let turns = 0;
    const timer = setInterval(() => turns++, 5);
    try {
      return { result: await work, turns };
    } finally {
      clearInterval(timer);
    }
  }

  test('runText: a 300 ms child leaves the event loop running', async () => {
    const { result, turns } = await turnsWhile(runText(process.execPath, sleeper));
    assert.strictEqual(result, 'done');
    assert.ok(turns >= 10, `the loop turned ${turns} times in ${SLOW_MS} ms`);
  });

  test('runBuffer: the same, and a failing command answers undefined rather than throwing', async () => {
    const { result, turns } = await turnsWhile(runBuffer(process.execPath, sleeper));
    assert.strictEqual(result?.toString('utf8'), 'done');
    assert.ok(turns >= 10, `the loop turned ${turns} times in ${SLOW_MS} ms`);
    assert.strictEqual(await runBuffer(process.execPath, ['-e', 'process.exit(3)']), undefined);
  });

  test('runText rejects on a non-zero exit and on the timeout', async () => {
    await assert.rejects(runText(process.execPath, ['-e', 'process.exit(3)']));
    await assert.rejects(runText(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { timeoutMs: 100 }));
  });
});
