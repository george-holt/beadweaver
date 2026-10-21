import type { DispatchItem, DispatchState } from '../dispatch/model/dispatch';
import { HOLDABLE_STATES, SESSION_STATES } from '../dispatch/model/dispatch';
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
  /** Hide the editor-style Cut/Copy/Paste items: a bead row has no text to edit. */
  preventDefaultContextMenuItems: true;
}

/** `session`: the session id the bead records, if any (a blank one counts as none). */
export function beadContext(id: string, state: string | undefined, session?: string, terminal = false, manual = false, epic = false, held = false): BeadContext {
  return {
    webviewSection: 'bead',
    id,
    beadState: state ?? '',
    beadSession: Boolean(session?.trim()),
    beadTerminal: terminal,
    beadManual: manual,
    beadEpic: epic,
    beadHeld: held,
    preventDefaultContextMenuItems: true,
  };
}

/** The attribute as a props object, for the Preact page to spread onto a bead's element. */
export function contextProps(id: string, state: string | undefined, session?: string, terminal = false, manual = false, epic = false, held = false): { 'data-vscode-context': string } {
  return { 'data-vscode-context': JSON.stringify(beadContext(id, state, session, terminal, manual, epic, held)) };
}

/** What `bindSessionShown` needs of the store: the model's items, and when a fresh one has been derived. */
export interface SessionShownStore {
  model: { items: readonly Pick<DispatchItem, 'id' | 'sessionShown'>[] } | undefined;
  onDidChange(cb: () => void): void;
}

/**
 * Connect (webview menus, bw-mzcx): a webview context menu's `enablement` can only test the clicked row's own
 * context plus VS Code's global context keys, never a live list — so the ids whose session is already shown
 * (a terminal or a VS Code Claude window) are published as one such key, `beadweaver.sessionShown`, which
 * `beadweaver.connectBead`'s `enablement` (package.json) reads with `id in beadweaver.sessionShown`. Set now and
 * again on every model change (including to none, with no model); an array, since VS Code's context store holds
 * JSON-plain values, not Sets.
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
export function contextAttr(id: string, state: string | undefined, session?: string, epic = false, held = false, terminal = false, manual = false): string {
  return ` data-vscode-context="${esc(JSON.stringify(beadContext(id, state, session, terminal, manual, epic, held)))}"`;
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
}

export interface VerbSpec {
  command: string;
  kind: ActionKind;
  /** The states this verb is offered in (the epic's "Verb contract per state", bw-vczt). */
  states: readonly DispatchState[];
  /**
   * States in which it is offered only to a bead the reconciler flagged `endedNoHandoff` (bw-rzuv.3): the session is gone and wrote no
   * fresh handoff. The inspector and the Needs You rows know the flag; the webview context menu is keyed on state alone, so it lists
   * only `states` (a verb with no `states` is not in it).
   */
  endedStates?: readonly DispatchState[];
  /** States in which it is offered only to a bead with a registered session terminal (bw-zfkb.5): Attach on an In-session bead. */
  terminalStates?: readonly DispatchState[];
  /**
   * Hidden on a manual claim (bw-vsnu): a verb that is certain to refuse on a bead the dispatcher never
   * held (Hand back to system has no sling record to verify against) or that does nothing on one (Take
   * over has no dispatcher terminal to focus). Only ever matters in the `yours` state, since that is the
   * only state a manual claim is ever in.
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
 * Not here, because the two surfaces genuinely differ on purpose: `beadweaver.approveDraft` (this
 * menu approves at once; the inspector's draft button opens Drafts for the bulk-review flow),
 * `beadweaver.viewOutputBead` (bw-eekp: also offered on `retrying` in this menu, which the
 * inspector's primary-button list leaves out) and `beadweaver.openBead`/`copyBeadId` (always
 * offered, not state-gated, so they are not "a verb per state"). A state with no entry at all here
 * (queued, verifying, merging, submitted, cleanup pending, outside, gated, waiting, draft) offers no shared
 * lifecycle verb, matching the handoff's menu table; the inspector still gives most of those a
 * bespoke, non-shared informational button (open details, select a blocker, …), and `retrying`'s
 * own asymmetry (Connect in this menu, nothing in the inspector) predates this table.
 */
