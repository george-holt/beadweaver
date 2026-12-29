import type { DispatchItem, DispatchState } from '../dispatch/model/dispatch';
import { HOLDABLE_STATES, SESSION_STATES, WAITING_STATES } from '../dispatch/model/dispatch';
import type { ActionKind } from './dispatchPanelModel';
import { esc } from './html';

/**
 * What a bead row or tile in a Beadweaver webview tells VS Code's native `webview/context` menu
 * (https://code.visualstudio.com/api/extension-guides/webview#context-menus). The page posts nothing: VS Code
 * evaluates the `when` clauses over these keys and runs the chosen command with this object as its argument,
 * so a command gets `id` and nothing it can trust beyond that — it re-reads the bead before acting.
 *
 * Every flag is written, `false` included (bw-suxd.1): VS Code merges the context of the clicked element's
 * ancestors under its own, so a flag left out of a bead nested inside another bead's element (a Peek link or
 * unblock-path button inside the selected bead's detail) would inherit that other bead's value. The `when`
 * clauses test truthiness, so `false` reads the same as absent did.
 */
export interface BeadContext {
  webviewSection: 'bead';
  id: string;
  /** The dispatch state when the row was drawn; empty for a bead the dispatcher does not track (closed, or not read yet). */
  beadState: string;
  /** Whether the bead records a session: Copy session ID's `when` clause tests it. */
  beadSession: boolean;
  /** Whether the bead has a registered session terminal (bw-zfkb.5): Attach on an In-session bead tests it. */
  beadTerminal: boolean;
  /**
   * Whether it is a manual claim (`yours`, no sling/session record, bw-vsnu): hides the verbs that
   * are certain to refuse or do nothing on it (Hand back to system, Take over).
   */
  beadManual: boolean;
  /** Whether the bead is an epic (bw-acng): Sling Epic's `when` clause tests it. */
  beadEpic: boolean;
  /** Whether the hold overlay (bw-eptd.5) is set: Release hold's `when` clause tests it; Hold's tests its absence. */
  beadHeld: boolean;
  /** Whether the reconciler flagged it `endedNoHandoff` (bw-rzuv.3): Set aside on a dead `retrying` bead tests it (bw-cmmw). */
  beadEnded: boolean;
  /** Whether it is a stalled `in-session` bead not yet ended (`stalledLive`, bw-cmmw): a `stalledStates` verb tests it. */
  beadStalled: boolean;
  /** Whether it is a running bead whose session went idle with no handoff (`DispatchItem.sessionStopped`, bw-cymg): a `stoppedStates` verb tests it. */
  beadStopped: boolean;
  /** Whether its recorded session never wrote a transcript (`DispatchItem.neverStarted`, bw-jrmm): a `neverStartedStates` verb (Relaunch) tests it. */
  beadNeverStarted: boolean;
  /** Hide the editor-style Cut/Copy/Paste items: a bead row has no text to edit. */
  preventDefaultContextMenuItems: true;
}

/** `session`: the session id the bead records, if any (a blank one counts as none). */
export function beadContext(id: string, state: string | undefined, session?: string, terminal = false, manual = false, epic = false, held = false, ended = false, stalled = false, neverStarted = false, stopped = false): BeadContext {
  return {
    webviewSection: 'bead',
    id,
    beadState: state ?? '',
    beadSession: Boolean(session?.trim()),
    beadTerminal: terminal,
    beadManual: manual,
    beadEpic: epic,
    beadHeld: held,
    beadEnded: ended,
    beadStalled: stalled,
    beadStopped: stopped,
    beadNeverStarted: neverStarted,
    preventDefaultContextMenuItems: true,
  };
}

/** The attribute as a props object, for the Preact page to spread onto a bead's element. */
export function contextProps(id: string, state: string | undefined, session?: string, terminal = false, manual = false, epic = false, held = false, ended = false, stalled = false, neverStarted = false, stopped = false): { 'data-vscode-context': string } {
  return { 'data-vscode-context': JSON.stringify(beadContext(id, state, session, terminal, manual, epic, held, ended, stalled, neverStarted, stopped)) };
}

/** A stalled `in-session` bead whose session has not (yet) ended without a handoff (bw-cmmw): the one the sidebar's
 * `stalled` Needs-you row stands for. An ended one has no live session left (bw-zsxw). */
