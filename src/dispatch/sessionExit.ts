/**
 * What happens when a dispatched session's process exits (bw-rdcs.2): its exit is recorded on the bead (bw-rdcs.18),
 * its branch is pushed, then verify runs. A failed record or push is reported, never allowed to skip verify. No `vscode` import.
 */

import { Issue } from '../backend/types';
import { META_PUSHED_COMMIT } from './conventions';
import type { SessionExit } from './sessions';

export interface SessionExitDeps {
  show(id: string): Promise<Issue>;
  /** Leased on `lease` when given (bw-rkyk); resolves with the tip pushed, nothing when nothing was pushed (no origin). */
  push(branch: string, cwd: string, lease?: string): Promise<string | void>;
  /** Record the tip just pushed as `META_PUSHED_COMMIT`, the next push's lease (bw-rkyk). Optional: no recording. */
  recordPushed?(id: string, sha: string): Promise<void>;
  verify(id: string): Promise<void>;
  /** Write (or, given undefined, clear) the exit status and log path on the bead, so verify can say why there is no handoff. Optional: no recording. */
  recordExit?(id: string, exit: SessionExit | undefined): Promise<void>;
  /** Read the session's spend from its transcript and record it as `dispatch_usage` (bw-hjrn.1); best-effort. Optional: no recording. */
  recordUsage?(id: string): Promise<void>;
}

export interface SessionExitResult {
  pushError?: string;
  recordError?: string;
  usageError?: string;
}

export async function finishSession(id: string, deps: SessionExitDeps, exit?: SessionExit): Promise<SessionExitResult> {
  const result: SessionExitResult = {};
  try {
    await deps.recordExit?.(id, exit);
  } catch (err) {
    result.recordError = `exit of ${id} not recorded: ${err instanceof Error ? err.message : String(err)}`;
  }
  try {
    await deps.recordUsage?.(id);
  } catch (err) {
    result.usageError = `usage of ${id} not recorded: ${err instanceof Error ? err.message : String(err)}`;
  }
  try {
    const meta = (await deps.show(id)).metadata ?? {};
    const branch = meta.git_branch;
    const cwd = meta.git_worktree_path;
    if (typeof branch === 'string' && branch !== '' && typeof cwd === 'string' && cwd !== '') {
      const recorded = meta[META_PUSHED_COMMIT];
      const lease = typeof recorded === 'string' && recorded !== '' ? recorded : undefined;
      const pushed = await deps.push(branch, cwd, lease);
      if (typeof pushed === 'string' && pushed !== lease) {
        await deps.recordPushed?.(id, pushed);
      }
    }
  } catch (err) {
    result.pushError = `push of ${id} failed: ${err instanceof Error ? err.message : String(err)}`;
  }
  await deps.verify(id);
  return result;
}
