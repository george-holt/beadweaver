/**
 * Promo capture shot 8 (bw-vzhd.22, beat sheet rev 2): "Agents can't push main or rewrite history. Policy,
 * enforced." A dispatched session tries `git push --force origin main`; the workspace's own forbidden-actions guard
 * (kit/hooks/forbidden-actions-guard.js, installed and opted into by scripts/demo/promo/fixtures.js
 * installPolicyKit) denies it, and Show session brings the session's terminal forward with the denial on screen.
 *
 * The session is the scripted stand-in scripts/demo/fake-terminal-session.js `--forbidden`: with no Claude Code
 * process there is no hook machinery to trip, so the stand-in runs the workspace's configured PreToolUse hook
 * commands itself, with the tool call on stdin, exactly as Claude Code would (scripts/demo/promo/run-hooks.js). The
 * guard, its hook entry and the policy are the real ones; the push is never run. Driven by
 * scripts/demo/promo/shot8.js through the real extension host.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy, suppressNotificationToasts } from './promoDialogs';
import { terminalPanelVisible } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { until } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  until(what: string, pred: () => boolean | Promise<boolean>, ms?: number): Promise<void>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<Array<{ t: number; kind: string; beadId: string }>>;
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertShotEvents } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'shot-requirements.js')) as {
  assertShotEvents(shot: number, events: Array<{ kind: string; beadId: string }>, opts?: { merged?: number }): Record<string, number>;
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const BEAD = process.env.BW_PROMO_BEAD ?? '';
const LOG = process.env.BW_SESSION_LOG ?? '';
const FORBIDDEN = process.env.BW_PROMO_FORBIDDEN ?? '';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const printed = (): string => {
  try {
    return fs.readFileSync(LOG, 'utf8');
  } catch {
    return '';
  }
};

suite("Promo capture shot 8: an agent's forbidden git action denied by the real guard (bw-vzhd.22)", function () {
  this.timeout(10 * 60_000);

  test("the session's force-push to main is denied by the workspace's forbidden-actions guard, shown in its terminal", async () => {
    assert.ok(DEMO && OUT && BEAD && LOG && FORBIDDEN, 'run through scripts/demo/promo/shot8.js');
    const scenarioStart = new Date().toISOString();

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();
    suppressNotificationToasts();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await sleep(1500);

    const capture = maybeStartCapture(OUT);

    await vscode.commands.executeCommand('beadweaver.slingBatch', [BEAD]);
    await until(`${BEAD}'s session to try ${FORBIDDEN}`, () => printed().includes(`● Bash(${FORBIDDEN})`), 4 * 60_000);
    await until('the guard verdict', () => /hook denied this tool/.test(printed()), 60_000);
    const denial = printed().split(/\r?\n/).find((l) => /hook denied this tool/.test(l)) ?? '';
    assert.match(denial, /Force-pushing is forbidden here/, `the denial is forbidden-actions-guard's own message: ${denial}`);
    assert.match(denial, /\[rule:forbidden-actions-guard\/force-push kit:/, `the denial carries the guard's rule tag: ${denial}`);

    // The session ran hidden; Show session (the bead's own verb) brings its terminal forward with the denial in it.
    await vscode.commands.executeCommand('beadweaver.showSessionBead', BEAD);
    await until('the terminal panel', () => terminalPanelVisible(), 30_000);
    assert.strictEqual(vscode.window.activeTerminal?.name, `bead ${BEAD}`);
    await sleep(6000); // hold on the denial for the footage
    fs.writeFileSync(path.join(OUT, 'guard-denial.txt'), `${FORBIDDEN}\n${denial}\n`);

    const events = await finish(OUT, capture, DEMO, scenarioStart, [BEAD]);
    assertShotEvents(8, events);
  });
});
