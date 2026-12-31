import type { ActionKind } from './dispatchPanelModel';

/** A surface a bead action can be reached from, alone, with no hand-off to the other (bw-eazq's rule). */
export type Surface = 'sidebar' | 'panel';

export interface ActionCatalogueEntry {
  /** Stable identifier: the inspector's own `ActionKind` for a verb it also renders a button for, else the bare command name. */
  kind: string;
  /** The `beadweaver.*` command that performs it. */
  command: string;
  /** Does the command take the bead (or epic) id as its argument? */
  withId: boolean;
  /** Which surfaces reach it today, by any mechanism (a menu entry, an inspector button, a tree inline icon). */
  surfaces: readonly Surface[];
  /** The dispatch states (or tree item kinds) it applies to; absent: offered regardless of state. Documentation only — not re-derived from package.json's own `when` clauses, which the parity test below reads independently. */
  states?: readonly string[];
}

/**
 * One table of every bead (and epic-row) action, replacing `dispatchPanel.ts`'s former `COMMAND` table
 * (bw-eazq.1): both surfaces are checked against it. `dispatchPanel.ts`'s inspector buttons look up their
 * command here by `kind`; `actionCatalogue.test.ts`'s parity test reads package.json's `webview/context` and
 * `view/item/context` menus and checks every command they offer is an entry here, and that an entry missing
 * either surface is on `PARITY_ALLOW_LIST` with a reason (bw-eazq, "Two complete surfaces").
 */
