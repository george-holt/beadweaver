/**
 * The writer behind the plain Issues view's create/update/close commands (bw-1vx.6). No `vscode`
 * import: confirmation is a port, same shape as `dispatch/actions.ts`'s `ActionsUi`. `issueCommands.ts`
 * is the thin vscode wiring (prompts, quick picks) that calls into this.
 */

import { CreateIssueInput, Issue, IssueBackend, TextField } from '../backend/types';
import { isSystemLabel, JUDGMENT_META_KEYS, JudgmentKey, judgmentNumber, META_JUDGED_AT, META_JUDGED_CHILDREN, userLabels } from '../dispatch/conventions';
import { messageFor } from './backendMessages';
import { claudeSessionOf } from './issuesListModel';

export type IssueActionsBackend = Pick<
  IssueBackend,
  | 'create'
  | 'setStatus'
  | 'setPriority'
  | 'setIssueType'
  | 'setAssignee'
  | 'close'
  | 'undefer'
  | 'reopen'
  | 'addComment'
  | 'addLabel'
  | 'removeLabel'
  | 'setParent'
  | 'addDependency'
  | 'removeDependency'
  | 'dependents'
  | 'delete'
  | 'updateText'
  | 'setMetadata'
  | 'unsetMetadata'
>;

/** A free-text label bd will accept; whitespace and commas would corrupt bd's comma-joined label list. */
export function isValidNewLabel(label: string): boolean {
  return !/[\s,]/.test(label);
}

export interface IssueActionsUi {
  /** Resolves true only on an explicit click of `actionLabel` (default 'Continue'). */
  confirm(message: string, actionLabel?: string): Promise<boolean>;
}

export interface IssueActionsDeps {
  backend: IssueActionsBackend;
  ui: IssueActionsUi;
  /** Called after a successful write only; a failed or cancelled write leaves the views as they were (bw-1vx.6 AC6). */
  refresh(): void;
}

export type CreateResult = { ok: true; issue: Issue } | { ok: false; message: string };
export type WriteResult = { ok: true } | { ok: false; reason: 'cancelled' } | { ok: false; reason: 'error'; message: string };

export class IssueActions {
  constructor(private readonly deps: IssueActionsDeps) {}

  async create(input: CreateIssueInput): Promise<CreateResult> {
    try {
      const issue = await this.deps.backend.create(input);
      this.deps.refresh();
      return { ok: true, issue };
    } catch (err) {
      return { ok: false, message: messageFor(err) };
    }
  }

  setStatus(issue: Issue, status: string): Promise<WriteResult> {
    return this.write(issue, `Change ${issue.id}'s status`, () => this.deps.backend.setStatus(issue.id, status));
  }

  setPriority(issue: Issue, priority: number): Promise<WriteResult> {
    return this.write(issue, `Change ${issue.id}'s priority`, () => this.deps.backend.setPriority(issue.id, priority));
  }

  /**
   * Renames a bead (bw-yzwf.2): `updateText`'s `title` field under the hood. A blank or
   * whitespace-only title is refused here, before bd ever sees it -- bd would refuse it too
   * (`updateText`'s own check), but this keeps the refusal message consistent with Create Issue's
   * and avoids a round trip for a write that could never succeed.
   */
  rename(issue: Issue, title: string): Promise<WriteResult> {
    if (title.trim() === '') {
      return Promise.resolve({ ok: false, reason: 'error', message: 'Title is required' });
    }
    return this.write(issue, `Rename ${issue.id}`, () => this.deps.backend.updateText(issue.id, 'title', title));
  }

  setType(issue: Issue, issueType: string): Promise<WriteResult> {
    return this.write(issue, `Change ${issue.id}'s type`, () => this.deps.backend.setIssueType(issue.id, issueType));
  }

  setAssignee(issue: Issue, assignee: string | undefined): Promise<WriteResult> {
    return this.write(issue, `Change ${issue.id}'s assignee`, () => this.deps.backend.setAssignee(issue.id, assignee));
  }

  /** `onConfirmed` runs once every prompt is answered and the write is about to start (bw-gyke.10); false drops the write as cancelled. */
  close(issue: Issue, reason: string, onConfirmed?: () => boolean): Promise<WriteResult> {
    return this.write(issue, `Close ${issue.id}`, () => this.deps.backend.close(issue.id, reason), onConfirmed);
  }

