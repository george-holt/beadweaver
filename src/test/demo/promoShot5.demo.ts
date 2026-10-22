/**
 * Promo capture shot 5 (bw-vzhd.13): "Conflict? A session spins up to resolve it." Two beads whose scripted
 * sessions both edit the same file (BW_FAKE_SHARED_EDIT); merging the first lands cleanly, and merging the second
 * makes the merge queue's own rebase hit a real conflict that a conflict-resolution session resolves, ending in
 * `merged`. Rev 2 (bw-vzhd.22): both merges are the human's, clicked on each bead's decision screen
 * (promoUi.ts mergeOnDecisionScreen), not a direct `beadweaver.mergeBead`.
 *
 * STATUS (2026-10-21, bw-vzhd.22): no longer blocked. This shot was written (bw-vzhd.13) while two gaps in the merge
 * queue stopped B from ever reaching the conflict-resolution path -- `checkBead`'s pre-land rebase check sent a
 * conflicting B straight to `dispatch-failed`, and `rebaseInProgress` could not see a finished rebase because git
 * leaves `REBASE_HEAD` behind. Both were fixed by bw-vwgq.3, now closed and merged, so the natural "merge A, then
 * merge B" sequence reaches `conflict` and `conflict-resolved` on `main`. One fix of this shot's own stays:
 * `fake-claude.js`'s `isConflictPrompt` matches the prompt as `retry.ts`'s `inert()` escapes it
 * (fake-claude.test.js). bw-vzhd.13's handoff has the original evidence.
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

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const BEAD_A = process.env.BW_PROMO_BEAD_A ?? '';
const BEAD_B = process.env.BW_PROMO_BEAD_B ?? '';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('Promo capture shot 5: two conflicting beads, one resolution session (bw-vzhd.13, bw-hvjk)', function () {
  this.timeout(10 * 60_000);

  test('bead A merges cleanly; bead B conflicts, is resolved, and merges', async () => {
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

    await vscode.commands.executeCommand('beadweaver.slingBatch', [BEAD_A, BEAD_B]);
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
    await until(`${BEAD_B}'s conflict is resolved`, () => hasEventKind(DEMO, BEAD_B, 'conflict-resolved'), 3 * 60_000);
    await until(`${BEAD_B} closed`, async () => (await show(DEMO, BEAD_B)).status === 'closed', 3 * 60_000);
    await until(`${BEAD_B}'s merged event is recorded`, () => hasStateTo(DEMO, BEAD_B, 'merged'), 60_000);

    const events = await finish(OUT, capture, DEMO, scenarioStart, [BEAD_A, BEAD_B]);
    const kindsB = events.filter((e) => e.beadId === BEAD_B).map((e) => e.kind);
    assert.ok(kindsB.includes('conflict'), `expected a conflict event for ${BEAD_B}; got ${JSON.stringify(kindsB)}`);
    assert.ok(kindsB.includes('conflict-resolved'), `expected a conflict-resolved event for ${BEAD_B}; got ${JSON.stringify(kindsB)}`);
    assert.ok(kindsB.includes('merged'), `expected a merged event for ${BEAD_B}; got ${JSON.stringify(kindsB)}`);
  });
});
