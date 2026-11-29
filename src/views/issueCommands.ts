/**
 * Create / update / close commands for the plain Issues view (bw-1vx.6). Each writes through
 * `IssueActions`; this file only prompts, picks and reports. Palette variants with no bead
 * argument quick-pick the issue, same convention as `dispatchCommands.ts`. Every other field
 * command this file used to hold (rename, set type/priority/status/assignee, edit labels, set
 * parent, add/remove dependency, edit the four free-text fields) was removed in bw-yzwf.11: they
 * are now one field each in the bead panel's form (`beadForm.ts`/`beadPanel.ts`), reached by
 * `openBead`, not a command of their own.
 */

import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../backend/types';
import { IssueActions } from './issueActions';
import type { PendingActions } from '../dispatch/pendingActions';
import { messageFor } from './backendMessages';
import { timedCommand } from '../metrics/catalogueLatency';
import { registerLoggedCommand } from './verbLog';

/** A command's issue argument: a tree node (`{issue: {id}}`), a bare id, or nothing (palette), in which case a QuickPick asks. */
export type IssueArg = string | { id: string } | { issue: { id: string } } | undefined;

export function issueIdOf(arg: IssueArg): string | undefined {
  if (typeof arg === 'string') {
    return arg;
  }
  const a = arg as { id?: unknown; issue?: { id?: unknown } } | undefined;
  const id = a?.id ?? a?.issue?.id;
  return typeof id === 'string' ? id : undefined;
}

export interface IssueCommandDeps {
  getBackend(): IssueBackend | undefined;
  actions: IssueActions;
  /** Opens (or focuses) the bead panel, now the single form every field is edited through (bw-yzwf.11). */
  openBead(id: string): void;
  /** Opens the bead panel in create mode; `parentLocked` is New Child Bead…'s pre-filled, un-editable parent (bw-yzwf.8/.11). */
  openCreateForm(options: { parent?: string; parentLocked?: boolean }): void;
  /** The shared pending-actions registry: Close marks its bead pending once confirmed (bw-gyke.10). Optional so a fixture need not supply one. */
  pending?: PendingActions;
}

export function registerIssueCommands(deps: IssueCommandDeps): vscode.Disposable[] {
  const { actions, openBead, openCreateForm } = deps;

  const requireBackend = (): IssueBackend | undefined => {
    const backend = deps.getBackend();
    if (!backend) {
      void vscode.window.showWarningMessage('No folder is open.');
    }
    return backend;
  };

  /** From the palette: a QuickPick over every issue (optionally filtered), labelled id + title. */
  const pickIssue = async (backend: IssueBackend, placeHolder: string, filter?: (i: Issue) => boolean): Promise<Issue | undefined> => {
    let issues: Issue[];
    try {
      issues = await backend.list();
    } catch (err) {
      void vscode.window.showErrorMessage(messageFor(err));
      return undefined;
    }
    const candidates = filter ? issues.filter(filter) : issues;
    if (candidates.length === 0) {
      void vscode.window.showInformationMessage('No matching beads.');
      return undefined;
    }
    const chosen = await vscode.window.showQuickPick(
      candidates.map((i) => ({ label: `${i.id} ${i.title}`, description: `${i.status} · P${i.priority}`, issue: i })),
      { placeHolder, matchOnDescription: true },
    );
    return chosen?.issue;
  };

  /** A direct argument re-reads the issue fresh (it may have moved on since its row was drawn); no argument quick-picks. */
  const resolveIssue = async (arg: IssueArg, backend: IssueBackend, placeHolder: string, filter?: (i: Issue) => boolean): Promise<Issue | undefined> => {
    const given = issueIdOf(arg);
    if (!given) {
      return pickIssue(backend, placeHolder, filter);
    }
    try {
      return await backend.show(given);
    } catch (err) {
      void vscode.window.showErrorMessage(messageFor(err));
      return undefined;
    }
  };

  const reportWriteResult = (id: string, r: Awaited<ReturnType<IssueActions['setStatus']>>) => {
    if (r.ok || r.reason === 'cancelled') {
      return;
    }
    void vscode.window.showErrorMessage(`${id}: ${r.message}`);
  };

  const reg = (id: string, fn: (...args: any[]) => unknown) => registerLoggedCommand(`beadweaver.${id}`, timedCommand(`beadweaver.${id}`, fn));

  return [
    // Create Issue and New Child Bead… (bw-yzwf.8/.11): open the bead panel's create form; it collects
    // every field itself, so there is no prompt chain here beyond resolving New Child Bead…'s epic argument.
    reg('createIssue', () => openCreateForm({})),
    reg('newChildBead', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const epic = await resolveIssue(arg, backend, 'Add a child bead to which epic?', (i) => i.issueType === 'epic');
      if (!epic) {
        return;
      }
      openCreateForm({ parent: epic.id, parentLocked: true });
    }),
    reg('closeIssue', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Close which bead?', (i) => i.status !== 'closed');
      if (!issue) {
        return;
      }
      if (issue.status === 'closed') {
        void vscode.window.showInformationMessage(`${issue.id} is already closed.`);
        return;
      }
      const reason = await vscode.window.showInputBox({ title: `Close ${issue.id}`, prompt: 'Optional close reason; Enter with nothing to skip.', ignoreFocusOut: true });
      if (reason === undefined) {
        return;
      }
      // The pending mark starts once the reason is given (and any live-session confirm answered), never while a prompt is open (bw-gyke.10).
      const pending = deps.pending;
      let marked = false;
      const result = await actions.close(issue, reason, pending && (() => (marked = pending.start(issue.id, 'close'))));
      if (marked && !result.ok) {
        pending?.fail(issue.id, result.reason === 'error' ? result.message : 'not closed');
      }
      reportWriteResult(issue.id, result);
    }),
    reg('undeferIssue', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Undefer which bead?', (i) => i.status === 'deferred');
      if (!issue) {
        return;
      }
      reportWriteResult(issue.id, await actions.undefer(issue));
    }),
    // Delete Bead… (bw-yzwf.11): opens the bead panel, whose form shows the dependents/children
    // warning and the explicit Delete confirm in place of a modal or QuickPick.
    reg('deleteIssue', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Delete which bead?');
      if (!issue) {
        return;
      }
      openBead(issue.id);
    }),
    reg('reopenIssue', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Reopen which bead?', (i) => i.status === 'closed');
      if (!issue) {
        return;
      }
      reportWriteResult(issue.id, await actions.reopen(issue));
    }),
    reg('addIssueComment', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Add a comment to which bead?');
      if (!issue) {
        return;
      }
      const text = await vscode.window.showInputBox({
        title: `Beadweaver: Add Comment to ${issue.id}`,
        prompt: 'Comment',
        ignoreFocusOut: true,
        validateInput: (v) => (v.trim() === '' ? 'Comment is required.' : undefined),
      });
      if (text === undefined) {
        return;
      }
      reportWriteResult(issue.id, await actions.addComment(issue, text));
    }),
    // Edit Bead… (bw-yzwf.9, now the single-form bead panel: bw-yzwf.11): reached from every surface a bead appears on.
    reg('editBead', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Edit which bead?');
      if (!issue) {
        return;
      }
      openBead(issue.id);
    }),
  ];
}

/** The one UI port `IssueActions` needs: confirmation before writing a bead a live session still owns. */
export const vscodeIssueActionsUi = {
  async confirm(message: string, actionLabel = 'Continue'): Promise<boolean> {
    return (await vscode.window.showWarningMessage(message, { modal: true }, actionLabel)) === actionLabel;
  },
};