  /**
   * Applies the removeLabel/addLabel difference between `issue`'s current labels and
   * `targetLabels` (bw-yzwf.4). No change: writes nothing and does not refresh. A new label with
   * whitespace or a comma is refused before any backend call, and so is a system label
   * (`isSystemLabel`, bw-mxvu): the editor changes user labels only, so system labels already on the
   * bead are left as they are. Writes run remove-then-add, in order; a failure stops the remaining writes,
   * and the result names which labels were applied and which were not — the views still refresh
   * since some labels may already have changed.
   */
  async setLabels(issue: Issue, targetLabels: string[]): Promise<WriteResult> {
    // Only user labels are the editor's to change (bw-mxvu): a system label the bead carries is neither
    // removed by a target that omits it nor re-added by one that names it.
    const current = userLabels(issue.labels);
    const toRemove = current.filter((l) => !targetLabels.includes(l));
    const toAdd = targetLabels.filter((l) => !(issue.labels ?? []).includes(l));
    if (toRemove.length === 0 && toAdd.length === 0) {
      return { ok: true };
    }
    const systemLabel = toAdd.find(isSystemLabel);
    if (systemLabel !== undefined) {
      return { ok: false, reason: 'error', message: `"${systemLabel}" is a system label managed by Beadweaver; it cannot be added by hand.` };
    }
    const badLabel = toAdd.find((l) => !isValidNewLabel(l));
    if (badLabel !== undefined) {
      return { ok: false, reason: 'error', message: `"${badLabel}" cannot contain whitespace or a comma.` };
    }
    const applied: string[] = [];
    const notApplied: string[] = [];
    let failure: string | undefined;
    const ops: Array<{ change: string; run: () => Promise<void> }> = [
      ...toRemove.map((l) => ({ change: `-${l}`, run: () => this.deps.backend.removeLabel(issue.id, l) })),
      ...toAdd.map((l) => ({ change: `+${l}`, run: () => this.deps.backend.addLabel(issue.id, l) })),
    ];
    for (const op of ops) {
      if (failure !== undefined) {
        notApplied.push(op.change);
        continue;
      }
      try {
        await op.run();
        applied.push(op.change);
      } catch (err) {
        notApplied.push(op.change);
        failure = messageFor(err);
      }
    }
    if (failure !== undefined) {
      this.deps.refresh();
      return {
        ok: false,
        reason: 'error',
        message: `${issue.id}: applied ${applied.length > 0 ? applied.join(', ') : 'none'}; not applied ${notApplied.join(', ')} (${failure})`,
      };
    }
    this.deps.refresh();
    return { ok: true };
  }

  /**
   * Saves one free-text field (bw-yzwf.3: the editor-tab document surface over `description`,
   * `acceptanceCriteria`, `design` and `notes`). The live-session confirm is the same guard every
   * other write goes through (`write`); a stale-value conflict (the stored value changed since the
   * caller read it) is the caller's to detect — this only runs the write itself.
   */
  updateText(issue: Issue, field: TextField, value: string, label: string = field): Promise<WriteResult> {
    return this.write(issue, `Save ${issue.id}'s ${label}`, () => this.deps.backend.updateText(issue.id, field, value));
  }

  /**
   * Sets (or, with undefined, clears) one of the bead's own judgments (bw-1wr.16), through the same
   * live-session guard as every other write. A value outside 1-5 is refused before bd sees it.
   */
  setJudgment(issue: Issue, key: JudgmentKey, value: number | undefined): Promise<WriteResult> {
    if (value !== undefined && judgmentNumber(value) === undefined) {
      return Promise.resolve({ ok: false, reason: 'error', message: `${key} must be a whole number from 1 to 5` });
    }
    const metaKey = JUDGMENT_META_KEYS[key];
    return this.write(issue, `Change ${issue.id}'s ${key}`, () =>
      value === undefined ? this.deps.backend.unsetMetadata(issue.id, metaKey) : this.deps.backend.setMetadata(issue.id, metaKey, String(value)),
    );
  }

  /**
   * Stamps a re-judgment (conventions "Judgment keys"): `judged_at` now, and `judged_children`, the
   * bead's direct child ids sorted and comma-joined (left unset for a leaf, which never goes stale).
   */
  async stampJudged(issue: Issue, childIds: readonly string[], now: Date = new Date()): Promise<WriteResult> {
    const sorted = [...childIds].sort().join(',');
    return this.write(issue, `Stamp ${issue.id}'s judgment`, async () => {
      await this.deps.backend.setMetadata(issue.id, META_JUDGED_AT, now.toISOString());
      if (sorted === '') {
        await this.deps.backend.unsetMetadata(issue.id, META_JUDGED_CHILDREN);
      } else {
        await this.deps.backend.setMetadata(issue.id, META_JUDGED_CHILDREN, sorted);
      }
    });
  }

  /** Undefer: only a `deferred` bead qualifies — it is the icebox exit the Set aside… prompt promises. */
  undefer(issue: Issue): Promise<WriteResult> {
    if (issue.status !== 'deferred') {
      return Promise.resolve({ ok: false, reason: 'error', message: `${issue.id} is not deferred (status: ${issue.status})` });
    }
    return this.write(issue, `Undefer ${issue.id}`, () => this.deps.backend.undefer(issue.id));
  }

