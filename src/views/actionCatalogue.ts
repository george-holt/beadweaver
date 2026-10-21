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
  // its own mechanism -- the webview/context and view/item/context menus for most, the inspector's own button
  // for verifyNow (not in webview/context: bw-eekp put it only in the tree menu and the inspector).
  { kind: 'sling', command: 'beadweaver.launchBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['ready'] },
  { kind: 'attach', command: 'beadweaver.takeOverBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['needs-input', 'failed', 'awaiting-merge', 'yours', 'in-session'] },
  { kind: 'stop', command: 'beadweaver.stopBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['in-session'] },
  { kind: 'relaunch', command: 'beadweaver.relaunchBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['session-lost'] },
  { kind: 'verifyNow', command: 'beadweaver.verifyNowBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['session-lost', 'retrying'] },
  { kind: 'handBackToSystem', command: 'beadweaver.handBackToSystemBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['yours'] },
  { kind: 'setAside', command: 'beadweaver.setAsideBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'retrying'] },
  { kind: 'answer', command: 'beadweaver.answerQuestion', withId: true, surfaces: ['sidebar', 'panel'], states: ['needs-input', 'failed'] },
  { kind: 'sendBack', command: 'beadweaver.sendBackBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['awaiting-merge'] },
  { kind: 'merge', command: 'beadweaver.mergeBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['awaiting-merge'] },
  { kind: 'mergeReview', command: 'beadweaver.mergeReviewBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['awaiting-merge'] },
  { kind: 'viewDecision', command: 'beadweaver.viewDecisionBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['failed'] },
  { kind: 'connect', command: 'beadweaver.connectBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['session-lost', 'needs-input', 'failed', 'awaiting-merge', 'retrying'] },
  // Hold / Release hold (bw-eptd.5): every non-closed state but cleanup-pending (HOLDABLE_STATES, model/dispatch.ts).
  // Panel only today: reachable from the webview/context menu and the inspector's own button, and from the
  // command palette's QuickPick (dispatchCommands.ts) regardless of surface, but no sidebar tree row carries
  // it yet -- see PARITY_ALLOW_LIST.
  { kind: 'hold', command: 'beadweaver.holdBead', withId: true, surfaces: ['panel'] },
  { kind: 'releaseHold', command: 'beadweaver.releaseHoldBead', withId: true, surfaces: ['panel'] },
  // Show session / Hide session (bw-eptd.2): the webview/context menu (BEAD_MENU), the "is waiting on you"
  // notification's own button, and the command palette's QuickPick; no sidebar tree row carries them yet.
  { kind: 'showSession', command: 'beadweaver.showSessionBead', withId: true, surfaces: ['panel'], states: ['in-session', 'session-lost', 'retrying', 'verifying', 'needs-input', 'failed', 'awaiting-merge', 'merging', 'yours'] },
  { kind: 'hideSession', command: 'beadweaver.hideSessionBead', withId: true, surfaces: ['panel'], states: ['in-session', 'session-lost', 'retrying', 'verifying', 'needs-input', 'failed', 'awaiting-merge', 'merging', 'yours'] },
  { kind: 'viewOutput', command: 'beadweaver.viewOutputBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['in-session', 'session-lost', 'retrying'] },
  { kind: 'openDiff', command: 'beadweaver.diffBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['awaiting-merge'] },
  { kind: 'openDetails', command: 'beadweaver.openBead', withId: true, surfaces: ['sidebar', 'panel'] },
  // Approve in Drafts (the inspector's draft button): opens the Drafts view, also reached from the sidebar's
  // own Views tree / view/title group (not a per-row menu, so outside this parity test's two menus).
  { kind: 'openDrafts', command: 'beadweaver.openDrafts', withId: false, surfaces: ['sidebar', 'panel'] },

  // webview/context extras already offered on a tree row too (view/item/context), not state-gated.
  { kind: 'copyBeadId', command: 'beadweaver.copyBeadId', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'editBead', command: 'beadweaver.editBead', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'slingEpic', command: 'beadweaver.slingEpic', withId: true, surfaces: ['sidebar', 'panel'] },

  // approveDraft and copySessionId gained a sidebar equivalent in bw-eazq.5 (view/item/context, gated on the
  // same real capability -- a draft bead, a bead that records a session -- as the panel's own menu). The three
  // graph-canvas actions below (Peek, Spotlight epic/state) still have no sidebar tree to act on -- see
  // PARITY_ALLOW_LIST.
  { kind: 'approveDraft', command: 'beadweaver.approveDraft', withId: true, surfaces: ['sidebar', 'panel'], states: ['draft'] },
  { kind: 'copySessionId', command: 'beadweaver.copySessionId', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'peekBead', command: 'beadweaver.peekBead', withId: true, surfaces: ['panel'] },
  { kind: 'spotlightEpic', command: 'beadweaver.spotlightEpic', withId: true, surfaces: ['panel'] },
  { kind: 'spotlightState', command: 'beadweaver.spotlightState', withId: true, surfaces: ['panel'] },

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
  { kind: 'confirmAlreadyMerged', command: 'beadweaver.confirmAlreadyMergedBead', withId: true, surfaces: ['sidebar', 'panel'], states: ['failed', 'blocked', 'yours'] },
  { kind: 'viewSessionLog', command: 'beadweaver.viewSessionLog', withId: true, surfaces: ['sidebar', 'panel'], states: ['failed', 'blocked'] },
  { kind: 'viewVerifyLog', command: 'beadweaver.viewVerifyLog', withId: true, surfaces: ['sidebar', 'panel'], states: ['failed', 'blocked'] },
  { kind: 'setEpicPriority', command: 'beadweaver.setEpicPriority', withId: true, surfaces: ['sidebar'] },
  { kind: 'focusEpic', command: 'beadweaver.focusEpic', withId: true, surfaces: ['sidebar'] },
  // The guard-friction row's verbs (bw-vzgs.8): a Needs you row that is not a bead, so it has no panel row.
  { kind: 'showGuardFrictionReport', command: 'beadweaver.showGuardFrictionReport', withId: false, surfaces: ['sidebar'], states: ['guard-friction'] },
  { kind: 'fileGuardFrictionBeads', command: 'beadweaver.fileGuardFrictionBeads', withId: false, surfaces: ['sidebar'], states: ['guard-friction'] },

  // Closed by bw-eazq.3: the panel's own bead-row context menu (webview/context, BEAD_MENU's new `6_manage`
  // group) now offers Close Issue…, Undefer Issue and Delete Bead… on every webview, and New Child Bead… on
  // an epic row, the same commands the sidebar's All Issues tree already ran.
  { kind: 'closeIssue', command: 'beadweaver.closeIssue', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'undeferIssue', command: 'beadweaver.undeferIssue', withId: true, surfaces: ['sidebar', 'panel'], states: ['deferred'] },
  { kind: 'newChildBead', command: 'beadweaver.newChildBead', withId: true, surfaces: ['sidebar', 'panel'] },
  { kind: 'deleteIssue', command: 'beadweaver.deleteIssue', withId: true, surfaces: ['sidebar', 'panel'] },

  // Closed by bw-eazq.3: a header control (Create Issue…) and a control beside Reset to suggested (Toggle
  // Ranking Mode), posted to dispatchPanel.ts and routed to the exact commands the sidebar's `view/title`
  // toolbar runs -- outside the webview/context and view/item/context parity check itself (EXTRA_SURFACES
  // in actionCatalogue.test.ts), same as the sidebar's own toolbar reach for these two.
  { kind: 'createIssue', command: 'beadweaver.createIssue', withId: false, surfaces: ['sidebar', 'panel'] },
  { kind: 'toggleRankingMode', command: 'beadweaver.toggleRankingMode', withId: false, surfaces: ['sidebar', 'panel'] },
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
 */
export const PARITY_ALLOW_LIST: readonly ParityAllowance[] = [
  { command: 'beadweaver.peekBead', reason: 'panel-only: shows a card on the Dispatch graph canvas; the sidebar has no graph to peek on' },
  { command: 'beadweaver.spotlightEpic', reason: 'panel-only: dims the Dispatch graph to one epic; the sidebar tree already groups rows by epic' },
  { command: 'beadweaver.spotlightState', reason: 'panel-only: dims the Dispatch graph to one state; the sidebar tree already groups rows by state' },
  { command: 'beadweaver.setEpicPriority', reason: 'equivalent capability reachable in the panel via drag reorder (bw-reme.6), not this command' },
  { command: 'beadweaver.focusEpic', reason: 'equivalent capability reachable in the panel via the epic arrow / Spotlight epic, not this command' },
  { command: 'beadweaver.holdBead', reason: 'panel-only today: no sidebar tree row context menu entry yet (bw-eptd.5); the command palette reaches it on any surface regardless' },
  { command: 'beadweaver.releaseHoldBead', reason: 'panel-only today: no sidebar tree row context menu entry yet (bw-eptd.5); the command palette reaches it on any surface regardless' },
  { command: 'beadweaver.showSessionBead', reason: 'panel-only today: no sidebar tree row context menu entry yet (bw-eptd.2); the "is waiting on you" notification and the command palette reach it on any surface regardless' },
  { command: 'beadweaver.hideSessionBead', reason: 'panel-only today: no sidebar tree row context menu entry yet (bw-eptd.2); the command palette reaches it on any surface regardless' },
  { command: 'beadweaver.showGuardFrictionReport', reason: 'sidebar-only: acts on the guard-friction Needs you row (bw-vzgs.8), which is not a bead and has no panel row; the command palette reaches it regardless' },
  { command: 'beadweaver.fileGuardFrictionBeads', reason: 'sidebar-only: acts on the guard-friction Needs you row (bw-vzgs.8), which is not a bead and has no panel row; the command palette reaches it regardless' },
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
