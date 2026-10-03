/**
 * Merge watcher (docs/design/conventions.md#lifecycle): when a held bead's branch has reached
 * `main`, close it citing the merge commit if it was `dispatch-needs-merge` (verify passed);
 * otherwise flag it "merged, acceptance criteria not confirmed" for the attention inbox.
 * Git and bd are injected; the real git adapter is separate.
 */

import { Issue, IssueBackend } from '../backend/types';
import { isDispatchLabel, LABEL_NEEDS_MERGE } from './conventions';

export interface MergeGit {
  /**
   * The commit on `main` that carries the branch's own work, or undefined when the branch is
   * missing or has not reached `main`. A branch with no commits of its own has not "merged".
   */
  mergeCommit(branch: string): Promise<string | undefined>;
}

export type MergeBackend = Pick<IssueBackend, 'close' | 'removeLabel'>;

export type MergeOutcome =
  | { kind: 'closed'; id: string; commit: string }
  | { kind: 'flagged'; id: string; commit: string; message: string }
  | { kind: 'error'; id: string; message: string };

/** The worktree hooks stamp `git_branch`; `bead/<id>` is their deterministic default. */
function branchOf(issue: Issue): string {
  const stamped = issue.metadata?.git_branch;
  return typeof stamped === 'string' && stamped !== '' ? stamped : `bead/${issue.id}`;
}

/** @param held beads in a held state; those without a `dispatch-*` label are ignored */
export async function watchMerges(held: readonly Issue[], backend: MergeBackend, git: MergeGit): Promise<MergeOutcome[]> {
  const outcomes: MergeOutcome[] = [];
  for (const issue of held) {
    const labels = issue.labels ?? [];
    if (!labels.some(isDispatchLabel)) {
      continue;
    }
    try {
      const commit = await git.mergeCommit(branchOf(issue));
      if (commit === undefined) {
        continue;
      }
      if (labels.includes(LABEL_NEEDS_MERGE)) {
        // Closing releases the footprint (held = in_progress + dispatch label); drop the label after.
        await backend.close(issue.id, `Merged to main in ${commit}; verified before handoff (dispatch-needs-merge).`);
        await backend.removeLabel(issue.id, LABEL_NEEDS_MERGE);
        outcomes.push({ kind: 'closed', id: issue.id, commit });
      } else {
        outcomes.push({
          kind: 'flagged',
          id: issue.id,
          commit,
          message: `${issue.id}: merged, acceptance criteria not confirmed (in ${commit}).`,
        });
      }
    } catch (e) {
      outcomes.push({ kind: 'error', id: issue.id, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return outcomes;
}
