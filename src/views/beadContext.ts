import type { DispatchState } from '../dispatch/model/dispatch';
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

/**
 * The menu, in order. States follow the bead panel's named-fix actions (`actionsOf` in dispatchPanelModel.ts) and the
 * Needs-you and Sessions tree menus in package.json, so a bead is offered here what it is offered there.
 * package.json's `webview/context` `when` clauses must list the same states (tested).
 */
export const BEAD_MENU: readonly BeadMenuItem[] = [
  { command: 'beadweaver.openBead' },
  { command: 'beadweaver.copyBeadId' },
  { command: 'beadweaver.launchBead', states: ['ready'] },
  { command: 'beadweaver.mergeBead', states: ['awaiting-merge'] },
  { command: 'beadweaver.mergeReviewBead', states: ['awaiting-merge'] },
  { command: 'beadweaver.takeOverBead', states: ['in-session', 'needs-input', 'failed', 'awaiting-merge', 'yours'] },
  { command: 'beadweaver.relaunchBead', states: ['session-lost'] },
  { command: 'beadweaver.answerQuestion', states: ['needs-input', 'failed'] },
  { command: 'beadweaver.diffBead', states: ['awaiting-merge'] },
  { command: 'beadweaver.sendBackBead', states: ['awaiting-merge'] },
  { command: 'beadweaver.viewOutputBead', states: ['in-session', 'session-lost', 'retrying'] },
  { command: 'beadweaver.connectBead', states: ['in-session', 'session-lost', 'needs-input', 'failed', 'awaiting-merge', 'retrying'] },
  { command: 'beadweaver.handBackToSystemBead', states: ['yours'] },
  { command: 'beadweaver.setAsideBead', states: ['session-lost', 'needs-input', 'failed', 'awaiting-merge', 'yours'] },
  { command: 'beadweaver.approveDraft', states: ['draft'] },
];

/** The items offered a bead in `state` (undefined: untracked). */
export function menuFor(state: string | undefined): BeadMenuItem[] {
  return BEAD_MENU.filter((m) => m.states === undefined || (state !== undefined && (m.states as readonly string[]).includes(state)));
}
