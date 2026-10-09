import type { DispatchState } from '../dispatch/model/dispatch';
import type { ActionKind } from './dispatchPanelModel';
import { esc } from './html';

/**
 * What a bead row or tile in a Beadweaver webview tells VS Code's native `webview/context` menu
 * (https://code.visualstudio.com/api/extension-guides/webview#context-menus). The page posts nothing: VS Code
 * evaluates the `when` clauses over these keys and runs the chosen command with this object as its argument,
 * so a command gets `id` and nothing it can trust beyond that — it re-reads the bead before acting.
 */
export interface BeadContext {
  webviewSection: 'bead';
  id: string;
  /** The dispatch state when the row was drawn; empty for a bead the dispatcher does not track (closed, or not read yet). */
  beadState: string;
  /** Hide the editor-style Cut/Copy/Paste items: a bead row has no text to edit. */
  preventDefaultContextMenuItems: true;
}

export function beadContext(id: string, state: string | undefined): BeadContext {
  return { webviewSection: 'bead', id, beadState: state ?? '', preventDefaultContextMenuItems: true };
}

/** The attribute as a props object, for the Preact page to spread onto a bead's element. */
export function contextProps(id: string, state: string | undefined): { 'data-vscode-context': string } {
  return { 'data-vscode-context': JSON.stringify(beadContext(id, state)) };
}

/** The attribute for server-rendered pages. */
export function contextAttr(id: string, state: string | undefined): string {
  return ` data-vscode-context="${esc(JSON.stringify(beadContext(id, state)))}"`;
}

export interface BeadMenuItem {
  command: string;
  /** Shown only in these states; absent: every bead. */
  states?: readonly DispatchState[];
}

export interface VerbSpec {
  command: string;
  kind: ActionKind;
  /** The states this verb is offered in (the epic's "Verb contract per state", bw-vczt). */
  states: readonly DispatchState[];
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
 * (queued, verifying, merging, cleanup pending, outside, gated, waiting, draft) offers no shared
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
  { command: 'beadweaver.handBackToSystemBead', kind: 'handBackToSystem', states: ['yours'] },
  { command: 'beadweaver.relaunchBead', kind: 'relaunch', states: ['session-lost'] },
  { command: 'beadweaver.answerQuestion', kind: 'answer', states: ['needs-input', 'failed'] },
  { command: 'beadweaver.takeOverBead', kind: 'attach', states: ['in-session', 'needs-input', 'failed', 'awaiting-merge', 'yours'] },
  { command: 'beadweaver.connectBead', kind: 'connect', states: ['in-session', 'session-lost', 'needs-input', 'failed', 'awaiting-merge', 'retrying'] },
  { command: 'beadweaver.setAsideBead', kind: 'setAside', states: ['session-lost', 'needs-input', 'failed', 'awaiting-merge', 'yours'] },
];

/** Where `viewOutputBead` (bw-eekp, bespoke like `approveDraft`: see `VERB_TABLE`) sits relative to the shared verbs: just before Connect, in both this menu and the inspector. */
const CONNECT_INDEX = VERB_TABLE.findIndex((v) => v.kind === 'connect');

/**
 * The menu. `VERB_TABLE`'s lifecycle verbs, plus the always-offered `openBead`/`copyBeadId` and two
 * bespoke, state-gated items deliberately not shared with the inspector (see `VERB_TABLE`):
 * `approveDraft` (this menu approves at once; the inspector's draft button opens Drafts) and
 * `viewOutputBead` (bw-eekp: also offered on `retrying` here, which the inspector's primary-button
 * list omits). The Needs-you and Sessions tree menus in package.json, and its `webview/context`
 * `when` clauses, must list the same states (tested).
 */
export const BEAD_MENU: readonly BeadMenuItem[] = [
  { command: 'beadweaver.openBead' },
  { command: 'beadweaver.copyBeadId' },
  ...VERB_TABLE.slice(0, CONNECT_INDEX).map((v): BeadMenuItem => ({ command: v.command, states: v.states })),
  { command: 'beadweaver.viewOutputBead', states: ['in-session', 'session-lost', 'retrying'] },
  ...VERB_TABLE.slice(CONNECT_INDEX).map((v): BeadMenuItem => ({ command: v.command, states: v.states })),
  { command: 'beadweaver.approveDraft', states: ['draft'] },
];

/** The items offered a bead in `state` (undefined: untracked). */
export function menuFor(state: string | undefined): BeadMenuItem[] {
  return BEAD_MENU.filter((m) => m.states === undefined || (state !== undefined && (m.states as readonly string[]).includes(state)));
}