export const stalledLive = (i: Pick<DispatchItem, 'stalled' | 'endedNoHandoff'>): boolean => i.stalled && !i.endedNoHandoff;

/** What `bindSessionShown` needs of the store: the model's items, and when a fresh one has been derived. */
export interface SessionShownStore {
  model: { items: readonly Pick<DispatchItem, 'id' | 'sessionShown'>[] } | undefined;
  onDidChange(cb: () => void): void;
}

/**
 * The ids whose session is already shown (a terminal or a VS Code Claude window, bw-mzcx), published as the global
 * context key `beadweaver.sessionShown`: a webview context menu's `when`/`enablement` can only test the clicked row's own
 * context plus global keys, never a live list. Connect read it until bw-eptd.7 removed Connect; it stays published for
 * any menu that needs it. Set now and again on every model change (including to none, with no model); an array, since
 * VS Code's context store holds JSON-plain values, not Sets.
 */
export function bindSessionShown(store: SessionShownStore, setContext: (key: string, value: unknown) => void): void {
  const push = (): void => setContext('beadweaver.sessionShown', store.model?.items.filter((i) => i.sessionShown).map((i) => i.id) ?? []);
  push();
  store.onDidChange(push);
}

/** What `bindLabelConflict` needs of the store. */
export interface LabelConflictStore {
  model: { items: readonly Pick<DispatchItem, 'id' | 'labelConflict'>[] } | undefined;
  onDidChange(cb: () => void): void;
}

/**
 * Resolve Label Conflict… (webview menus, bw-eazq.2): a bead's `labelConflict` is a convention violation
 * orthogonal to its `state` (the sidebar shows it beside whatever state the bead is otherwise in), so it
 * cannot be a `beadState`-gated `when` clause the way the state verbs are. Published as a global context key,
 * same mechanism as `bindSessionShown` (bw-mzcx): `beadweaver.resolveLabelConflict`'s `when` reads it with
 * `id in beadweaver.labelConflictIds`.
 */
export function bindLabelConflict(store: LabelConflictStore, setContext: (key: string, value: unknown) => void): void {
  const push = (): void => setContext('beadweaver.labelConflictIds', store.model?.items.filter((i) => i.labelConflict !== undefined).map((i) => i.id) ?? []);
  push();
  store.onDidChange(push);
}

/** What `bindMergedUnverified` needs of the store. */
export interface MergedUnverifiedStore {
  model: { items: readonly Pick<DispatchItem, 'id' | 'mergedUnverified'>[] } | undefined;
  onDidChange(cb: () => void): void;
}

/** Confirm Merged… (webview menus, bw-eazq.2): `mergedUnverified` is independent of `state` for the same
 * reason `labelConflict` is (see `bindLabelConflict`) -- published the same way, as `beadweaver.mergedUnverifiedIds`. */
export function bindMergedUnverified(store: MergedUnverifiedStore, setContext: (key: string, value: unknown) => void): void {
  const push = (): void => setContext('beadweaver.mergedUnverifiedIds', store.model?.items.filter((i) => i.mergedUnverified).map((i) => i.id) ?? []);
  push();
  store.onDidChange(push);
}

/** What `bindAsking` needs: the permission broker's own pending-ask source (`combinedAsks` in extension.ts), not the dispatch store -- a pending ask is not a `DispatchItem` field. */
export interface AskingSource {
  pending(): readonly { beadId: string }[];
  onDidChange(cb: () => void): void;
}

/** Answer/Deny Session's Ask (webview menus, bw-eazq.2): a live pending ask is tracked by the permission
 * broker, correlated by bead id, not by `DispatchItem` state -- published the same way as `bindLabelConflict`,
 * as `beadweaver.askingIds`. */
export function bindAsking(source: AskingSource, setContext: (key: string, value: unknown) => void): void {
  const push = (): void => setContext('beadweaver.askingIds', [...new Set(source.pending().map((a) => a.beadId))]);
  push();
  source.onDidChange(push);
}

/** The attribute for server-rendered pages; `terminal` and `manual` trail the original parameters so existing callers keep their positions. */
export function contextAttr(id: string, state: string | undefined, session?: string, epic = false, held = false, terminal = false, manual = false, ended = false, stalled = false): string {
  return ` data-vscode-context="${esc(JSON.stringify(beadContext(id, state, session, terminal, manual, epic, held, ended, stalled)))}"`;
}