export const VERB_TABLE: readonly VerbSpec[] = [
  { command: 'beadweaver.launchBead', kind: 'sling', states: ['ready'] },
  { command: 'beadweaver.mergeBead', kind: 'merge', states: ['awaiting-merge'] },
  { command: 'beadweaver.mergeReviewBead', kind: 'mergeReview', states: ['awaiting-merge'] },
  { command: 'beadweaver.diffBead', kind: 'openDiff', states: ['awaiting-merge'] },
  { command: 'beadweaver.sendBackBead', kind: 'sendBack', states: ['awaiting-merge'] },
  { command: 'beadweaver.handBackToSystemBead', kind: 'handBackToSystem', states: ['yours'], hideWhenManual: true },
  { command: 'beadweaver.verifyNowBead', kind: 'verifyNow', states: [], endedStates: ['session-lost', 'retrying', 'in-session'] },
  { command: 'beadweaver.relaunchBead', kind: 'relaunch', states: ['session-lost'] },
  // View decision… (bw-btfj): the decision screen (bw-jmqz.5) for a Failed/Stuck bead, same screen Merge… opens
  // for a Ready-to-merge one -- its own recovery verbs (Retry, Send back, Take over, Set aside) were otherwise
  // unreachable (DecisionPanel was built, never wired to a command).
  { command: 'beadweaver.viewDecisionBead', kind: 'viewDecision', states: ['failed'] },
  { command: 'beadweaver.answerQuestion', kind: 'answer', states: ['needs-input', 'failed'] },
  { command: 'beadweaver.takeOverBead', kind: 'attach', states: ['needs-input', 'failed', 'awaiting-merge', 'yours'], terminalStates: ['in-session'], hideWhenManual: true },
  // Stop (bw-vbvr): unlike Attach, works on an In-session bead whether or not it has a terminal (SessionControl.stop handles both).
  { command: 'beadweaver.stopBead', kind: 'stop', states: ['in-session'] },
  { command: 'beadweaver.connectBead', kind: 'connect', states: ['session-lost', 'needs-input', 'failed', 'awaiting-merge', 'retrying'] },
  { command: 'beadweaver.setAsideBead', kind: 'setAside', states: ['session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours'], endedStates: ['retrying'] },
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
export const verbOffered = (verb: VerbSpec, state: DispatchState, ended = false, terminal = false, manual = false, held = false): boolean =>
  (verb.states.includes(state) || (ended && (verb.endedStates?.includes(state) ?? false)) || (terminal && (verb.terminalStates?.includes(state) ?? false))) &&
  !(verb.hideWhenManual && manual) &&
  !(verb.hideWhenHeld && held) &&
  !(verb.onlyWhenHeld && !held);

/** Where `viewOutputBead` (bw-eekp, bespoke like `approveDraft`: see `VERB_TABLE`) sits relative to the shared verbs: just before Connect, in both this menu and the inspector. */
const CONNECT_INDEX = MENU_VERBS.findIndex((v) => v.kind === 'connect');

const stateVerb = (v: VerbSpec): BeadMenuItem => ({
  command: v.command,
  group: '1_state',
  states: v.states,
  ...(v.terminalStates ? { terminalStates: v.terminalStates } : {}),
  ...(v.hideWhenManual ? { hideWhenManual: true as const } : {}),
  ...(v.hideWhenHeld ? { hideWhenHeld: true as const } : {}),
  ...(v.onlyWhenHeld ? { onlyWhenHeld: true as const } : {}),
});

/**
 * The menu, in the README's groups (rev-4 §3, bw-vczt.7, plus `5_edit` added bw-yzwf.9) and in display order:
 * package.json's `webview/context` entries follow it (tested). 1, state verbs: `VERB_TABLE`'s lifecycle verbs, in
 * its order so each state's primary (the inspector's first button) comes first, plus three bespoke items
 * deliberately not shared with the inspector (see `VERB_TABLE`): `approveDraft` (this menu approves at once; the
 * inspector's draft button opens Drafts), `viewOutputBead` (bw-eekp: also offered on `retrying` here, which the
 * inspector's primary-button list omits) and `slingEpic` (bw-acng: gated on bead type via `beadEpic`, not on
 * `states`, since an epic row never carries a dispatch state — it is grouped with the state verbs because, like
 * Launch, it is a lifecycle verb that starts work). 2, Peek and Open bead; 3, Spotlight epic and state; 4, Copy bead
 * ID, and Copy session ID when the bead records a session; 5, Edit Bead… (bw-yzwf.9: the field-action hub),
 * offered on every bead regardless of state. The Needs-you and Sessions tree menus in package.json, and its
 * `webview/context` `when` clauses, must list the same states (tested).
 */
export const BEAD_MENU: readonly BeadMenuItem[] = [
  ...MENU_VERBS.slice(0, CONNECT_INDEX).map(stateVerb),
  { command: 'beadweaver.viewOutputBead', group: '1_state', states: ['in-session', 'session-lost', 'retrying'] },
  ...MENU_VERBS.slice(CONNECT_INDEX).map(stateVerb),
  { command: 'beadweaver.approveDraft', group: '1_state', states: ['draft'] },
  { command: 'beadweaver.slingEpic', group: '1_state', epic: true },
  // Show session / Hide session (bw-eptd.2): every Lite session runs hidden; these are how a human sees one. Not in
  // VERB_TABLE: the menu offers both in every state a session can exist in, and each refuses with a reason when the
  // bead has no session to show or nothing showing to hide.
  { command: 'beadweaver.showSessionBead', group: '1_state', states: SESSION_STATES },
  { command: 'beadweaver.hideSessionBead', group: '1_state', states: SESSION_STATES },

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
  { command: 'beadweaver.confirmAlreadyMergedBead', group: '1_state', states: ['yours', 'failed'] },
  { command: 'beadweaver.viewSessionLog', group: '1_state', states: ['failed'] },
  { command: 'beadweaver.viewVerifyLog', group: '1_state', states: ['failed'] },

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
  { command: 'beadweaver.closeIssue', group: '6_manage' },
  { command: 'beadweaver.undeferIssue', group: '6_manage', states: ['deferred'] },
  { command: 'beadweaver.newChildBead', group: '6_manage', epic: true },
  { command: 'beadweaver.deleteIssue', group: '6_manage' },
];

/** The items offered a bead in `state` (undefined: untracked), with or without a recorded session, terminal,
 * manual claim, epic type, the hold overlay (bw-eptd.5), a live pending ask, a label conflict or a
 * merged-unverified flag. */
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
): BeadMenuItem[] {
  return BEAD_MENU.filter(
    (m) =>
      (m.states === undefined || (state !== undefined && ((m.states as readonly string[]).includes(state) || (terminal && ((m.terminalStates ?? []) as readonly string[]).includes(state))))) &&
      (m.session !== true || session) &&
      (m.epic !== true || epic) &&
      (m.asking !== true || asking) &&
      (m.labelConflict !== true || labelConflict) &&
      (m.mergedUnverified !== true || mergedUnverified) &&
      !(m.hideWhenManual && manual) &&
      !(m.hideWhenHeld && held) &&
      !(m.onlyWhenHeld && !held),
  );
}
