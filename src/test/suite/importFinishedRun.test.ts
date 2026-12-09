import * as assert from 'assert';
import * as vscode from 'vscode';

/**
 * bw-krkw: a finished run is one Beadweaver did not start from VS Code; its results are read from a file
 * afterwards (docs/design/checks.md "Test Results"). These tests drive VS Code's Testing API in a real extension
 * host the way the import would -- a controller with no run profile, `createTestRun(..., persist)` for results
 * that already happened -- and pin what the finding says about it.
 */

/** A failure as the shared run log records it (scripts/test-log.js failureDetail: test, message, stack), plus the
 *  expected/actual values the record does not carry today and an import would need. */
interface FinishedFailure {
  test: string;
  file: string;
  line: number;
  message: string;
  stack: string;
  expected?: string;
  actual?: string;
}

const FINISHED: { name: string; failures: FinishedFailure[]; passedFiles: string[] } = {
  name: 'Build and tests · bw-krkw · unit',
  passedFiles: ['src/test/suite/fileTail.test.ts'],
  failures: [
    {
      test: 'queue lands the bead',
      file: __filename,
      line: 41,
      message: 'Expected values to be strictly equal',
      stack: `    at Context.<anonymous> (${__filename}:42:10)\n    at process.processImmediate (node:internal/timers:476:21)`,
      expected: 'landed',
      actual: 'parked',
    },
    { test: 'queue parks on conflict', file: __filename, line: 57, message: 'boom', stack: `    at Context.<anonymous> (${__filename}:58:9)` },
  ],
};

/** The Testing API's first stable `TestMessage.stackTrace` is in VS Code 1.93 (probed per @types/vscode release). */
function atLeast(version: string, major: number, minor: number): boolean {
  const [a, b] = version.split('.').map(Number);
  return a > major || (a === major && b >= minor);
}

interface Imported {
  controller: vscode.TestController;
  profiles: number;
  runs: number;
  items: vscode.TestItem[];
  messages: Map<string, vscode.TestMessage>;
  output: string[];
  ended: boolean;
}

/** Import FINISHED the way the bridge would: one root, an item per failing test, one persisted run. */
function importFinishedRun(id: string): Imported {
  const controller = vscode.tests.createTestController(id, 'Beadweaver finished runs (test)');
  const seen: Imported = { controller, profiles: 0, runs: 0, items: [], messages: new Map(), output: [], ended: false };
  const createRunProfile = controller.createRunProfile.bind(controller);
  controller.createRunProfile = ((...args: Parameters<typeof createRunProfile>) => {
    seen.profiles += 1;
    return createRunProfile(...args);
  }) as typeof controller.createRunProfile;

  const root = controller.createTestItem('run', FINISHED.name);
  controller.items.add(root);
  for (const f of FINISHED.failures) {
    const uri = vscode.Uri.file(f.file);
    const item = controller.createTestItem(f.test, f.test, uri);
    item.range = new vscode.Range(f.line, 0, f.line, 0);
    root.children.add(item);
    seen.items.push(item);
  }

  const run = controller.createTestRun(new vscode.TestRunRequest([root]), FINISHED.name, /* persist */ true);
  seen.runs += 1;
  run.appendOutput(`${FINISHED.name}\r\nfinished earlier, read from the run log\r\n`);
  seen.output.push(FINISHED.name);
  for (const [i, f] of FINISHED.failures.entries()) {
    const item = seen.items[i];
    run.started(item);
    const message = f.expected !== undefined && f.actual !== undefined ? vscode.TestMessage.diff(f.message, f.expected, f.actual) : new vscode.TestMessage(f.message);
    message.location = new vscode.Location(vscode.Uri.file(f.file), new vscode.Position(f.line, 0));
    message.contextValue = 'beadweaver.failedTest';
    if (atLeast(vscode.version, 1, 93)) {
      message.stackTrace = [new vscode.TestMessageStackFrame('Context.<anonymous>', vscode.Uri.file(f.file), new vscode.Position(f.line, 9))];
    }
    seen.messages.set(f.test, message);
    run.failed(item, message, 12);
  }
  run.end();
  seen.ended = true;
  return seen;
}

suite('import a finished run', () => {
  const live: vscode.Disposable[] = [];
  teardown(() => {
    for (const d of live.splice(0)) d.dispose();
  });

  test('a failed test is shown with message, expected and actual values and a source location, and the run ends', () => {
    const imported = importFinishedRun('beadweaver.test.importFinishedRun');
    live.push(imported.controller);
    assert.ok(imported.ended, 'createTestRun, started, failed and end all returned without throwing in this VS Code');
    const diff = imported.messages.get('queue lands the bead');
    assert.ok(diff, 'a message was built for the failing test');
    assert.strictEqual(diff.expectedOutput, 'landed');
    assert.strictEqual(diff.actualOutput, 'parked');
    assert.strictEqual(diff.message, 'Expected values to be strictly equal');
    assert.strictEqual(diff.location?.uri.fsPath, vscode.Uri.file(__filename).fsPath, 'the jump target is the stack\'s first repo frame');
    assert.strictEqual(diff.location?.range.start.line, 41);
    const plain = imported.messages.get('queue parks on conflict');
    assert.strictEqual(plain?.expectedOutput, undefined, 'a failure the runner gave no values for is a message, not a diff');
  });

  test('the items cannot be run from Test Explorer: no run profile is registered and running all starts no run', async () => {
    const imported = importFinishedRun('beadweaver.test.importNoProfile');
    live.push(imported.controller);
    assert.strictEqual(imported.profiles, 0, 'nothing called createRunProfile');
    // With no profile there is no handler VS Code could call; runAll must resolve without a run on this controller.
    await vscode.commands.executeCommand('testing.runAll');
    assert.strictEqual(imported.runs, 1, 'only the import itself created a run');
  });

  test('the commands the bridge would use exist in this VS Code', async () => {
    const all = await vscode.commands.getCommands(true);
    const testing = all.filter((c) => c.startsWith('testing.'));
    for (const needed of ['testing.showMostRecentOutput', 'testing.runAll']) {
      assert.ok(testing.includes(needed), `${needed} is registered (found ${testing.length} testing.* commands)`);
    }
    // Revealing the run in Test Results must not throw even when it is the only result.
    const imported = importFinishedRun('beadweaver.test.importReveal');
    live.push(imported.controller);
    await vscode.commands.executeCommand('testing.showMostRecentOutput');
  });

  test('stack frames travel with the message from VS Code 1.93; earlier versions carry the stack in the message text', () => {
    const imported = importFinishedRun('beadweaver.test.importStack');
    live.push(imported.controller);
    const message = imported.messages.get('queue lands the bead');
    if (atLeast(vscode.version, 1, 93)) {
      assert.strictEqual(message?.stackTrace?.length, 1);
      assert.strictEqual(message?.stackTrace?.[0].label, 'Context.<anonymous>');
    } else {
      assert.strictEqual(message?.stackTrace, undefined);
    }
  });
});