/** The README's four menu groups (rev-4 §3), plus `6_manage` (bw-eazq.3: the Issues-list lifecycle verbs the
 * panel lacked -- Close, Undefer, New Child, Delete), in order; the names are package.json's `webview/context`
 * groups. */
export type MenuGroup = '1_state' | '2_peek' | '3_spotlight' | '4_copy' | '5_edit' | '6_manage';

export interface BeadMenuItem {
  command: string;
  group: MenuGroup;
  /** Shown only in these states; absent: every bead. */
  states?: readonly DispatchState[];
  /** Also shown in these states, but only for a bead with a registered session terminal (`beadTerminal`). */
  terminalStates?: readonly DispatchState[];
  /** Also shown in these states, but only for a bead the reconciler flagged `endedNoHandoff` (`beadEnded`, bw-cmmw). */
  endedStates?: readonly DispatchState[];
  /** Also shown in these states, but only for a live stalled bead (`beadStalled`, `stalledLive`, bw-cmmw). */
  stalledStates?: readonly DispatchState[];
  /** Also shown in these states, but only for a bead whose session stopped with no handoff (`beadStopped`, bw-cymg). */
  stoppedStates?: readonly DispatchState[];
  /** Also shown in these states, but only for a bead whose recorded session never wrote a transcript (`beadNeverStarted`, bw-jrmm). */
  neverStartedStates?: readonly DispatchState[];
  /** Shown only when the bead records a session (`beadSession`). */
  session?: true;
  /** Hidden on a manual claim (`beadManual`, bw-vsnu): see `VerbSpec.hideWhenManual`. */
  hideWhenManual?: true;
  /** Shown only when the bead is an epic (`beadEpic`, bw-acng): Sling Epic, gated by bead type rather than by `states`. */
  epic?: true;
  /** Hidden while the hold overlay is set (`beadHeld`, bw-eptd.5): Hold itself, see `VerbSpec.hideWhenHeld`. */
  hideWhenHeld?: true;
  /** Shown only while the hold overlay is set (`beadHeld`, bw-eptd.5): Release hold, see `VerbSpec.onlyWhenHeld`. */
  onlyWhenHeld?: true;
  /** Shown only when the bead has a live pending ask (bw-eazq.2): Answer/Deny Session's Ask, gated by `bindAsking`'s published ids rather than by `states`. */
  asking?: true;
  /** Shown only when the bead carries a label conflict (bw-eazq.2): Resolve Label Conflict…, gated by `bindLabelConflict`'s published ids rather than by `states`. */
  labelConflict?: true;
  /** Shown only when the bead merged unverified (bw-eazq.2): Confirm Merged…, gated by `bindMergedUnverified`'s published ids rather than by `states`. */
  mergedUnverified?: true;
  /** Hidden on a closed bead (bw-vrtg): only the All Issues tree lists one, so only `treeMenuSuffix`'s `closed=1` ever sets it. */
  hideWhenClosed?: true;
}

export interface VerbSpec {
  command: string;
  kind: ActionKind;
  /** The states this verb is offered in (the epic's "Verb contract per state", bw-vczt). */
  states: readonly DispatchState[];
  /**
   * States in which it is offered only to a bead the reconciler flagged `endedNoHandoff` (bw-rzuv.3): the session is gone and wrote no
   * fresh handoff. The inspector, the webview context menu (`beadEnded`, bw-cmmw) and the sidebar rows all know the flag.
   */
  endedStates?: readonly DispatchState[];
  /** States in which it is offered only to a bead with a registered session terminal (bw-zfkb.5): Attach on an In-session bead. */
  terminalStates?: readonly DispatchState[];
  /** States in which it is offered only to a live stalled bead (`stalledLive`, bw-cmmw). No verb uses it since Connect went (bw-eptd.7). */
  stalledStates?: readonly DispatchState[];
  /**
   * States in which it is offered only to a bead whose session stopped with no handoff (bw-cymg): the process may still
   * be up (a chat that could not sign in), so the bead never reads session-lost, and nothing else would give it back.
   */
  stoppedStates?: readonly DispatchState[];
  /**
   * States in which it is offered only to a bead whose recorded session never wrote a transcript (bw-jrmm): Show Session
   * and the verify retry have nothing to resume there, so Relaunch is the only way to start a session.
   */
  neverStartedStates?: readonly DispatchState[];
  /**
   * Hidden on a manual claim (bw-vsnu): a verb that is certain to refuse on a bead the dispatcher never
   * held -- Show Session (bw-eptd.7) has no `dispatch_session` to resume on one. Only ever matters in the `yours`
   * state, since that is the only state a manual claim is ever in.
   */
  hideWhenManual?: true;
  /** Hidden once the hold overlay (bw-eptd.5) is already set: Hold itself, which only makes sense to offer once. */
  hideWhenHeld?: true;
  /** Offered only while the hold overlay (bw-eptd.5) is set: Release hold, the only way to undo it. */
  onlyWhenHeld?: true;
}

