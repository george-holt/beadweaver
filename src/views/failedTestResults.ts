/**
 * A failed test of a finished run, shown in VS Code's Test Results panel (bw-hxaa, docs/design/checks.md "Failed tests in Test
 * Results"). Beadweaver did not start the run from VS Code, so the failure is imported the way the Testing API allows for
 * results learned afterwards: `createTestRun(..., persist)`, `failed(item, message)`, `end()`. The controller registers **no run
 * profile**, so nothing it adds to Test Explorer has a Run button and `Run All` starts nothing of Beadweaver's (bw-krkw).
 * Imported only when the user clicks a failed test, never on a poll.
 */

import * as vscode from 'vscode';
import { REVEAL_TEST_RESULTS_COMMAND, copyFailureText, firstRepoFrame, parseStack, type StackFrame } from '../dispatch/failureDetail';
import type { ClassifiedFailure } from './backgroundRunsModel';

export const SHOW_FAILED_TEST_COMMAND = 'beadweaver.showFailedTest';
export const GO_TO_TEST_COMMAND = 'beadweaver.goToFailedTest';
export const COPY_FAILURE_COMMAND = 'beadweaver.copyFailure';
export const FAILED_TEST_CONTROLLER_ID = 'beadweaver.failedTests';

/** What a failed-test row passes its commands: the failure and the run it belongs to. */
export interface FailedTestArg {
  failure: ClassifiedFailure;
  /** The run row's id, and its name for Test Results ("Build and tests · bw-aaaa"). */
  runId: string;
  runName: string;
  /** The step's command, shown in the run's output. */
  command?: string;
}

export class FailedTestResults implements vscode.Disposable {
  private readonly controller: vscode.TestController;
  private lastShown: string | undefined;
  /** The message last reported to Test Results (a test seam: no stable API reads back what the panel rendered). */
  lastMessage: vscode.TestMessage | undefined;
  /** How many runs this controller created (a test seam). */
  runsCreated = 0;

  /** `controllerId` is for tests: the extension's own instance holds the default id while the host runs them. */
  constructor(private readonly roots: () => readonly string[], controllerId = FAILED_TEST_CONTROLLER_ID) {
    // No createRunProfile, on purpose: a profile is how a user starts a run, and nothing here can start one.
    this.controller = vscode.tests.createTestController(controllerId, 'Beadweaver failed tests');
  }

  /** The controller (a test seam: its items and the absence of a profile are what the tests look at). */
  get testController(): vscode.TestController {
    return this.controller;
  }

  /** Where Go to Test goes: the first stack frame inside the repo. */
  frameOf(failure: ClassifiedFailure): StackFrame | undefined {
    return firstRepoFrame(failure.stack, this.roots());
  }

  /** Opens the failure in Test Results: its message, its expected and actual values where the runner recorded them, its stack and a location. */
  async show(arg: FailedTestArg): Promise<void> {
    const key = `${arg.runId}/${arg.failure.test}`;
    if (this.lastShown !== key) {
      this.import(arg);
      this.lastShown = key;
    }
    // Test Results is the VS Code panel that shows the most recent run's output and its failed test; this brings it forward.
    await vscode.commands.executeCommand(REVEAL_TEST_RESULTS_COMMAND);
  }

  private import(arg: FailedTestArg): void {
    const { failure } = arg;
    const frame = this.frameOf(failure);
    const root = this.controller.createTestItem(arg.runId, arg.runName);
    const uri = frame ? vscode.Uri.file(frame.file) : undefined;
    const item = this.controller.createTestItem(`${arg.runId}/${failure.test}`, failure.test, uri);
    if (frame) {
      item.range = new vscode.Range(frame.line - 1, 0, frame.line - 1, 0);
    }
    root.children.add(item);
    this.controller.items.add(root);

    const text = failure.message ?? 'The test failed';
    const message = failure.expected !== undefined && failure.actual !== undefined ? vscode.TestMessage.diff(text, failure.expected, failure.actual) : new vscode.TestMessage(text);
    if (frame) {
      message.location = new vscode.Location(vscode.Uri.file(frame.file), new vscode.Position(frame.line - 1, Math.max(0, frame.column - 1)));
    }
    message.contextValue = 'beadweaver.failedTest';
    // `stackTrace` is declared from VS Code 1.93; before that the frames are not carried, and `location` is the first one.
    if ('TestMessageStackFrame' in vscode) {
      const frames = parseStack(failure.stack).map((f) => new vscode.TestMessageStackFrame(f.label ?? f.file, vscode.Uri.file(f.file), new vscode.Position(Math.max(0, f.line - 1), Math.max(0, f.column - 1))));
      if (frames.length > 0) {
        (message as { stackTrace?: vscode.TestMessageStackFrame[] }).stackTrace = frames;
      }
    }
    this.lastMessage = message;

    const run = this.controller.createTestRun(new vscode.TestRunRequest([root]), arg.runName, /* persist */ true);
    this.runsCreated += 1;
    run.appendOutput(`${arg.runName}\r\n${arg.command ? `${arg.command}\r\n` : ''}finished earlier, read from the run log\r\n`);
    run.started(item);
    run.failed(item, message);
    run.end();
  }

  /** Go to Test: the test's file at its line, from the stack's first frame inside the repo. Says so when the stack names none. */
  async goTo(failure: ClassifiedFailure): Promise<boolean> {
    const frame = this.frameOf(failure);
    if (!frame) {
      void vscode.window.showInformationMessage(`The record of "${failure.test}" names no file in this repository.`);
      return false;
    }
    const at = new vscode.Position(Math.max(0, frame.line - 1), Math.max(0, frame.column - 1));
    await vscode.window.showTextDocument(vscode.Uri.file(frame.file), { selection: new vscode.Range(at, at), preview: false });
    return true;
  }

  /** Copy Failure: the test's title, message and first stack frames on the clipboard. */
  async copy(failure: ClassifiedFailure): Promise<string> {
    const text = copyFailureText(failure);
    await vscode.env.clipboard.writeText(text);
    return text;
  }

  dispose(): void {
    this.controller.dispose();
  }
}
