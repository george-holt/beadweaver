/**
 * What happens when a dispatched session's process exits (bw-rdcs.2): its branch is pushed, then
 * verify runs. A failed push is reported, never allowed to skip verify. No `vscode` import.
 */

import { Issue } from '../backend/types';

export interface SessionExitDeps {
  show(id: string): Promise<Issue>;
  push(branch: string, cwd: string): Promise<void>;
  verify(id: string): Promise<void>;
}

export interface SessionExitResult {
  pushError?: string;
}

export async function finishSession(id: string, deps: SessionExitDeps): Promise<SessionExitResult> {
  const result: SessionExitResult = {};
  try {
    const meta = (await deps.show(id)).metadata ?? {};
    const branch = meta.git_branch;
    const cwd = meta.git_worktree_path;
    if (typeof branch === 'string' && branch !== '' && typeof cwd === 'string' && cwd !== '') {
      await deps.push(branch, cwd);
    }
  } catch (err) {
    result.pushError = `push of ${id} failed: ${err instanceof Error ? err.message : String(err)}`;
  }
  await deps.verify(id);
  return result;
}