/**
 * The lifecycle verbs shared by this menu and the inspector's buttons (`actionsOf` in
 * dispatchPanelModel.ts), one source for which states offer which verb (tested equal, by state —
 * not by order: the menu groups by habit, the inspector puts the primary verb first, and those two
 * orders differ by design, matching this table's declaration order).
 *
 * Not here, because the two surfaces genuinely differ on purpose:
 * `beadweaver.viewOutputBead` (bw-eekp: also offered on `retrying` in this menu, which the
 * inspector's primary-button list leaves out), the decision screen and the diff (Merge…, View
 * decision…, Open diff: looking, not lifecycle) and `beadweaver.openBead`/`copyBeadId` (always
 * offered, not state-gated, so they are not "a verb per state"). A state with no entry at all here
 * (queued, outside, gated, …) offers no shared lifecycle verb but Hold; the inspector still
 * gives most of those a bespoke, non-shared informational button (open details, select a blocker, …),
 * and `retrying`'s own asymmetry (Show Session in this menu, nothing in the inspector while its session runs)
 * predates this table.
 */
export const VERB_TABLE: readonly VerbSpec[] = [
  // Sling on a waiting (blocked) bead (bw-vddu): the launcher queues it behind its blockers (bw-fuzw).
  { command: 'beadweaver.launchBead', kind: 'sling', states: ['ready', 'waiting'] },
  // Start session (bw-eptd.6): a sling whose session terminal is shown at once; replaces a manual claim as the way to
  // work an Eligible bead with its session, inside the one lifecycle.
  { command: 'beadweaver.startSessionBead', kind: 'startSession', states: ['ready'] },
  // Stop (bw-vbvr): works on an In-session bead whether or not it has a terminal (SessionControl.stop handles both).
  { command: 'beadweaver.stopBead', kind: 'stop', states: ['in-session'] },
  { command: 'beadweaver.relaunchBead', kind: 'relaunch', states: ['session-lost'], stoppedStates: ['in-session'], neverStartedStates: ['needs-input', 'failed'] },
  // The five verbs every Waiting-on-you reason offers (bw-eptd.7, D4): Show Session, Verify now, Merge, Set aside and
  // Hold -- `WAITING_STATES` is the reasons' two families plus Ready to merge. Show Session (bw-eptd.2) is offered wherever a session can exist and replaces Input needed…, Send back…, Retry and Connect…: its next handoff
  // is verified as a fresh handoff. Merge asks which failed checks to override on checks-failed (bw-eptd.4) and refuses,
  // with its reason, a bead with nothing to merge.
  { command: 'beadweaver.showSessionBead', kind: 'showSession', states: SESSION_STATES, hideWhenManual: true },
  // Verify now (bw-eptd.11): also on every other open bead, whatever its label; what it then does (re-check, verify, leave a
  // working session alone, bring one forward with why, or say why not) is `verifyNowDecision`'s (src/dispatch/verifyNow.ts),
  // not the menu's. The inspector puts it first where it would verify (`verbsOf`).
  { command: 'beadweaver.verifyNowBead', kind: 'verifyNow', states: HOLDABLE_STATES },
  { command: 'beadweaver.mergeBead', kind: 'merge', states: WAITING_STATES },
  { command: 'beadweaver.setAsideBead', kind: 'setAside', states: ['session-lost', 'runner-offline', ...WAITING_STATES, 'yours'], endedStates: ['retrying'], stoppedStates: ['in-session'] },
  // Hold / Release hold (bw-eptd.5): an overlay on any non-closed state (HOLDABLE_STATES excludes
  // cleanup-pending, the one state that only ever names a closed bead), told apart by `beadHeld`
  // rather than by `states` -- the two are mutually exclusive on any one bead.
  { command: 'beadweaver.holdBead', kind: 'hold', states: HOLDABLE_STATES, hideWhenHeld: true },
  { command: 'beadweaver.releaseHoldBead', kind: 'releaseHold', states: HOLDABLE_STATES, onlyWhenHeld: true },
];

