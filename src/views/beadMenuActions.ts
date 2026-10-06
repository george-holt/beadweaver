import { IssueBackend } from '../backend/types';
import { LABEL_DRAFT, LABEL_NEEDS_MERGE } from '../dispatch/conventions';
import { approveDraft } from './draftsApprove';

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

/** Open Diff from a menu: re-read the bead, and diff the branch it records now if it is still awaiting merge. */
export async function diffIfAwaitingMerge(
  backend: IssueBackend,
  id: string,
  readDiff: (branch: string) => Promise<string | undefined>,
): Promise<{ ok: true; branch: string; diff: string } | { ok: false; message: string }> {
  const issue = await backend.show(id);
  if (!(issue.labels ?? []).includes(LABEL_NEEDS_MERGE)) {
    return { ok: false, message: `${id} is not awaiting merge` };
  }
  const branch = issue.metadata?.git_branch;
  if (typeof branch !== 'string' || branch.trim() === '') {
    return { ok: false, message: `${id} records no branch to diff` };
  }
  const diff = await readDiff(branch);
  return diff === undefined ? { ok: false, message: `Could not read the diff of ${branch} against main` } : { ok: true, branch, diff };
}
