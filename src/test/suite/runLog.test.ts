import * as assert from 'assert';
import { EventEmitter } from 'events';
import * as path from 'path';

// The same plain-JS module src/test/suite/index.ts uses to append this tier's own run line (bw-eawb).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const testLog = require('../../../scripts/test-log.js') as {
  trackMochaRun(runner: EventEmitter, root?: string): { counts: { passed: number; failed: number; skipped: number }; failingTests: string[]; perFile(): { file: string; durationMs: number; timedOut: boolean }[] };
  isMochaTimeout(err: unknown): boolean;
};

suite('run log: per-file durations for the unit tier (bw-eawb)', () => {
  const root = path.resolve(__dirname, '../../../');
  const test_ = (title: string, file: string, duration: number) => ({ file: path.join(root, file), duration, fullTitle: () => title });

  test('the unit tier tallies per-file durations in kit\'s shape, flagging a file with a timed-out test', () => {
    const runner = new EventEmitter();
    const tracked = testLog.trackMochaRun(runner, root);
    runner.emit('pass', test_('one', 'out/test/suite/a.test.js', 40));
    runner.emit('fail', test_('two', 'out/test/suite/a.test.js', 2000), Object.assign(new Error('Timeout of 2000ms exceeded.'), { code: 'ERR_MOCHA_TIMEOUT' }));
    runner.emit('pass', test_('three', 'out/test/suite/b.test.js', 7));
    assert.deepStrictEqual(tracked.counts, { passed: 2, failed: 1, skipped: 0 });
    assert.deepStrictEqual(tracked.perFile(), [
      { file: 'out/test/suite/a.test.js', durationMs: 2040, timedOut: true },
      { file: 'out/test/suite/b.test.js', durationMs: 7, timedOut: false },
    ]);
  });

  test('an assertion failure is not a timeout', () => {
    assert.strictEqual(testLog.isMochaTimeout(new assert.AssertionError({ message: 'expected 1 to equal 2' })), false);
    assert.strictEqual(testLog.isMochaTimeout(new Error('Timeout of 30000ms exceeded. For async tests and hooks, ensure "done()" is called')), true);
  });
});