/** The rows of `VERB_TABLE` the state-keyed webview menu can show. */
const MENU_VERBS = VERB_TABLE.filter((v) => v.states.length > 0);

/**
 * Whether `verb` is offered for a bead in `state`; `ended` is the reconciler's `endedNoHandoff` flag
 * for it, `terminal` whether it has a registered session terminal, `manual` whether it is a manual
 * claim (bw-vsnu): a `hideWhenManual` verb is never offered to one, regardless of what else matched.
 * `held` is the hold overlay (bw-eptd.5): a `hideWhenHeld` verb (Hold) is never offered once it is
 * set, an `onlyWhenHeld` one (Release hold) only once it is.
 */
export const verbOffered = (verb: VerbSpec, state: DispatchState, ended = false, terminal = false, manual = false, held = false, stalled = false, neverStarted = false, stopped = false): boolean =>
  (verb.states.includes(state) ||
    (stopped && (verb.stoppedStates?.includes(state) ?? false)) ||
    (neverStarted && (verb.neverStartedStates?.includes(state) ?? false)) ||
    (ended && (verb.endedStates?.includes(state) ?? false)) ||
    (terminal && (verb.terminalStates?.includes(state) ?? false)) ||
    (stalled && (verb.stalledStates?.includes(state) ?? false))) &&
  !(verb.hideWhenManual && manual) &&
  !(verb.hideWhenHeld && held) &&
  !(verb.onlyWhenHeld && !held);

/** Where `viewOutputBead` (bw-eekp, bespoke: see `VERB_TABLE`) sits relative to the shared verbs: just before Show Session, in both this menu and the inspector. */
const SHOW_SESSION_INDEX = MENU_VERBS.findIndex((v) => v.kind === 'showSession');

const stateVerb = (v: VerbSpec): BeadMenuItem => ({
  command: v.command,
  group: '1_state',
  states: v.states,
  ...(v.terminalStates ? { terminalStates: v.terminalStates } : {}),
  ...(v.endedStates ? { endedStates: v.endedStates } : {}),
  ...(v.stalledStates ? { stalledStates: v.stalledStates } : {}),
  ...(v.stoppedStates ? { stoppedStates: v.stoppedStates } : {}),
  ...(v.neverStartedStates ? { neverStartedStates: v.neverStartedStates } : {}),
  ...(v.hideWhenManual ? { hideWhenManual: true as const } : {}),
  ...(v.hideWhenHeld ? { hideWhenHeld: true as const } : {}),
  ...(v.onlyWhenHeld ? { onlyWhenHeld: true as const } : {}),
});

/**
 * The menu, in the README's groups (rev-4 §3, bw-vczt.7, plus `5_edit` added bw-yzwf.9) and in display order:
 * package.json's `webview/context` entries follow it (tested). 1, state verbs: `VERB_TABLE`'s lifecycle verbs, in
 * its order so each state's primary (the inspector's first button) comes first, plus two bespoke items
 * deliberately not shared with the inspector (see `VERB_TABLE`): `viewOutputBead` (bw-eekp: also offered on `retrying` here, which the
 * inspector's primary-button list omits) and `slingEpic` (bw-acng: gated on bead type via `beadEpic`, not on
 * `states`, since an epic row never carries a dispatch state — it is grouped with the state verbs because, like
 * Launch, it is a lifecycle verb that starts work). 2, Peek and Open bead; 3, Spotlight epic and state; 4, Copy bead
 * ID, and Copy session ID when the bead records a session; 5, Edit Bead… (bw-yzwf.9: the field-action hub),
 * offered on every bead regardless of state. The Needs-you and Sessions tree menus in package.json, and its
 * `webview/context` `when` clauses, must list the same states (tested).
 */
