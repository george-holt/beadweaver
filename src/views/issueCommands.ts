/**
 * Create / update / close commands for the plain Issues view (bw-1vx.6). Each writes through
 * `IssueActions`; this file only prompts, picks and reports. Palette variants with no bead
 * argument quick-pick the issue, same convention as `dispatchCommands.ts`.
 */

import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../backend/types';
import { collectCreateIssueInput, CreateIssuePrompts, IssueActions } from './issueActions';
import { messageFor } from './issuesTree';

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

const ISSUE_TYPES = ['task', 'feature', 'bug', 'chore', 'epic', 'decision'];
const PRIORITIES = [0, 1, 2, 3, 4];
const STATUSES = ['open', 'in_progress', 'blocked', 'deferred', 'pinned', 'hooked'];

export interface IssueCommandDeps {
  getBackend(): IssueBackend | undefined;
  actions: IssueActions;
}

/** Real VS Code prompts for Create Issue, wired to `collectCreateIssueInput`. */
const vscodeCreatePrompts: CreateIssuePrompts = {
  title: () => Promise.resolve(vscode.window.showInputBox({ title: 'Beadweaver: Create Issue', prompt: 'Title', ignoreFocusOut: true })),
  issueType: () => Promise.resolve(vscode.window.showQuickPick(ISSUE_TYPES, { title: 'Beadweaver: Create Issue', placeHolder: 'Issue type', ignoreFocusOut: true })),
  priority: async () => {
    const picked = await vscode.window.showQuickPick(
      PRIORITIES.map((p) => ({ label: `P${p}`, priority: p })),
      { title: 'Beadweaver: Create Issue', placeHolder: 'Priority', ignoreFocusOut: true },
    );
    return picked?.priority;
  },
  description: () =>
    Promise.resolve(vscode.window.showInputBox({ title: 'Beadweaver: Create Issue', prompt: 'Description (optional); Enter with nothing to skip', ignoreFocusOut: true })),
};

export function registerIssueCommands(deps: IssueCommandDeps): vscode.Disposable[] {
  const { actions } = deps;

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
      void vscode.window.showInformationMessage('No matching issues.');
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

  const reg = (id: string, fn: (...args: any[]) => unknown) => vscode.commands.registerCommand(`beadweaver.${id}`, fn);

  return [
    reg('createIssue', async () => {
      if (!requireBackend()) {
        return;
      }
      const input = await collectCreateIssueInput(vscodeCreatePrompts);
      if (!input) {
        return;
      }
      const r = await actions.create(input);
      if (!r.ok) {
        void vscode.window.showErrorMessage(`Not created: ${r.message}`);
      }
    }),
    reg('setIssueStatus', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Set the status of which issue?');
      if (!issue) {
        return;
      }
      const picked = await vscode.window.showQuickPick(
        STATUSES.map((s) => ({ label: s, description: s === issue.status ? 'current' : undefined })),
        { placeHolder: `Status for ${issue.id} (currently ${issue.status})` },
      );
      if (!picked || picked.label === issue.status) {
        return;
      }
      reportWriteResult(issue.id, await actions.setStatus(issue, picked.label));
    }),
    reg('setIssuePriority', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Set the priority of which issue?');
      if (!issue) {
        return;
      }
      const picked = await vscode.window.showQuickPick(
        PRIORITIES.map((p) => ({ label: `P${p}`, description: p === issue.priority ? 'current' : undefined, priority: p })),
        { placeHolder: `Priority for ${issue.id} (currently P${issue.priority})` },
      );
      if (!picked || picked.priority === issue.priority) {
        return;
      }
      reportWriteResult(issue.id, await actions.setPriority(issue, picked.priority));
    }),
    reg('closeIssue', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Close which issue?', (i) => i.status !== 'closed');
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
      reportWriteResult(issue.id, await actions.close(issue, reason));
    }),
    reg('undeferIssue', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Undefer which issue?', (i) => i.status === 'deferred');
      if (!issue) {
        return;
      }
      reportWriteResult(issue.id, await actions.undefer(issue));
    }),
  ];
}

/** The one UI port `IssueActions` needs: confirmation before writing a bead a live session still owns. */
export const vscodeIssueActionsUi = {
  async confirm(message: string): Promise<boolean> {
    return (await vscode.window.showWarningMessage(message, { modal: true }, 'Continue')) === 'Continue';
  },
};
