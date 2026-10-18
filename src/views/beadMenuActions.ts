import { execFile } from 'child_process';
import { IssueBackend } from '../backend/types';
import { LABEL_DRAFT, LABEL_NEEDS_MERGE } from '../dispatch/conventions';
import type { Group } from '../dispatch/model/dispatch';
import { approveDraft } from './draftsApprove';
import type { SpotlightRequest } from './dispatchPanelModel';

/** `git diff main...<branch>` as text. A branch name that could be read as an option is refused. */
export function gitBranchDiff(cwd: string): (branch: string) => Promise<string | undefined> {
  return (branch) =>
    new Promise((resolve) => {
      if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch)) {
        return resolve(undefined);
      }
      execFile('git', ['diff', `main...${branch}`, '--'], { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout) => resolve(err ? undefined : stdout));
    });
}

/**
 * Why a command run from a webview menu must not go ahead: the state the page drew the menu in is no longer
 * the bead's state. Undefined when the argument carries no state (palette, tree) or it still matches.
 */
export function staleReason(id: string, drawn: string | undefined, current: string | undefined): string | undefined {
  if (!drawn || drawn === current) {
    return undefined;
  }
  return `${id} is now ${current ?? 'not tracked'}, not ${drawn} as the menu was drawn; nothing was done`;
}

export type MenuResult = { ok: true } | { ok: false; message: string };

/** Approve from a menu: re-read the bead, and only a bead that is still a draft is approved. */
export async function approveIfDraft(backend: IssueBackend, id: string): Promise<MenuResult> {
  const issue = await backend.show(id);
  if (!(issue.labels ?? []).includes(LABEL_DRAFT)) {
    return { ok: false, message: `${id} is not a draft` };
  }
  await approveDraft(backend, id);
  return { ok: true };
}

/** Open Diff from a menu: re-read the bead, and diff the branch it records now if it is still ready to merge. */
export async function diffIfAwaitingMerge(
  backend: IssueBackend,
  id: string,
  readDiff: (branch: string) => Promise<string | undefined>,
): Promise<{ ok: true; branch: string; diff: string } | { ok: false; message: string }> {
  const issue = await backend.show(id);
  if (!(issue.labels ?? []).includes(LABEL_NEEDS_MERGE)) {
    return { ok: false, message: `${id} is not ready to merge` };
  }
  const branch = issue.metadata?.git_branch;
  if (typeof branch !== 'string' || branch.trim() === '') {
    return { ok: false, message: `${id} records no branch to diff` };
  }
  const diff = await readDiff(branch);
  return diff === undefined ? { ok: false, message: `Could not read the diff of ${branch} against main` } : { ok: true, branch, diff };
}

/** What Spotlight epic / Spotlight state and Copy session ID need of the current model. */
export interface MenuModel {
  epics: ReadonlyArray<{ id: string }>;
  items: ReadonlyArray<{ id: string; epicId?: string; group: Group; session?: string }>;
}

const READING = 'Beadweaver is still reading the beads; try again in a moment.';

/** The spotlight a bead's context menu asks for, from the model now: its epic (an epic's own lane head: itself), or its legend group. */
export function spotlightFor(
  model: MenuModel | undefined,
  id: string,
  kind: 'epic' | 'state',
): { ok: true; request: SpotlightRequest } | { ok: false; message: string } {
  if (!model) {
    return { ok: false, message: READING };
  }
  if (kind === 'epic' && model.epics.some((e) => e.id === id)) {
    return { ok: true, request: { epic: id } };
  }
  const item = model.items.find((i) => i.id === id);
  if (!item) {
    return { ok: false, message: `${id} is not on the dispatch board` };
  }
  if (kind === 'state') {
    return { ok: true, request: { group: item.group } };
  }
  return item.epicId !== undefined ? { ok: true, request: { epic: item.epicId } } : { ok: false, message: `${id} has no epic to spotlight` };
}

/**
 * The epic focus Show Bead… needs so the bead's card is drawn on the graph (bw-twjg): unchanged when every epic is
 * drawn or the focus is already its lane; else its epic (an epic: itself), or every epic for a bead in the No epic
 * lane. A bead not on the board, or no model yet, leaves the focus alone.
 */
export function graphFocusFor(model: MenuModel | undefined, focus: string | undefined, id: string): string | undefined {
  if (!model || focus === undefined) {
    return focus;
  }
  if (model.epics.some((e) => e.id === id)) {
    return id;
  }
  const item = model.items.find((i) => i.id === id);
  if (!item) {
    return focus;
  }
  return model.epics.some((e) => e.id === item.epicId) ? item.epicId : undefined;
}

/** The session id to copy: the one the bead records in the model now. */
export function sessionFor(model: MenuModel | undefined, id: string): { ok: true; session: string } | { ok: false; message: string } {
  if (!model) {
    return { ok: false, message: READING };
  }
  const session = model.items.find((i) => i.id === id)?.session;
  return session !== undefined ? { ok: true, session } : { ok: false, message: `${id} records no session` };
}
