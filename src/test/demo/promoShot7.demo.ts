/**
 * Promo capture shot 7 (bw-vzhd.22, beat sheet rev 2): "Tested. One click lands it." A bead reaches Ready to merge;
 * Merge… opens its decision screen with the verify result on it; Merge is clicked on screen and the merge queue
 * lands the bead. The Why section's cost numbers were in the original ask but are deferred (the decision screen
 * does not load cost data yet, and a scripted session has none): the human's call, 2026-10-21. Driven by
 * scripts/demo/promo/shot7.js through the real extension host.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy, suppressNotificationToasts } from './promoDialogs';
import { mergeClicks, mergeOnDecisionScreen } from './promoUi';

interface Shown {
  status: string;
  labels?: string[];
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { hasLabel, hasStateTo, show, until } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  hasLabel(cwd: string, id: string, label: string): Promise<boolean>;
  hasStateTo(cwd: string, id: string, to: string): Promise<boolean>;
  show(cwd: string, id: string): Promise<Shown>;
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

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('Promo capture shot 7: the decision screen, then Merge clicked and the bead landing (bw-vzhd.22)', function () {
  this.timeout(10 * 60_000);

  test('a Ready-to-merge bead is landed by clicking Merge on its decision screen', async () => {
    assert.ok(DEMO && OUT && BEAD, 'run through scripts/demo/promo/shot7.js');
    const scenarioStart = new Date().toISOString();

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();
    suppressNotificationToasts();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');

    // Getting to Ready to merge is shot 2's footage; it happens before the recording starts here.
    await vscode.commands.executeCommand('beadweaver.slingBatch', [BEAD]);
    await until(`${BEAD} ready to merge`, async () => hasLabel(DEMO, BEAD, 'dispatch-needs-merge'), 6 * 60_000);
    assert.ok(!(await hasLabel(DEMO, BEAD, 'dispatch-failed')), 'the scripted session should hand off done, not fail verify');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await sleep(1500);

    const capture = maybeStartCapture(OUT);
    await sleep(1500);

    const shown = await mergeOnDecisionScreen(BEAD, 4000);
    assert.match(shown, /Verified/, `the decision screen shows the verify result:\n${shown}`);
    fs.writeFileSync(path.join(OUT, 'decision-screen.txt'), `${shown}\n\nMerge clicks before the merge was queued: ${JSON.stringify(mergeClicks)}\n`);
    // The queue re-verifies, squashes and closes: minutes on the "complex" workspace (bw-uzkw.2's own land took ~3.5).
    let last: Shown | undefined;
    await until(`${BEAD} closed`, async () => (last = await show(DEMO, BEAD)).status === 'closed', 8 * 60_000).catch((err: Error) => {
      throw new Error(`${err.message}; last seen ${JSON.stringify({ status: last?.status, labels: last?.labels })}`);
    });
    await until(`${BEAD}'s merged event is recorded`, () => hasStateTo(DEMO, BEAD, 'merged'), 60_000);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await sleep(3000); // hold on the landed bead for the footage

    const events = await finish(OUT, capture, DEMO, scenarioStart, [BEAD]);
    assertShotEvents(7, events);
  });
});
