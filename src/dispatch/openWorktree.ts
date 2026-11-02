/**
 * Open bead worktree (bw-axzc.3): looking at a bead's work never needs a checkout of its branch. Opens the bead's recorded
 * worktree in a new window. No `vscode` import: the host's `executeCommand` and `exists` are passed in.
 */

import type { Issue } from '../backend/types';

export type OpenWorktreeResult = { opened: true; path: string } | { opened: false; message: string };

export interface OpenWorktreeDeps {
  show(id: string): Promise<Pick<Issue, 'metadata'>>;
  exists(dir: string): boolean;
  /** `vscode.commands.executeCommand`; called with `vscode.openFolder`, the worktree and `{ forceNewWindow: true }`. */
  execute(command: string, ...args: unknown[]): Thenable<unknown> | Promise<unknown>;
  /** `vscode.Uri.file`. */
  toUri(path: string): unknown;
}

export async function openBeadWorktree(deps: OpenWorktreeDeps, id: string): Promise<OpenWorktreeResult> {
  const issue = await deps.show(id);
  const recorded = issue.metadata?.git_worktree_path;
  if (typeof recorded !== 'string' || recorded === '') {
    return { opened: false, message: `${id} records no worktree to open` };
  }
  if (!deps.exists(recorded)) {
    return { opened: false, message: `${id}'s worktree ${recorded} no longer exists` };
  }
  await deps.execute('vscode.openFolder', deps.toUri(recorded), { forceNewWindow: true });
  return { opened: true, path: recorded };
}
