/**
 * Promo capture shot 5 (bw-vzhd.13): "Conflict? A session spins up to resolve it." Two beads whose scripted
 * sessions both edit the same file (BW_FAKE_SHARED_EDIT); merging the first lands cleanly, and merging the second
 * makes the merge queue's own rebase hit a real conflict that a conflict-resolution session resolves, ending in
 * `merged`.
 *
 * STATUS (2026-10-18): this currently needs a dependency this bead does not control: **bw-vwgq.3** (open,
 * in_progress at this writing), which fixes two gaps this shot's own build surfaced in already-merged code --
 * neither introduced here, neither fixed here (outside this bead's footprint):
 *
 * 1. **The natural "merge A, then merge B" sequence does not reach `mergeQueue.ts`'s own conflict/resolution path
 *    without bw-vwgq.3.** On unpatched `main`, `MergeQueue`'s `land` attempt calls `checkBead` (verifyWorkspace.ts)
 *    first, which runs its own "rebase" pre-check against freshly-fetched main; once A has merged, that pre-check
 *    itself finds the same conflict in `shared_feature.py` and fails outright, moving B straight to
 *    `dispatch-failed` -- `landWithRecovery`'s own `rebaseOntoMain`/`resolveConflict`/`conflict` event is never
 *    reached. bw-vwgq.3's commit `eb59d8f` ("A pre-land rebase conflict gets the rebase-and-resolve path, not
 *    straight to Stuck") gives a sole `checkBead` rebase failure the same `rebaseAndResolve` recovery the
 *    squash-conflict path already had, fixing exactly this.
 * 2. **Even once reached, `gitQueueGit.rebaseInProgress`** (src/dispatch/mergeGit.ts) **could not observe a
 *    successful resolution.** It checks `git rev-parse -q --verify REBASE_HEAD`, but real git (confirmed: 2.51.0,
 *    Windows) leaves the loose `REBASE_HEAD` ref in place even after `git rebase --continue` finishes a rebase
 *    cleanly -- only `.git/rebase-merge` (the directory, not the ref) is actually removed, so `rebaseInProgress`
 *    reports `true` forever once a worktree has ever paused on a conflict. bw-vwgq.3's own worktree (not yet
 *    committed at this writing) already carries the fix: check `rebase-merge`/`rebase-apply` via `git rev-parse
 *    --git-path`, the same approach `scripts/demo/fake-conflict-session.js`'s own local `rebaseInProgress` uses
 *    (see its module header and fake-conflict-session.test.js).
 *
 * **Verified fixed, end to end**, by temporarily cherry-picking `eb59d8f` and applying bw-vwgq.3's uncommitted
 * `rebaseInProgress` patch onto this worktree (then reverting both before committing anything here -- they are
 * bw-vwgq.3's to land, not this bead's): with both applied, a real run produced the full event chain for bead B
 * (dispatched, running, verify-pass, conflict, conflict-resolved, merged) and `bd show` read back `status:
 * closed`, `close_reason: "Merged to main in <sha> by the merge queue."`. The conflict-resolution session itself
 * needed one more fix, kept here: `fake-claude.js`'s `isConflictPrompt` matched the *unescaped*
 * `conflictResolutionPrompt()` text, but the real command line has gone through `retry.ts`'s `inert()` first,
 * which strips the apostrophe in "<id>'s branch" down to a bare space -- the regex never matched the real prompt,
 * so no resolution session ever actually ran (silently: `resolveConflictWithAgent`'s `catch {}` and
 * `runCommand`'s own "resolve even on a nonzero exit" both swallow the failure). Fixed (fake-claude.test.js
 * covers the real escaped shape).
 *
 * Until bw-vwgq.3 merges, this test still fails against plain `main` (checkBead's pre-flight check intercepts the
 * conflict and B goes `dispatch-failed`, never reaching `conflict`) -- that failure is bw-vwgq.3's dependency gap,
 * not a defect in this scenario. See bw-vzhd.13's handoff for the full evidence.
 */

import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy, suppressNotificationToasts } from './promoDialogs';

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
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string): Promise<Array<{ t: number; kind: string; beadId: string }>>;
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

    await vscode.commands.executeCommand('beadweaver.mergeBead', BEAD_A);
    await until(`${BEAD_A} closed`, async () => (await show(DEMO, BEAD_A)).status === 'closed');
    // Wait for the merged-state event itself (not just closed), same latency reasoning as shot 2/3: it is
    // recorded a little after the bead closes, and B's land must not be attempted until A's change is really on main.
    await until(`${BEAD_A}'s merged event is recorded`, () => hasStateTo(DEMO, BEAD_A, 'merged'), 60_000);

    await vscode.commands.executeCommand('beadweaver.mergeBead', BEAD_B);
    await until(`${BEAD_B} hits a rebase conflict`, () => hasEventKind(DEMO, BEAD_B, 'conflict'), 3 * 60_000);
    await until(`${BEAD_B}'s conflict is resolved`, () => hasEventKind(DEMO, BEAD_B, 'conflict-resolved'), 3 * 60_000);
    await until(`${BEAD_B} closed`, async () => (await show(DEMO, BEAD_B)).status === 'closed', 3 * 60_000);
    await until(`${BEAD_B}'s merged event is recorded`, () => hasStateTo(DEMO, BEAD_B, 'merged'), 60_000);

    const events = await finish(OUT, capture, DEMO, scenarioStart);
    const kindsB = events.filter((e) => e.beadId === BEAD_B).map((e) => e.kind);
    assert.ok(kindsB.includes('conflict'), `expected a conflict event for ${BEAD_B}; got ${JSON.stringify(kindsB)}`);
    assert.ok(kindsB.includes('conflict-resolved'), `expected a conflict-resolved event for ${BEAD_B}; got ${JSON.stringify(kindsB)}`);
    assert.ok(kindsB.includes('merged'), `expected a merged event for ${BEAD_B}; got ${JSON.stringify(kindsB)}`);
  });
});