export const BEAD_MENU: readonly BeadMenuItem[] = [
  ...MENU_VERBS.slice(0, SHOW_SESSION_INDEX).map(stateVerb),
  { command: 'beadweaver.viewOutputBead', group: '1_state', states: ['in-session', 'session-lost', 'retrying'] },
  ...MENU_VERBS.slice(SHOW_SESSION_INDEX).map(stateVerb),
  { command: 'beadweaver.startEpic', group: '1_state', epic: true },
  // Hide session (bw-eptd.2): every Lite session runs hidden; Show Session shows one and this puts it away again. Not in
  // VERB_TABLE: offered in every state a session can exist in, refusing with a reason when nothing is showing.
  { command: 'beadweaver.hideSessionBead', group: '1_state', states: SESSION_STATES },
  // Looking before deciding, not lifecycle verbs (bw-eptd.7 keeps VERB_TABLE to the five on a waiting bead): Merge…
  // opens the decision screen (bw-jmqz.5: the [review] criteria, Accept and defer, Reject), View decision… the same
  // screen for a failure (bw-btfj), Open diff the branch's diff.
  { command: 'beadweaver.mergeReviewBead', group: '1_state', states: ['awaiting-merge'] },
  { command: 'beadweaver.viewDecisionBead', group: '1_state', states: ['failed'] },
  { command: 'beadweaver.diffBead', group: '1_state', states: ['awaiting-merge'] },

  // Sidebar parity (bw-eazq.2): the asks, label conflict, merge confirmations and logs the sidebar's Needs You
  // tree already offers. Answer/Deny an ask, Resolve Label Conflict… and Confirm Merged… are gated by a live
  // condition orthogonal to `state` (a pending ask, `labelConflict`, `mergedUnverified`), published as global
  // context keys (`bindAsking`/`bindLabelConflict`/`bindMergedUnverified`) rather than by `states`; Confirm
  // Already Merged…, View Session Log and View Verify Log key off the sidebar's 'failed'/'blocked' and
  // 'yours' viewItem kinds, which are both just today's DispatchState 'failed'/'yours' under a different tree
  // label (`FAILED_LIKE_KINDS` in needsYouModel.ts), so a plain `states` gate already matches.
  { command: 'beadweaver.answerAsk', group: '1_state', asking: true },
  { command: 'beadweaver.denyAsk', group: '1_state', asking: true },
  { command: 'beadweaver.resolveLabelConflict', group: '1_state', labelConflict: true },
  { command: 'beadweaver.confirmMergedUnverifiedBead', group: '1_state', mergedUnverified: true },
  { command: 'beadweaver.confirmAlreadyMergedBead', group: '1_state', states: ['failed'] },
  { command: 'beadweaver.viewSessionLog', group: '1_state', states: ['failed'] },
  // bw-ruag: a passing verify run logs its output too, so a human about to Merge can open it.
  { command: 'beadweaver.viewVerifyLog', group: '1_state', states: ['failed', 'awaiting-merge'] },
  // Close-out Review… (bw-msxj.2): the epic's evidence per acceptance criterion, on any epic row any time -- the
  // same bead-type gate as Sling Epic (`beadEpic`), not a state.
  { command: 'beadweaver.closeoutReview', group: '1_state', epic: true },

  { command: 'beadweaver.peekBead', group: '2_peek' },
  { command: 'beadweaver.openBead', group: '2_peek' },
  { command: 'beadweaver.spotlightEpic', group: '3_spotlight' },
  { command: 'beadweaver.spotlightState', group: '3_spotlight' },
  { command: 'beadweaver.copyBeadId', group: '4_copy' },
  { command: 'beadweaver.copySessionId', group: '4_copy', session: true },
  // Edit Bead… (bw-yzwf.9, now the single-form bead panel: bw-yzwf.11): offered on every bead regardless of state.
  { command: 'beadweaver.editBead', group: '5_edit' },

  // Lifecycle management (bw-eazq.3, sidebar parity): Close Issue… and Delete Bead… apply regardless of
  // state, like Edit Bead…; Undefer Issue only once deferred; New Child Bead… only on an epic row, the same
  // bead-type gate as Sling Epic (`beadEpic`, bw-acng), not a state.
  { command: 'beadweaver.closeIssue', group: '6_manage', hideWhenClosed: true },
  { command: 'beadweaver.undeferIssue', group: '6_manage', states: ['deferred'] },
  { command: 'beadweaver.newChildBead', group: '6_manage', epic: true },
  // Move Epic Up / Down (bw-jxpx): the Graph's lane heads are the one place epics are reordered by hand, so the
  // keyboard-free route is the epic's context menu there; an epic row only, like New Child Bead….
  { command: 'beadweaver.moveEpicUp', group: '6_manage', epic: true },
  { command: 'beadweaver.moveEpicDown', group: '6_manage', epic: true },
  { command: 'beadweaver.deleteIssue', group: '6_manage' },
];

