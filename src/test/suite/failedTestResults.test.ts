import * as assert from 'assert';
import * as vscode from 'vscode';
import { FailedTestResults, type FailedTestArg } from '../../views/failedTestResults';

/**
 * bw-hxaa: a failed test of a finished run in VS Code's Test Results. No stable API reads back what the panel rendered
 * (docs/design/checks.md "Test Results"), so these pin the calls and the objects: the message, its values and location, the
 * file Go to Test opens, and that the controller offers nothing to run.
 */

const repo = vscode.Uri.file(__filename).fsPath.replace(/[\\/]out[\\/].*$/, '');
const here = __filename;
const arg = (over: Partial<FailedTestArg['failure']> = {}): FailedTestArg => ({
  runId: `run-${Math.random().toString(36).slice(2)}`,
  runName: 'Build and tests · bw-test',
  command: 'npm test',
  failure: {
    test: 'queue lands the bead',
    status: 'new',
    message: 'Expected values to be strictly equal',
    stack: `    at Context.<anonymous> (${here}:42:10)\n    at process.processImmediate (node:internal/timers:476:21)`,
    expected: 'landed',
    actual: 'parked',
    ...over,
  },
});

let seq = 0;
const make = (): FailedTestResults => new FailedTestResults(() => [repo], `beadweaver.test.failedTests.${++seq}`);

suite('failed test opens in test results', () => {
  let results: FailedTestResults;
  setup(() => {
    results = make();
  });
  teardown(async () => {
    results.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('failed test opens in test results with its message, expected and actual values and a location', async () => {
    await results.show(arg());
    assert.strictEqual(results.runsCreated, 1);
    const m = results.lastMessage;
    assert.ok(m, 'a message was reported for the failed test');
    assert.strictEqual(typeof m.message === 'string' ? m.message : m.message.value, 'Expected values to be strictly equal');
    assert.strictEqual(m.expectedOutput, 'landed');
    assert.strictEqual(m.actualOutput, 'parked');
    assert.strictEqual(m.location?.uri.fsPath, vscode.Uri.file(here).fsPath);
    assert.strictEqual(m.location?.range.start.line, 41, 'the stack\'s first repo frame, line 42, zero-based');
  });

  test('failed test opens in test results as a plain message when the runner recorded no values', async () => {
    await results.show(arg({ expected: undefined, actual: undefined }));
    assert.strictEqual(results.lastMessage?.expectedOutput, undefined);
  });

  test('failed test opens in test results once per click on a new test, and a second click on the same one reveals it', async () => {
    const a = arg();
    await results.show(a);
    await results.show(a);
    assert.strictEqual(results.runsCreated, 1, 'the same failure is not imported twice in a row');
    await results.show({ ...a, failure: { ...a.failure, test: 'queue parks on conflict' } });
    assert.strictEqual(results.runsCreated, 2);
  });
});

suite('go to test', () => {
  let results: FailedTestResults;
  setup(() => {
    results = make();
  });
  teardown(async () => {
    results.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('go to test opens the test\'s file at its line', async () => {
    assert.strictEqual(await results.goTo(arg().failure), true);
    const editor = vscode.window.activeTextEditor;
    assert.strictEqual(editor?.document.uri.fsPath, vscode.Uri.file(here).fsPath);
    assert.strictEqual(editor?.selection.active.line, 41);
  });

  test('go to test says so, and opens nothing, when the stack names no file in the repo', async () => {
    assert.strictEqual(await results.goTo(arg({ stack: '    at x (node:internal/y:1:1)' }).failure), false);
  });
});

suite('no run profile', () => {
  test('no run profile: nothing Beadweaver adds to Test Explorer can start a run', async () => {
    const results = make();
    try {
      let profiles = 0;
      const c = results.testController;
      const create = c.createRunProfile.bind(c);
      c.createRunProfile = ((...a: Parameters<typeof create>) => {
        profiles += 1;
        return create(...a);
      }) as typeof c.createRunProfile;
      await results.show(arg());
      assert.strictEqual(profiles, 0, 'nothing called createRunProfile');
      assert.strictEqual(results.runsCreated, 1);
      await vscode.commands.executeCommand('testing.runAll');
      assert.strictEqual(results.runsCreated, 1, 'running everything starts no run of Beadweaver\'s');
    } finally {
      results.dispose();
    }
  });
});
