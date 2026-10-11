/**
 * The writer behind the plain Issues view's create/update/close commands (bw-1vx.6). No `vscode`
 * import: confirmation is a port, same shape as `dispatch/actions.ts`'s `ActionsUi`. `issueCommands.ts`
 * is the thin vscode wiring (prompts, quick picks) that calls into this.
 */

import { CreateIssueInput, Issue, IssueBackend } from '../backend/types';
import { messageFor } from './issuesTree';
import { claudeSessionOf } from './issuesListModel';

export type IssueActionsBackend = Pick<IssueBackend, 'create' | 'setStatus' | 'setPriority' | 'close' | 'undefer'>;

export interface IssueActionsUi {
  /** Resolves true only on an explicit yes. */
  confirm(message: string): Promise<boolean>;
}

export interface IssueActionsDeps {
  backend: IssueActionsBackend;
  ui: IssueActionsUi;
  /** Called after a successful write only; a failed or cancelled write leaves the views as they were (bw-1vx.6 AC6). */
  refresh(): void;
}

export type CreateResult = { ok: true; issue: Issue } | { ok: false; message: string };
export type WriteResult = { ok: true } | { ok: false; reason: 'cancelled' } | { ok: false; reason: 'error'; message: string };

export interface CreateIssuePrompts {
  /** undefined: cancelled. */
  title(): Promise<string | undefined>;
  issueType(): Promise<string | undefined>;
  priority(): Promise<number | undefined>;
  description(): Promise<string | undefined>;
}

/**
 * The Create Issue prompt sequence (bw-1vx.6 AC1/AC3): any cancelled step, or a blank title, ends
 * the flow with `undefined` and nothing is created. Dependency-free so it is unit-testable without `vscode`.
 */
export async function collectCreateIssueInput(prompts: CreateIssuePrompts): Promise<CreateIssueInput | undefined> {
  const rawTitle = await prompts.title();
  if (rawTitle === undefined) {
    return undefined;
  }
  const title = rawTitle.trim();
  if (title === '') {
    return undefined;
  }
  const issueType = await prompts.issueType();
  if (issueType === undefined) {
    return undefined;
  }
  const priority = await prompts.priority();
  if (priority === undefined) {
    return undefined;
  }
  const rawDescription = await prompts.description();
  if (rawDescription === undefined) {
    return undefined;
  }
  const description = rawDescription.trim();
  return { title, issueType, priority, description: description === '' ? undefined : description };
}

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

  close(issue: Issue, reason: string): Promise<WriteResult> {
    return this.write(issue, `Close ${issue.id}`, () => this.deps.backend.close(issue.id, reason));
  }

  /** Undefer: only a `deferred` bead qualifies — it is the icebox exit the Set aside… prompt promises. */
  undefer(issue: Issue): Promise<WriteResult> {
    if (issue.status !== 'deferred') {
      return Promise.resolve({ ok: false, reason: 'error', message: `${issue.id} is not deferred (status: ${issue.status})` });
    }
    return this.write(issue, `Undefer ${issue.id}`, () => this.deps.backend.undefer(issue.id));
  }

  /**
   * The scope guard (bw-1vx.6 AC10, docs/decisions/process.md): a bead a live Claude session still
   * owns is warned about, not refused — a human may need to override a stuck or misbehaving session.
   */
  private async write(issue: Issue, verb: string, act: () => Promise<void>): Promise<WriteResult> {
    const session = claudeSessionOf(issue);
    if (session && !(await this.deps.ui.confirm(`${issue.id} is claimed by a live Claude session (${session}). ${verb} anyway?`))) {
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