/** The items offered a bead in `state` (undefined: untracked), with or without a recorded session, terminal,
 * manual claim, epic type, the hold overlay (bw-eptd.5), a live pending ask, a label conflict, a
 * merged-unverified flag, an ended-without-a-handoff flag or a live stall (bw-cmmw). */
export function menuFor(
  state: string | undefined,
  session = false,
  terminal = false,
  manual = false,
  epic = false,
  held = false,
  asking = false,
  labelConflict = false,
  mergedUnverified = false,
  ended = false,
  stalled = false,
  closed = false,
  neverStarted = false,
  stopped = false,
): BeadMenuItem[] {
  const inAny = (states: readonly DispatchState[] | undefined): boolean => state !== undefined && ((states ?? []) as readonly string[]).includes(state);
  return BEAD_MENU.filter(
    (m) =>
      (m.states === undefined || inAny(m.states) || (terminal && inAny(m.terminalStates)) || (ended && inAny(m.endedStates)) || (stalled && inAny(m.stalledStates)) || (neverStarted && inAny(m.neverStartedStates)) || (stopped && inAny(m.stoppedStates))) &&
      (m.session !== true || session) &&
      (m.epic !== true || epic) &&
      (m.asking !== true || asking) &&
      (m.labelConflict !== true || labelConflict) &&
      (m.mergedUnverified !== true || mergedUnverified) &&
      !(m.hideWhenManual && manual) &&
      !(m.hideWhenHeld && held) &&
      !(m.onlyWhenHeld && !held) &&
      !(m.hideWhenClosed && closed),
  );
}

/** Everything `menuFor` gates on, for one bead: what a webview element's `BeadContext` plus the three global id-list
 * keys (`bindAsking`/`bindLabelConflict`/`bindMergedUnverified`) tell the graph's menu. */
export interface MenuFacts {
  /** The dispatch state; empty for a bead the dispatcher does not track (closed) or an epic. */
  state: string;
  session: boolean;
  terminal: boolean;
  manual: boolean;
  epic: boolean;
  held: boolean;
  ended: boolean;
  stalled: boolean;
  stopped: boolean;
  neverStarted: boolean;
  asking: boolean;
  labelConflict: boolean;
  mergedUnverified: boolean;
  /** A closed bead's row (bw-vrtg): it has no dispatch state, like an epic, so the state cannot tell the two apart. */
  closed: boolean;
}

/** The facts for `item` (undefined: a closed or unread bead, or an epic with `epic`), and whether it has a live pending ask or is a closed row. */
export function menuFactsOf(
  item: Pick<DispatchItem, 'state' | 'session' | 'terminal' | 'manualClaim' | 'onHold' | 'endedNoHandoff' | 'stalled' | 'labelConflict' | 'mergedUnverified' | 'sessionStopped'> & { neverStarted?: boolean; sessionless?: boolean } | undefined,
  opts: { epic?: boolean; asking?: boolean; closed?: boolean } = {},
): MenuFacts {
  return {
    state: item?.state ?? '',
    session: Boolean(item?.session?.trim()),
    terminal: Boolean(item?.terminal),
    // A Beadweaver-made bead (bw-dagv) has no session to resume either: hide the same verbs a manual claim hides.
    manual: Boolean(item?.manualClaim || item?.sessionless),
    epic: opts.epic === true,
    held: Boolean(item?.onHold),
    ended: Boolean(item?.endedNoHandoff),
    stalled: item !== undefined && stalledLive(item),
    stopped: Boolean(item?.sessionStopped),
    neverStarted: Boolean(item?.neverStarted),
    asking: opts.asking === true,
    labelConflict: item?.labelConflict !== undefined,
    mergedUnverified: Boolean(item?.mergedUnverified),
    closed: opts.closed === true,
  };
}

