import * as assert from 'assert';
import { EventEmitter } from 'events';
import Mocha from 'mocha';
import * as path from 'path';

// The same plain-JS module src/test/suite/index.ts uses to append this tier's own run line (bw-eawb).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const testLog = require('../../../scripts/test-log.js') as {
  trackMochaRun(runner: EventEmitter, root?: string): { counts: { passed: number; failed: number; skipped: number }; failingTests: string[]; failures: { test: string; message: string; stack?: string }[]; perFile(): { file: string; durationMs: number; timedOut: boolean }[] };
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

  // bw-xscq AC1: what this tier's index.ts passes to appendRun as `failures`, from a real mocha Runner.
  test('a failing test keeps its error message and stack frames', async () => {
    const suite = new Mocha.Suite('outer');
    suite.addTest(new Mocha.Test('breaks', function breaksHere() {
      throw new Error('unit boom');
    }));
    const runner = new Mocha.Runner(suite, {});
    const tracked = testLog.trackMochaRun(runner, root);
    await new Promise<void>((resolve) => runner.run(() => resolve()));
    assert.deepStrictEqual(tracked.failingTests, ['outer breaks']);
    assert.strictEqual(tracked.failures[0].test, 'outer breaks');
    assert.strictEqual(tracked.failures[0].message, 'unit boom');
    assert.match(tracked.failures[0].stack ?? '', /^\s+at .*breaksHere/);
  });

  test('mocha\'s "Uncaught error outside test suite" keeps the uncaught error\'s message and stack', () => {
    // A root suite, as every real run has: its title is not part of a test's full title.
    const rootSuite = new Mocha.Suite('');
    rootSuite.root = true;
    const runner = new Mocha.Runner(rootSuite, {});
    const tracked = testLog.trackMochaRun(runner, root);
    // Mocha's own path for an error thrown while no test is running (here: before the run started).
    runner.uncaught(new Error('stray outside any test'));
    assert.deepStrictEqual(tracked.failingTests, ['Uncaught error outside test suite']);
    assert.strictEqual(tracked.failures[0].message, 'stray outside any test');
    assert.match(tracked.failures[0].stack ?? '', /runLog\.test\.js/);
  });

  test('an assertion failure is not a timeout', () => {
    assert.strictEqual(testLog.isMochaTimeout(new assert.AssertionError({ message: 'expected 1 to equal 2' })), false);
    assert.strictEqual(testLog.isMochaTimeout(new Error('Timeout of 30000ms exceeded. For async tests and hooks, ensure "done()" is called')), true);
  });
});