  /** Reopen: only a `closed` bead qualifies (bw-yzwf.9) -- `bd reopen`, distinct from `setStatus`. */
  reopen(issue: Issue): Promise<WriteResult> {
    if (issue.status !== 'closed') {
      return Promise.resolve({ ok: false, reason: 'error', message: `${issue.id} is not closed (status: ${issue.status})` });
    }
    return this.write(issue, `Reopen ${issue.id}`, () => this.deps.backend.reopen(issue.id));
  }

  /** Add Comment… (bw-yzwf.9): a blank comment is refused before bd ever sees it. */
  addComment(issue: Issue, text: string): Promise<WriteResult> {
    if (text.trim() === '') {
      return Promise.resolve({ ok: false, reason: 'error', message: 'Comment is required' });
    }
    return this.write(issue, `Add a comment to ${issue.id}`, () => this.deps.backend.addComment(issue.id, text));
  }

  /** A bead cannot be its own parent; refused here, before bd ever sees it (bw-yzwf.6). */
  setParent(issue: Issue, parent: string | undefined): Promise<WriteResult> {
    if (parent === issue.id) {
      return Promise.resolve({ ok: false, reason: 'error', message: `${issue.id} cannot be its own parent` });
    }
    return this.write(issue, `Change ${issue.id}'s parent`, () => this.deps.backend.setParent(issue.id, parent));
  }

  /** A bead cannot depend on itself; refused here, before bd ever sees it (bw-yzwf.6). */
  addDependency(issue: Issue, dependsOnId: string, type: string): Promise<WriteResult> {
    if (dependsOnId === issue.id) {
      return Promise.resolve({ ok: false, reason: 'error', message: `${issue.id} cannot depend on itself` });
    }
    return this.write(issue, `Add a dependency to ${issue.id}`, () => this.deps.backend.addDependency(issue.id, dependsOnId, type));
  }

  removeDependency(issue: Issue, dependsOnId: string): Promise<WriteResult> {
    return this.write(issue, `Remove a dependency from ${issue.id}`, () => this.deps.backend.removeDependency(issue.id, dependsOnId));
  }

  /**
   * Delete, unlike the other writes, is never offered an "anyway?" override: a live session or a
   * recorded worktree refuses outright, with no confirm dialog at all (bw-yzwf.7). Otherwise always
   * confirms (delete has no "no live session, just write" path), naming the dependents and children
   * `bd delete` would unlink so the irreversible consequence is visible before the explicit Delete.
   */
  async delete(issue: Issue): Promise<WriteResult> {
    const session = claudeSessionOf(issue);
    if (session) {
      return { ok: false, reason: 'error', message: `${issue.id} is claimed by a live Claude session (${session}). Set it aside or close it first.` };
    }
    const worktree = issue.metadata?.git_worktree_path;
    if (typeof worktree === 'string' && worktree !== '') {
      return { ok: false, reason: 'error', message: `${issue.id} has a recorded worktree (${worktree}). Set it aside or close it first.` };
    }
    let dependents;
    try {
      dependents = await this.deps.backend.dependents(issue.id);
    } catch (err) {
      return { ok: false, reason: 'error', message: messageFor(err) };
    }
    const children = dependents.filter((d) => d.type === 'parent-child').map((d) => d.id);
    const others = dependents.filter((d) => d.type !== 'parent-child').map((d) => d.id);
    const message = [
      `Delete ${issue.id} (${issue.title})?`,
      children.length ? `Children: ${children.join(', ')}.` : '',
      others.length ? `Dependents: ${others.join(', ')}.` : '',
      `Links are removed and text references in connected beads become [deleted:${issue.id}]. This cannot be undone.`,
    ]
      .filter(Boolean)
      .join(' ');
    if (!(await this.deps.ui.confirm(message, 'Delete'))) {
      return { ok: false, reason: 'cancelled' };
    }
    try {
      await this.deps.backend.delete(issue.id);
    } catch (err) {
      return { ok: false, reason: 'error', message: messageFor(err) };
    }
    this.deps.refresh();
    return { ok: true };
  }

  /**
   * The scope guard (bw-1vx.6 AC10, docs/decisions/process.md): a bead a live Claude session still
   * owns is warned about, not refused — a human may need to override a stuck or misbehaving session.
   */
  private async write(issue: Issue, verb: string, act: () => Promise<void>, onConfirmed?: () => boolean): Promise<WriteResult> {
    const session = claudeSessionOf(issue);
    if (session && !(await this.deps.ui.confirm(`${issue.id} is claimed by a live Claude session (${session}). ${verb} anyway?`))) {
      return { ok: false, reason: 'cancelled' };
    }
    if (onConfirmed && !onConfirmed()) {
      return { ok: false, reason: 'cancelled' };
    }
    try {
      await act();
    } catch (err) {
      return { ok: false, reason: 'error', message: messageFor(err) };
    }
    this.deps.refresh();
    return { ok: true };
  }
}
