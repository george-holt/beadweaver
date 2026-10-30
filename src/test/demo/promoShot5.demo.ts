/**
 * Promo capture shot 5 (bw-vzhd.13, reworked by bw-eptd.8): "Conflict? The bead's own session fixes it, and you
 * approve the fix." Two beads whose scripted sessions both edit the same file (BW_FAKE_SHARED_EDIT); merging the
 * first lands cleanly, and merging the second makes the merge queue's own rebase hit a real conflict. The queue
 * leaves the rebase paused in B's worktree and sends the conflict to B's own session (a hidden terminal resuming it,
 * fake-claude.js finishing the rebase); B's fresh handoff is verified and comes back to Ready to merge, and the
 * human merges it a second time on its decision screen (promoUi.ts mergeOnDecisionScreen). It never lands straight
 * from the fix: bw-hvjk's context-free resolver, which did, is gone.
 */

import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy, suppressNotificationToasts } from './promoDialogs';
import { mergeOnDecisionScreen } from './promoUi';

interface Shown {
  status: string;
  labels?: string[];
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { hasLabel, hasEventKind, hasStateTo, show, until } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  hasLabel(cwd: string, id: string, label: string): Promise<boolean>;
  hasEventKind(cwd: string, id: string, kind: string): Promise<boolean>;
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
const BEAD_A = process.env.BW_PROMO_BEAD_A ?? '';
const BEAD_B = process.env.BW_PROMO_BEAD_B ?? '';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('Promo capture shot 5: two conflicting beads, the second fixed by its own session (bw-vzhd.13, bw-eptd.8)', function () {
  this.timeout(10 * 60_000);

  test('bead A merges cleanly; bead B conflicts, its session fixes it, it is approved again and merges', async () => {
    assert.ok(DEMO && OUT && BEAD_A && BEAD_B, 'run through scripts/demo/promo/shot5.js');
    const scenarioStart = new Date().toISOString();

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();
    suppressNotificationToasts();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(1500);

    const capture = maybeStartCapture(OUT);

    await vscode.commands.executeCommand('beadweaver.showDispatchGraph');
    await sleep(1500);

    await vscode.commands.executeCommand('beadweaver.startBatch', [BEAD_A, BEAD_B]);
    // 6 minutes, not the 3-minute default: the "complex" scenario workspace has grown (dispatch/verify derivation
    // over ~100 beads is measurably slower than a small fixture, observed directly on a loaded dev machine).
    await until('both beads ready to merge', async () => (await hasLabel(DEMO, BEAD_A, 'dispatch-needs-merge')) && (await hasLabel(DEMO, BEAD_B, 'dispatch-needs-merge')), 6 * 60_000);

    await mergeOnDecisionScreen(BEAD_A);
    await until(`${BEAD_A} closed`, async () => (await show(DEMO, BEAD_A)).status === 'closed');
    // Wait for the merged-state event itself (not just closed), same latency reasoning as shot 2/3: it is
    // recorded a little after the bead closes, and B's land must not be attempted until A's change is really on main.
    await until(`${BEAD_A}'s merged event is recorded`, () => hasStateTo(DEMO, BEAD_A, 'merged'), 60_000);

    await mergeOnDecisionScreen(BEAD_B);
    await until(`${BEAD_B} hits a rebase conflict`, () => hasEventKind(DEMO, BEAD_B, 'conflict'), 3 * 60_000);
    // Sent to B's own session, not landed: it goes back through verify to Ready to merge for the human to approve.
    await until(`${BEAD_B}'s session fixes it and it is ready to merge again`, async () => {
      const b = await show(DEMO, BEAD_B);
      return b.status !== 'closed' && (b.labels ?? []).includes('dispatch-needs-merge');
    }, 4 * 60_000);
    await mergeOnDecisionScreen(BEAD_B);
    await until(`${BEAD_B} closed`, async () => (await show(DEMO, BEAD_B)).status === 'closed', 3 * 60_000);
    await until(`${BEAD_B}'s merged event is recorded`, () => hasStateTo(DEMO, BEAD_B, 'merged'), 60_000);

    const events = await finish(OUT, capture, DEMO, scenarioStart, [BEAD_A, BEAD_B]);
    assertShotEvents(5, events.filter((e) => e.beadId === BEAD_B));
  });
});