export const ACTION_CATALOGUE: readonly ActionCatalogueEntry[] = [
  // The shared lifecycle verbs (VERB_TABLE in beadContext.ts): already reachable from both surfaces, each via
  // the webview/context and view/item/context menus and the inspector's own button. Verify now (bw-eptd.11) is on
  // every open bead, so it carries no `states`.
  { kind: 'sling', command: 'beadweaver.launchBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['ready', 'waiting'] },
  { kind: 'startSession', command: 'beadweaver.startSessionBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['ready'] },
  { kind: 'stop', command: 'beadweaver.stopBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['in-session'] },
  { kind: 'relaunch', command: 'beadweaver.relaunchBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['session-lost'] },
  // bw-eptd.7: Show Session, Verify now, Merge, Set aside and Hold on every bead waiting on you; Verify now on every other open bead too (bw-eptd.11).
  { kind: 'verifyNow', command: 'beadweaver.verifyNowBead', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'setAside', command: 'beadweaver.setAsideBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'retrying'] },
  { kind: 'merge', command: 'beadweaver.mergeBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['needs-input', 'failed', 'awaiting-merge'] },
  // The decision screen (Merge…, View decision…) and the diff: looking, not lifecycle verbs (BEAD_MENU's bespoke items).
  { kind: 'mergeReview', command: 'beadweaver.mergeReviewBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['awaiting-merge'] },
  { kind: 'viewDecision', command: 'beadweaver.viewDecisionBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['failed'] },
  // Hold / Release hold (bw-eptd.5): every non-closed state but cleanup-pending (HOLDABLE_STATES, model/dispatch.ts).
  // Show Session (bw-eptd.2) / Hide session: every state a session can exist in (SESSION_STATES). bw-cmmw put all four
  // on every sidebar bead row too, gated as BEAD_MENU gates them (`treeMenuWhen` in beadContext.ts).
  { kind: 'hold', command: 'beadweaver.holdBead', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'releaseHold', command: 'beadweaver.releaseHoldBead', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'showSession', command: 'beadweaver.showSessionBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['in-session', 'session-lost', 'retrying', 'verifying', 'needs-input', 'failed', 'awaiting-merge', 'merging', 'yours'] },
  { kind: 'hideSession', command: 'beadweaver.hideSessionBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['in-session', 'session-lost', 'retrying', 'verifying', 'needs-input', 'failed', 'awaiting-merge', 'merging', 'yours'] },
  { kind: 'viewOutput', command: 'beadweaver.viewOutputBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['in-session', 'session-lost', 'retrying'] },
  { kind: 'openDiff', command: 'beadweaver.diffBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['awaiting-merge'] },
  { kind: 'openDetails', command: 'beadweaver.openBead', withId: true, surfaces: ['sidebar', 'panel'] },

  // webview/context extras already offered on a tree row too (view/item/context), not state-gated.
  { kind: 'copyBeadId', command: 'beadweaver.copyBeadId', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'editBead', command: 'beadweaver.editBead', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'slingEpic', command: 'beadweaver.startEpic', withId: true, surfaces: ['sidebar', 'panel'] },
  // Close-out Review… (bw-msxj.2): on any epic row, any time, like Sling Epic (gated on bead type, not state).
  { kind: 'closeoutReview', command: 'beadweaver.closeoutReview', withId: true, surfaces: ['sidebar', 'panel'] },

  // copySessionId gained a sidebar equivalent in bw-eazq.5 (view/item/context, gated on the same real capability
  // -- a bead that records a session -- as the panel's own menu). The three graph-canvas actions below (Peek,
  // Spotlight epic/state) still have no sidebar tree to act on -- see PARITY_ALLOW_LIST.
  { kind: 'copySessionId', command: 'beadweaver.copySessionId', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'peekBead', command: 'beadweaver.peekBead', withId: true, surfaces: ['panel'] },
  { kind: 'spotlightEpic', command: 'beadweaver.spotlightEpic', withId: true, surfaces: ['panel'] },
  { kind: 'spotlightState', command: 'beadweaver.spotlightState', withId: true, surfaces: ['panel'] },
  // bw-jxpx: Move Epic Up / Down, on an epic's lane head menu in the Graph (the same move as Alt+Up/Down on the head).
  { kind: 'moveEpicUp', command: 'beadweaver.moveEpicUp', withId: true, surfaces: ['panel'] },
  { kind: 'moveEpicDown', command: 'beadweaver.moveEpicDown', withId: true, surfaces: ['panel'] },

  // Closed by bw-eazq.2: the panel's own bead-row context menu (webview/context, BEAD_MENU's `1_state` group)
  // now offers Answer/Deny Session's Ask, Resolve Label Conflict… and Confirm Merged… wherever the bead has a
  // live pending ask / a label conflict / merged unverified (global context keys `bindAsking`/
  // `bindLabelConflict`/`bindMergedUnverified`, since those conditions are orthogonal to `beadState`), and
  // Confirm Already Merged…, View Session Log and View Verify Log wherever the sidebar's 'failed'/'blocked'
  // and 'yours' viewItem kinds would -- both just today's DispatchState 'failed'/'yours' under a different
  // tree label.
  { kind: 'answerAsk', command: 'beadweaver.answerAsk', withId: true, surfaces: ['sidebar', 'panel'], states: ['asking'] },
  { kind: 'denyAsk', command: 'beadweaver.denyAsk', withId: true, surfaces: ['sidebar', 'panel'], states: ['asking'] },
  { kind: 'resolveLabelConflict', command: 'beadweaver.resolveLabelConflict', withId: true, surfaces: ['sidebar', 'panel'], states: ['label-conflict'] },
  { kind: 'confirmMergedUnverified', command: 'beadweaver.confirmMergedUnverifiedBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['merged-unverified'] },
  { kind: 'confirmAlreadyMerged', command: 'beadweaver.confirmAlreadyMergedBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['failed', 'blocked', 'criteria-unmet'] },
  { kind: 'viewSessionLog', command: 'beadweaver.viewSessionLog', withId: true, surfaces: ['sidebar', 'panel'], states: ['failed', 'blocked', 'criteria-unmet'] },
  { kind: 'viewVerifyLog', command: 'beadweaver.viewVerifyLog', withId: true, surfaces: ['sidebar', 'panel'], states: ['failed', 'blocked', 'criteria-unmet', 'awaiting-merge'] },
  // bw-jbnb.8: Dismiss on an Over spend limit / No commit Needs You row.
  { kind: 'dismissRunaway', command: 'beadweaver.dismissRunawayBead', withId: true, surfaces: ['sidebar'], states: ['over-spend', 'no-commit'] },
  // bw-uvke.12: Approve launch on a Needs You row for a bead the Launch gate holds until a human approves it.
  { kind: 'approveLaunch', command: 'beadweaver.approveLaunchBead', withId: true, surfaces: ['sidebar'], states: ['launch-approval'] },
  // bw-uvke.20: the two verbs of a Needs You Review row (merged, kept open for its [after-merge] steps).
  { kind: 'reviewDone', command: 'beadweaver.reviewDoneBead', withId: true, surfaces: ['sidebar'], states: ['review'] },
  { kind: 'reviewDidntWork', command: 'beadweaver.reviewDidntWorkBead', withId: true, surfaces: ['sidebar'], states: ['review'] },
  // bw-mnwm: Close (No Change) on a Needs You row whose session found nothing to change.
  { kind: 'closeNoChange', command: 'beadweaver.closeNoChangeBead', withId: true, surfaces: ['sidebar'], states: ['no-change'] },
  // bw-hbeg: Retry cleanup on an Active Beads Done row whose leftover worktree/branch the reconciler will retry itself.
  { kind: 'retryCleanup', command: 'beadweaver.retryCleanup', withId: true, surfaces: ['sidebar'], states: ['cleanup-pending'] },
  // bw-mjzh.5: the two verbs of a Needs You cleanup-pending row whose cleanup ended terminal (cleanup_terminal).
  { kind: 'deleteOriginBranchAnyway', command: 'beadweaver.deleteOriginBranchAnyway', withId: true, surfaces: ['sidebar'], states: ['cleanup-pending'] },
  { kind: 'forgetCleanup', command: 'beadweaver.forgetCleanup', withId: true, surfaces: ['sidebar'], states: ['cleanup-pending'] },
  // bw-jktu: Revert… on a Done row (a closed bead); the handler refuses one that was never merged.
  { kind: 'revertBead', command: 'beadweaver.revertBead', withId: true, surfaces: ['sidebar'], states: ['merged'] },
  { kind: 'setEpicPriority', command: 'beadweaver.setEpicPriority', withId: true, surfaces: ['sidebar'] },
  // The guard-friction row's verbs (bw-vzgs.8): a Needs you row that is not a bead, so it has no panel row.
  { kind: 'showGuardFrictionReport', command: 'beadweaver.showGuardFrictionReport', withId: false, surfaces: ['sidebar'], states: ['guard-friction'] },
  { kind: 'fileGuardFrictionBeads', command: 'beadweaver.fileGuardFrictionBeads', withId: false, surfaces: ['sidebar'], states: ['guard-friction'] },
  // Open Log (bw-ubrt, bw-tcqa): on a Checks view row, which is a run, not a bead. Without a row it offers a pick of runs.
  { kind: 'openRunLog', command: 'beadweaver.openRunLog', withId: false, surfaces: ['sidebar'] },
  // The wait queue's capacity ask (bw-yjdk.4): a Needs you row that is not a bead; its three answers.
  { kind: 'capacityAskContinue', command: 'beadweaver.capacityAskContinue', withId: false, surfaces: ['sidebar'], states: ['capacity-ask'] },
  { kind: 'capacityAskContinueOne', command: 'beadweaver.capacityAskContinueOne', withId: false, surfaces: ['sidebar'], states: ['capacity-ask'] },
  { kind: 'capacityAskHold', command: 'beadweaver.capacityAskHold', withId: false, surfaces: ['sidebar'], states: ['capacity-ask'] },
  // bw-mjzh.3: Sync with origin runs one catch-up of the integration ref (design 4.4); a project-level verb, not a bead's.
  { kind: 'syncWithOrigin', command: 'beadweaver.syncWithOrigin', withId: false, surfaces: [] },
  // bw-mjzh.8: Update main fast-forwards the human's main to the integration ref (design 4.6); project-level, not a bead's.
  { kind: 'updateMain', command: 'beadweaver.updateMain', withId: false, surfaces: [] },
  // bw-dsca: Compact store squashes the bead store's history and force pushes the backup, on the user's confirmation; project-level.
  { kind: 'compactStore', command: 'beadweaver.compactStore', withId: false, surfaces: [] },
  // bw-egej.9: Restore store from backup replaces the whole bead store (after saving it); Undo restore puts it back. Project-level.
  { kind: 'restoreStore', command: 'beadweaver.restoreStore', withId: false, surfaces: [] },
  { kind: 'undoRestoreStore', command: 'beadweaver.undoRestoreStore', withId: false, surfaces: [] },
  // bw-egej.8: Back up the bead store pushes work items to the destination the user chose; project-level.
  { kind: 'backupStore', command: 'beadweaver.backupStore', withId: false, surfaces: [] },

  // Closed by bw-eazq.3: the panel's own bead-row context menu (webview/context, BEAD_MENU's new `6_manage`
  // group) now offers Close Issue…, Undefer Issue and Delete Bead… on every webview, and New Child Bead… on
  // an epic row, the same commands the sidebar's All Issues tree already ran.
  { kind: 'closeIssue', command: 'beadweaver.closeIssue', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'undeferIssue', command: 'beadweaver.undeferIssue', withId: true, surfaces: ['sidebar', 'panel'], states: ['deferred'] },
  { kind: 'newChildBead', command: 'beadweaver.newChildBead', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'deleteIssue', command: 'beadweaver.deleteIssue', withId: true, surfaces: ['sidebar', 'panel'] },
  // bw-vrtg: Reopen Issue… on a closed All Issues row (the Close Issue… of a closed bead).
  { kind: 'reopenIssue', command: 'beadweaver.reopenIssue', withId: true, surfaces: ['sidebar'], states: ['closed'] },

  // Closed by bw-eazq.3: a header control (Create Issue…), posted to dispatchPanel.ts and routed to the exact
  // command the sidebar's `view/title` toolbar runs -- outside the webview/context and view/item/context parity
  // check itself (EXTRA_SURFACES in actionCatalogue.test.ts), same as the sidebar's own toolbar reach for it.
  // Toggle Ranking Mode is that toolbar's alone (allow-listed below).
  { kind: 'createIssue', command: 'beadweaver.createIssue', withId: false, surfaces: ['sidebar', 'panel'] },
  { kind: 'toggleRankingMode', command: 'beadweaver.toggleRankingMode', withId: false, surfaces: ['sidebar'] },
  // bw-kkqa.2: Sort by score, a header control on the panel and a view/title button on the sidebar's Epics tree (its argument is a scope, not a bead).
  { kind: 'sortByScore', command: 'beadweaver.sortByScore', withId: false, surfaces: ['sidebar', 'panel'] },
];

/** An allow-list entry: a catalogue action missing a surface, and why the parity test lets that stand. */
export interface ParityAllowance {
  command: string;
  reason: string;
}

/**
 * Today's parity gaps (the bw-eazq epic's gap list), so `actionCatalogue.test.ts` is green now. A gap a later
 * bead closes carries that bead's id (`"gap: <bead id>"`, checked by the test); one with no fixing bead carries
 * the reason it is not really a gap -- a different mechanism already gives the other surface the same
 * capability, or the action is intrinsic to the panel's graph canvas and the sidebar has nothing to apply it to.
 * Such a reason names no bead (bw-cmmw, tested): a bead id in prose is how a stale "not done yet (bw-…)" outlived
 * the bead that did it.
 */
export const PARITY_ALLOW_LIST: readonly ParityAllowance[] = [
  { command: 'beadweaver.peekBead', reason: 'panel-only: shows a card on the Dispatch graph canvas; the sidebar has no graph to peek on' },
  { command: 'beadweaver.spotlightEpic', reason: 'panel-only: dims the Dispatch graph to one epic; the sidebar tree already groups rows by epic' },
  { command: 'beadweaver.spotlightState', reason: 'panel-only: dims the Dispatch graph to one state; the sidebar tree already groups rows by state' },
  { command: 'beadweaver.moveEpicUp', reason: 'panel-only: reorders the Graph lanes from their heads; the sidebar Epics tree has no drag-and-drop to match' },
  { command: 'beadweaver.moveEpicDown', reason: 'panel-only: reorders the Graph lanes from their heads; the sidebar Epics tree has no drag-and-drop to match' },
  { command: 'beadweaver.setEpicPriority', reason: 'equivalent capability reachable in the panel via drag reorder of its epic rows, not this command' },
  { command: 'beadweaver.showGuardFrictionReport', reason: 'sidebar-only: acts on the guard-friction Needs you row, which is not a bead and has no panel row; the command palette reaches it regardless' },
  { command: 'beadweaver.fileGuardFrictionBeads', reason: 'sidebar-only: acts on the guard-friction Needs you row, which is not a bead and has no panel row; the command palette reaches it regardless' },
  { command: 'beadweaver.openRunLog', reason: 'sidebar-only: acts on a Checks view row, a run that is not a bead and has no panel row; every view\'s overflow menu, the Dispatch view\'s icon row and the command palette reach it regardless' },
  { command: 'beadweaver.capacityAskContinue', reason: 'sidebar-only: answers the wait queue\'s capacity ask, a Needs you row that is not a bead and has no panel row; the command palette reaches it regardless' },
  { command: 'beadweaver.capacityAskContinueOne', reason: 'sidebar-only: answers the wait queue\'s capacity ask, a Needs you row that is not a bead and has no panel row; the command palette reaches it regardless' },
  { command: 'beadweaver.capacityAskHold', reason: 'sidebar-only: answers the wait queue\'s capacity ask, a Needs you row that is not a bead and has no panel row; the command palette reaches it regardless' },
  { command: 'beadweaver.syncWithOrigin', reason: 'project-level, not a bead action: it catches the integration ref up with origin, so neither bead surface has a row to offer it on; the command palette reaches it' },
  { command: 'beadweaver.updateMain', reason: 'project-level, not a bead action: it fast-forwards the human\'s main to the integration ref, so neither bead surface has a row to offer it on; the command palette reaches it' },
  { command: 'beadweaver.compactStore', reason: 'project-level, not a bead action: it compacts the bead store and force pushes the backup, so neither bead surface has a row to offer it on; the command palette reaches it' },
  { command: 'beadweaver.restoreStore', reason: 'project-level, not a bead action: it replaces the whole bead store from a backup, so neither bead surface has a row to offer it on; the command palette reaches it' },
  { command: 'beadweaver.undoRestoreStore', reason: 'project-level, not a bead action: it puts back the store a restore replaced, so neither bead surface has a row to offer it on; the command palette reaches it' },
  { command: 'beadweaver.backupStore', reason: 'project-level, not a bead action: it backs up the bead store to the destination the user chose, so neither bead surface has a row to offer it on; the command palette reaches it' },
  { command: 'beadweaver.dismissRunawayBead', reason: 'sidebar-only: it dismisses a Needs You row (over-spend / no-commit), an alert on top of the in-session state, which the panel menu keys on and has no row for' },
  { command: 'beadweaver.approveLaunchBead', reason: 'sidebar-only: it answers a Needs You row for a bead held for launch approval before any session exists; the Dispatch panel has no row for a bead that has not started, and the command palette reaches it regardless' },
  { command: 'beadweaver.reviewDoneBead', reason: 'sidebar-only: it answers a Needs You Review row, which the Dispatch panel shows as a plain Review card without these two verbs yet; the command palette reaches it regardless' },
  { command: 'beadweaver.reviewDidntWorkBead', reason: 'sidebar-only: it answers a Needs You Review row, which the Dispatch panel shows as a plain Review card without these two verbs yet; the command palette reaches it regardless' },
  { command: 'beadweaver.closeNoChangeBead', reason: 'sidebar-only: it answers a Needs You No change row; the Dispatch panel card offers Close Bead… for the same end, and the command palette reaches it regardless' },
  { command: 'beadweaver.retryCleanup', reason: 'sidebar-only: it only runs early a cleanup the reconciler already retries on its own, from the Done row of a closed bead, so the panel loses no capability without it' },
  { command: 'beadweaver.deleteOriginBranchAnyway', reason: 'sidebar-only: it answers a Needs You cleanup row, a closed bead the Dispatch panel shows no row for; the command palette reaches it regardless' },
  { command: 'beadweaver.forgetCleanup', reason: 'sidebar-only: it answers a Needs You cleanup row, a closed bead the Dispatch panel shows no row for; the command palette reaches it regardless' },
  { command: 'beadweaver.revertBead', reason: 'sidebar-only: it acts on a closed bead, and the Dispatch panel shows no row for one; the Done rows and the command palette reach it' },
  { command: 'beadweaver.reopenIssue', reason: 'sidebar-only: it acts on a closed bead, and the Dispatch panel shows no row for one; the All Beads tree and the command palette reach it' },
  { command: 'beadweaver.toggleRankingMode', reason: 'sidebar-only: the Dispatch panel dropped its button to give the epic column\'s vertical space to the work; the sidebar\'s view/title toolbar and the command palette still reach it' },
];

/** The catalogue entry for a command, or undefined if none is cataloged. */
export function catalogueEntryFor(command: string): ActionCatalogueEntry | undefined {
  return ACTION_CATALOGUE.find((e) => e.command === command);
}

/**
 * `dispatchPanel.ts`'s `act()` reads a shared verb's command from here by its inspector `kind`, replacing the
 * module's former local `COMMAND` table (bw-eazq.1). Throws for a kind with no catalogue entry: every
 * `ActionKind` the inspector can produce (`dispatchPanelModel.ts`) other than `select`, which the caller
 * handles itself, has one.
 */
export function panelCommandFor(kind: Exclude<ActionKind, 'select'>): { command: string; withId: boolean } {
  const entry = ACTION_CATALOGUE.find((e) => e.kind === kind);
  if (!entry) {
    throw new Error(`actionCatalogue: no entry for inspector action kind "${kind}"`);
  }
  return { command: entry.command, withId: entry.withId };
}
