/**
 * Promo capture shot 4 (bw-vzhd.13, rev 2 bw-vzhd.22): "No windows to watch. It comes forward when it needs you."
 * A dispatched bead's background session asks one question (scripts/demo/promo/promo-ask-session.js, through the
 * real ask MCP server); the ask comes forward under Needs you in the sidebar's Active Beads pane, and is answered in
 * the Ask form (bw-suxd.5) -- opened by the Needs you row's own verb, `beadweaver.answerAsk` -- after which the
 * session builds and hands off, and the bead reaches Ready to merge. Driven by scripts/demo/promo/shot4.js through
 * the real extension host.
 *
 * The beat sheet says the Now tab, but the Now tab's Needs you does not show a live session's pending ask today
 * (buildNowView, src/views/nowModel.ts, is not given the asks the sidebar folds in): bw-wcyn, deferred from
 * bw-vzhd.22 by the human. Reshoot on the Now tab once it lands.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy, suppressedToasts, suppressNotificationToasts } from './promoDialogs';
import { inAskForm, sidebarPaneText } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { bd, hasLabel, until } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  bd(cwd: string, ...args: string[]): Promise<string>;
  hasLabel(cwd: string, id: string, label: string): Promise<boolean>;
  until(what: string, pred: () => boolean | Promise<boolean>, ms?: number): Promise<void>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<Array<{ t: number; kind: string; beadId: string }>>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { TOOL_USE_ID } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'promo-ask-session.js')) as { TOOL_USE_ID: string };

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertShotEvents } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'shot-requirements.js')) as {
  assertShotEvents(shot: number, events: Array<{ kind: string; beadId: string }>, opts?: { merged?: number }): Record<string, number>;
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const BEAD = process.env.BW_PROMO_BEAD ?? '';
const LOG = process.env.BW_SESSION_LOG ?? '';
const ANSWER = 'A flag';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const printed = (): string => {
  try {
    return fs.readFileSync(LOG, 'utf8');
  } catch {
    return '';
  }
};

suite("Promo capture shot 4: a session's ask comes forward under Needs you and is answered in the Ask form (bw-vzhd.13, rev 2 bw-vzhd.22)", function () {
  this.timeout(12 * 60_000);

  test('the ask stands under Needs you; answering it in the Ask form lets the session finish', async () => {
    assert.ok(DEMO && OUT && BEAD && LOG, 'run through scripts/demo/promo/shot4.js');
    const scenarioStart = new Date().toISOString();

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();
    suppressNotificationToasts();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(1500);

    const capture = maybeStartCapture(OUT);

    await vscode.commands.executeCommand('beadweaver.slingBatch', [BEAD]);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await until(`${BEAD}'s session to ask`, () => printed().includes('asking before building'), 6 * 60_000);
    // The ask's row: under the pane's "Needs you (n)" group, named "<bead> question" (needsYouModel.ts askNode).
    // Needs you sorts after Working, so sidebarPaneText scrolls to it, leaving it on screen for the footage.
    let pane = '';
    let paneError: Error | undefined;
    const row = new RegExp(`^${BEAD} .*question`);
    await until(`${BEAD}'s ask under Needs you in the Active Beads pane`, async () => {
      await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
      pane = await sidebarPaneText('Active Beads', row);
      return /^Needs you \(\d+\)/m.test(pane) && pane.split('\n').some((l) => row.test(l));
    }, 2 * 60_000).catch(async (err: Error) => {
      // The bead's own event log and labels, and the session's log: what moved it, and when.
      const rows = JSON.parse(await bd(DEMO, 'comments', BEAD, '--json').catch(() => '[]')) as Array<{ text?: string }>;
      const events = rows.map((r) => r.text).filter((t) => t?.startsWith('bw-event'));
      paneError = new Error(`${err.message}; bead events ${JSON.stringify(events)}; toasts ${JSON.stringify(suppressedToasts)}; session log:\n${printed()}\nthe pane read:\n${pane}`);
    });
    fs.writeFileSync(path.join(OUT, 'needs-you-pane.txt'), pane);
    await sleep(3000); // hold on the ask standing under Needs you

    // The Needs you row's own verb; it opens the Ask form only while the broker holds the ask.
    await until('the Ask form', async () => {
      void vscode.commands.executeCommand('beadweaver.answerAsk', BEAD, TOOL_USE_ID);
      await sleep(1500);
      return (await inAskForm<number>(`document.querySelectorAll('fieldset[data-q]').length`)) === 1;
    }, 60_000).catch((err: Error) => {
      throw new Error(`${err.message}${paneError ? `; and before that: ${paneError.message}` : ''}`);
    });
    if (paneError) {
      throw new Error(`the Ask form opened (the broker holds the ask), but the Active Beads pane never showed it: ${paneError.message}`);
    }
    assert.ok(await inAskForm<boolean>(`(() => { document.querySelector('input[name=q0][value=${JSON.stringify(ANSWER)}]').click(); return true; })()`), `no "${ANSWER}" option in the Ask form`);
    await sleep(2000); // the chosen answer on screen before it is sent
    await inAskForm(`(() => { const b = document.querySelector('button[type=submit]'); setTimeout(() => b.click(), 50); return true; })()`);
    // The session gets the decision as the permission server returns it: allow, with the chosen label as its answer.
    const answered = new RegExp(`the human answered: \\{"behavior":"allow".*"answers":\\{[^}]*:${JSON.stringify(ANSWER)}\\}`);
    await until('the answer reaching the session', () => answered.test(printed()), 60_000);

    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await until(`${BEAD} ready to merge`, async () => hasLabel(DEMO, BEAD, 'dispatch-needs-merge'), 6 * 60_000);
    assert.ok(!(await hasLabel(DEMO, BEAD, 'dispatch-failed')), 'the session should hand off done after the answer');
    await sleep(3000);

    const events = await finish(OUT, capture, DEMO, scenarioStart, [BEAD]);
    assertShotEvents(4, events);
  });
});