/** `menuFor`, from one `MenuFacts`. */
export const menuForFacts = (f: MenuFacts): BeadMenuItem[] =>
  menuFor(f.state === '' ? undefined : f.state, f.session, f.terminal, f.manual, f.epic, f.held, f.asking, f.labelConflict, f.mergedUnverified, f.ended, f.stalled, f.closed, f.neverStarted, f.stopped);

/** The sidebar trees that carry the graph's bead menu (bw-cmmw): every bead row in them gets `treeMenuSuffix`. */
export const SIDEBAR_BEAD_VIEWS = ['beadweaver.activeBeads', 'beadweaver.epics'] as const;

/**
 * The graph-canvas verbs a sidebar tree has nothing to apply to (actionCatalogue.ts's PARITY_ALLOW_LIST says why):
 * every other `BEAD_MENU` item is also a sidebar tree row's right-click entry.
 */
export const GRAPH_ONLY_COMMANDS: readonly string[] = ['beadweaver.peekBead', 'beadweaver.spotlightEpic', 'beadweaver.spotlightState', 'beadweaver.moveEpicUp', 'beadweaver.moveEpicDown'];

const bit = (b: boolean): string => (b ? '1' : '0');

/**
 * What a sidebar tree row appends to its own contextValue (bw-cmmw): a tree item can tell a `view/item/context` menu
 * nothing but `viewItem`, so the facts the webview passes as `BeadContext` keys ride on it as `;key=value;` tokens.
 * The row's own kind (`session.yours`, `needsyou.failed.shown`, `queue.bead`, `epic` ...) stays first, so the inline
 * icons and the sidebar-only entries keyed on it still match (`^kind;`).
 */
export function treeMenuSuffix(f: MenuFacts): string {
  return (
    `;state=${f.state};session=${bit(f.session)};terminal=${bit(f.terminal)};manual=${bit(f.manual)};epic=${bit(f.epic)};held=${bit(f.held)}` +
    `;ended=${bit(f.ended)};stalled=${bit(f.stalled)};stopped=${bit(f.stopped)};neverstarted=${bit(f.neverStarted)};asking=${bit(f.asking)};conflict=${bit(f.labelConflict)};unverified=${bit(f.mergedUnverified)};closed=${bit(f.closed)};`
  );
}

/**
 * The `view/item/context` `when` clause a `BEAD_MENU` item gets on the sidebar trees (bw-cmmw): the same gate as its
 * `webview/context` entry, read off `treeMenuSuffix`'s tokens instead of `BeadContext` keys. package.json's entries are
 * these strings verbatim (tested).
 */
export function treeMenuWhen(m: BeadMenuItem): string {
  const views = `(${SIDEBAR_BEAD_VIEWS.map((v) => `view == ${v}`).join(' || ')})`;
  const st = (states: readonly string[]) => `viewItem =~ /;state=(${states.join('|')});/`;
  const alts = [
    ...(m.states !== undefined ? [st(m.states)] : []),
    ...(m.terminalStates ? [`${st(m.terminalStates)} && viewItem =~ /;terminal=1;/`] : []),
    ...(m.endedStates ? [`${st(m.endedStates)} && viewItem =~ /;ended=1;/`] : []),
    ...(m.stalledStates ? [`${st(m.stalledStates)} && viewItem =~ /;stalled=1;/`] : []),
    ...(m.stoppedStates ? [`${st(m.stoppedStates)} && viewItem =~ /;stopped=1;/`] : []),
    ...(m.neverStartedStates ? [`${st(m.neverStartedStates)} && viewItem =~ /;neverstarted=1;/`] : []),
  ];
  const gate = alts.length === 0 ? 'viewItem =~ /;state=/' : alts.length === 1 ? alts[0] : `(${alts.join(' || ')})`;
  const flags = [
    ...(m.session ? ['session=1'] : []),
    ...(m.epic ? ['epic=1'] : []),
    ...(m.hideWhenManual ? ['manual=0'] : []),
    ...(m.hideWhenHeld ? ['held=0'] : []),
    ...(m.hideWhenClosed ? ['closed=0'] : []),
    ...(m.onlyWhenHeld ? ['held=1'] : []),
    ...(m.asking ? ['asking=1'] : []),
    ...(m.labelConflict ? ['conflict=1'] : []),
    ...(m.mergedUnverified ? ['unverified=1'] : []),
  ];
  return [views, gate, ...flags.map((f) => `viewItem =~ /;${f};/`)].join(' && ');
}
