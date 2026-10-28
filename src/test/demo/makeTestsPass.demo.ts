/**
 * The "make the tests pass" film (bw-vqgf): one terminal filling a bare VS Code window, playing the scripted session
 * (scripts/demo/make-tests-pass/session.js) from its empty prompt to its last line, captured in real time. Nothing of
 * Beadweaver is in frame (the runner's profile hides the activity bar, side bar, status bar and tabs) and nothing
 * here calls the extension. Driven by scripts/demo/make-tests-pass/run.js, which passes the plan in BW_MTP_PLAN and
 * mixes the keyboard track from the session's log afterwards.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { inPage, until } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
};

interface Plan {
  node: string;
  session: string;
  cwd: string;
  log: string;
  transcript: string;
}

const OUT = process.env.BW_DEMO_OUT ?? '';
const TAIL_MS = 1500; // the last line stays on screen a moment before the cut (it has its own 2.5s hold)

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const terminalText = (): Promise<string> =>
  inPage<string>(`[...document.querySelectorAll('.xterm-rows')].map((r) => [...r.children].map((c) => c.textContent).join('\\n')).join('\\n')`);

suite('Make the tests pass: a scripted Claude Code session, typed on a mechanical keyboard (bw-vqgf)', function () {
  this.timeout(10 * 60_000);

  test('the session plays from its empty prompt to its last line, recorded', async () => {
    const plan = JSON.parse(process.env.BW_MTP_PLAN ?? '{}') as Plan;
    assert.ok(OUT && plan.session, 'run through scripts/demo/make-tests-pass/run.js');

    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await vscode.commands.executeCommand('workbench.action.closePanel');

    // Capture first: the session opens on a two-second empty prompt, so the first keystroke is always in the take.
    const capture = maybeStartCapture(OUT);
    assert.ok(capture, 'BW_PROMO_RECORD and the window rect are set by the runner');
    const terminal = vscode.window.createTerminal({
      name: 'claude',
      shellPath: plan.node,
      shellArgs: [plan.session, '--log', plan.log, '--transcript', plan.transcript],
      cwd: plan.cwd,
      location: vscode.TerminalLocation.Editor,
      isTransient: true,
    });
    terminal.show(false);
    await terminal.processId;

    // The session writes its log only once its last line is out.
    await until('the session finished and wrote its keystroke log', async () => fs.existsSync(plan.log), 5 * 60_000);
    await sleep(TAIL_MS);
    const text = await terminalText();
    await capture.stop();

    assert.ok(text.includes("I didn't interrupt you"), `the last line is on screen:\n${text}`);
    assert.ok(!/Error:|not recognized|Georg|Users[\\/]/.test(text), `nothing unwanted in the terminal:\n${text}`);
    terminal.dispose();
  });
});
