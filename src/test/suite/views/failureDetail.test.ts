import * as assert from 'assert';
import * as path from 'path';
import { copyFailureText, firstRepoFrame, parseStack } from '../../../dispatch/failureDetail';
import { logFailuresForStep } from '../../../dispatch/stepTests';
import type { FinishedRun } from '../../../dispatch/backgroundRuns';

// bw-hxaa: what a failed test row does with the run log's record of the failure (plain node, no vscode).

const ROOT = path.resolve('/work/repo');
const inRepo = (f: string): string => path.join(ROOT, f);
const STACK = [
  `    at Context.<anonymous> (${inRepo('src/test/a.test.ts')}:42:10)`,
  `    at process.processImmediate (node:internal/timers:476:21)`,
  `    at Object.run (${inRepo('node_modules/mocha/lib/runner.js')}:10:5)`,
  `    at deep (${inRepo('src/x.ts')}:7:3)`,
].join('\n');

suite('copy failure (bw-hxaa)', () => {
  test('copy failure: the title, the message and the first three stack frames', () => {
    const text = copyFailureText({ test: 'queue lands the bead', message: 'Expected values to be strictly equal', stack: STACK });
    assert.deepStrictEqual(text.split('\n'), [
      'queue lands the bead',
      'Expected values to be strictly equal',
      `    at Context.<anonymous> (${inRepo('src/test/a.test.ts')}:42:10)`,
      '    at process.processImmediate (node:internal/timers:476:21)',
      `    at Object.run (${inRepo('node_modules/mocha/lib/runner.js')}:10:5)`,
    ]);
  });

  test('copy failure: a failure with no message or stack is its title alone', () => {
    assert.strictEqual(copyFailureText({ test: 'bare' }), 'bare');
  });
});

suite('failure detail (bw-hxaa)', () => {
  test('a stack is read into frames with their function, file, line and column', () => {
    const frames = parseStack(STACK);
    assert.strictEqual(frames.length, 4);
    assert.deepStrictEqual(frames[0], { label: 'Context.<anonymous>', file: inRepo('src/test/a.test.ts'), line: 42, column: 10 });
  });

  test('the first repo frame skips node internals and node_modules', () => {
    const own = firstRepoFrame(STACK, [ROOT]);
    assert.strictEqual(own?.file, inRepo('src/test/a.test.ts'));
    assert.strictEqual(firstRepoFrame(STACK.split('\n').slice(1, 3).join('\n'), [ROOT]), undefined, 'only node and node_modules frames: no source to go to');
    assert.strictEqual(firstRepoFrame(STACK, [path.resolve('/elsewhere')]), undefined, 'a frame outside the roots is not the repo\'s');
    assert.strictEqual(firstRepoFrame(undefined, [ROOT]), undefined);
  });

  test('the run log\'s message, stack and expected and actual values reach the failed test', () => {
    const line: FinishedRun = {
      id: 'x', endedAt: 1000, tier: 'unit', command: 'npm test', source: 'verify', beads: [], durationMs: 1, passed: 0, failed: 2,
      failingTests: ['a', 'b'],
      failures: [{ test: 'a', message: 'm', stack: STACK, expected: '1', actual: '2' }],
    };
    const tests = logFailuresForStep({ command: 'npm test', startedAt: 0, endedAt: 2000 }, 'verify', [line]);
    assert.deepStrictEqual(tests, [{ name: 'a', message: 'm', stack: STACK, expected: '1', actual: '2' }, { name: 'b' }]);
  });
});
