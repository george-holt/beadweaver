/**
 * Create / update / close commands for the plain Issues view (bw-1vx.6). Each writes through
 * `IssueActions`; this file only prompts, picks and reports. Palette variants with no bead
 * argument quick-pick the issue, same convention as `dispatchCommands.ts`.
 */

import { execFileSync } from 'child_process';
import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../backend/types';
import { EditableField } from './beadFieldDocs';
import { runEditBeadHub } from './beadMenuActions';
import { CollectCreateIssueOptions, collectCreateIssueInput, CreateIssuePrompts, CreateResult, IssueActions, isLifecycleLabel, isValidNewLabel } from './issueActions';
import { messageFor } from './issuesTree';

/** `git config user.name` in the given folder, for the Set Assignee… "you" entry; `undefined` if git or the config is missing. */
function readGitUserName(cwd: string | undefined): string | undefined {
  if (!cwd) {
    return undefined;
  }
  try {
    const name = execFileSync('git', ['config', 'user.name'], { cwd, encoding: 'utf8' }).trim();
    return name === '' ? undefined : name;
  } catch {
    return undefined;
  }
}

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
/** `bd dep add --help`'s type list, minus `parent-child`: that relationship goes through Set Parent… instead. */
const DEPENDENCY_TYPES = ['blocks', 'tracks', 'related', 'discovered-from', 'until', 'caused-by', 'validates', 'relates-to', 'supersedes'];

export interface IssueCommandDeps {
  getBackend(): IssueBackend | undefined;
  actions: IssueActions;
  /** Opens the editor-tab document for one of the issue's free-text fields (bw-yzwf.3). */
  docs: { open(id: string, field: EditableField): Promise<void> };
}

/** Real VS Code prompts for Create Issue, wired to `collectCreateIssueInput`. The `parent`/`labels`
 * steps need `backend.list()`, so `createPrompts` composes them in per-call (bw-yzwf.8). */
const vscodeBaseCreatePrompts: Pick<CreateIssuePrompts, 'title' | 'issueType' | 'priority' | 'description'> = {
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

/** The optional Parent step (bw-yzwf.8): "No parent" plus every issue, epics first (more likely parents), matching Set Parent…'s own ordering. */
async function pickParentForCreate(backend: IssueBackend): Promise<{ parent: string | undefined } | undefined> {
  let issues: Issue[];
  try {
    issues = await backend.list();
  } catch (err) {
    void vscode.window.showErrorMessage(messageFor(err));
    return undefined;
  }
  const candidates = [...issues].sort((a, b) => Number(a.issueType !== 'epic') - Number(b.issueType !== 'epic') || a.id.localeCompare(b.id));
  const items = [
    { label: 'No parent', parent: undefined as string | undefined },
    ...candidates.map((i) => ({
      label: `${i.id} ${i.title}`,
      description: `${i.issueType === 'epic' ? 'epic · ' : ''}${i.status} · P${i.priority}`,
      parent: i.id as string | undefined,
    })),
  ];
  const picked = await vscode.window.showQuickPick(items, { title: 'Beadweaver: Create Issue', placeHolder: 'Parent (optional)', ignoreFocusOut: true, matchOnDescription: true });
  return picked ? { parent: picked.parent } : undefined;
}

/** The optional Labels step (bw-yzwf.8): every label across the store (`canPickMany`) plus one free-text entry, same convention as Edit Labels…'s picker. */
async function pickLabelsForCreate(backend: IssueBackend): Promise<string[] | undefined> {
  let issues: Issue[];
  try {
    issues = await backend.list();
  } catch (err) {
    void vscode.window.showErrorMessage(messageFor(err));
    return undefined;
  }
  const allLabels = new Set<string>();
  for (const i of issues) {
    for (const l of i.labels ?? []) {
      allLabels.add(l);
    }
  }
  const picked = await vscode.window.showQuickPick(
    [...allLabels].sort().map((l) => ({ label: l })),
    { title: 'Beadweaver: Create Issue', placeHolder: 'Labels (optional)', canPickMany: true, ignoreFocusOut: true },
  );
  if (!picked) {
    return undefined;
  }
  const chosen = new Set(picked.map((p) => p.label));
  const extra = await vscode.window.showInputBox({
    title: 'Beadweaver: Create Issue',
    prompt: 'Add a new label (optional); Enter with nothing to skip',
    ignoreFocusOut: true,
    validateInput: (v) => (v.trim() !== '' && !isValidNewLabel(v.trim()) ? 'A label cannot contain whitespace or a comma.' : undefined),
  });
  if (extra === undefined) {
    return undefined;
  }
  const trimmed = extra.trim();
  if (trimmed !== '') {
    chosen.add(trimmed);
  }
  return [...chosen];
}

/** `collectCreateIssueInput`'s full prompt set, backend-bound per call (bw-yzwf.8). */
function createPrompts(backend: IssueBackend): CreateIssuePrompts {
  return {
    ...vscodeBaseCreatePrompts,
    parent: () => pickParentForCreate(backend),
    labels: () => pickLabelsForCreate(backend),
  };
}

/**
 * Create Issue and New Child Bead... share this (bw-yzwf.8): collect, create, then open the new
 * bead's Description field as an editor-tab document (bw-yzwf.3) so its body is written in a real
 * editor. Exported, and `prompts` passed in rather than built from `vscode.window` here, so a test
 * can drive it with canned answers instead of real QuickPick/InputBox dialogs.
 */
export async function createIssueThenOpenDescription(
  prompts: CreateIssuePrompts,
  options: CollectCreateIssueOptions,
  actions: IssueActions,
  docs: { open(id: string, field: EditableField): Promise<void> },
): Promise<CreateResult | undefined> {
  const input = await collectCreateIssueInput(prompts, options);
  if (!input) {
    return undefined;
  }
  const r = await actions.create(input);
  if (r.ok) {
    await docs.open(r.issue.id, 'description');
  }
  return r;
}

export function registerIssueCommands(deps: IssueCommandDeps): vscode.Disposable[] {
  const { actions, docs } = deps;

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

  /** Edit Description…/Edit Acceptance Criteria…/Edit Design…/Edit Notes…: opens the field's editor-tab document (bw-yzwf.3). */
  const openField = async (arg: IssueArg | undefined, field: EditableField, placeHolder: string): Promise<void> => {
    const backend = requireBackend();
    if (!backend) {
      return;
    }
    const issue = await resolveIssue(arg, backend, placeHolder);
    if (!issue) {
      return;
    }
    await docs.open(issue.id, field);
  };

  const runCreate = async (options: CollectCreateIssueOptions, backend: IssueBackend): Promise<void> => {
    const r = await createIssueThenOpenDescription(createPrompts(backend), options, actions, docs);
    if (r && !r.ok) {
      void vscode.window.showErrorMessage(`Not created: ${r.message}`);
    }
  };

  return [
    reg('createIssue', async () => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      await runCreate({}, backend);
    }),
    reg('newChildBead', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const epic = await resolveIssue(arg, backend, 'Add a child bead to which epic?', (i) => i.issueType === 'epic');
      if (!epic) {
        return;
      }
      await runCreate({ parent: epic.id }, backend);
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
    reg('renameIssue', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Rename which issue?');
      if (!issue) {
        return;
      }
      const title = await vscode.window.showInputBox({
        title: `Beadweaver: Rename ${issue.id}`,
        prompt: 'Title',
        value: issue.title,
        ignoreFocusOut: true,
        validateInput: (v) => (v.trim() === '' ? 'Title is required.' : undefined),
      });
      if (title === undefined || title === issue.title) {
        return;
      }
      reportWriteResult(issue.id, await actions.rename(issue, title));
    }),
    reg('setIssueType', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Set the type of which issue?');
      if (!issue) {
        return;
      }
      const picked = await vscode.window.showQuickPick(
        ISSUE_TYPES.map((t) => ({ label: t, description: t === issue.issueType ? 'current' : undefined })),
        { placeHolder: `Type for ${issue.id} (currently ${issue.issueType})` },
      );
      if (!picked || picked.label === issue.issueType) {
        return;
      }
      reportWriteResult(issue.id, await actions.setType(issue, picked.label));
    }),
    reg('setIssueAssignee', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Set the assignee of which issue?');
      if (!issue) {
        return;
      }
      const picked = await pickAssignee(backend, issue);
      if (!picked || picked.assignee === issue.assignee) {
        return;
      }
      reportWriteResult(issue.id, await actions.setAssignee(issue, picked.assignee));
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
    reg('editLabels', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Edit labels on which issue?');
      if (!issue) {
        return;
      }
      const targetLabels = await pickLabels(backend, issue);
      if (!targetLabels) {
        return;
      }
      reportWriteResult(issue.id, await actions.setLabels(issue, targetLabels));
    }),
    reg('setIssueParent', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Set the parent of which issue?');
      if (!issue) {
        return;
      }
      let issues: Issue[];
      try {
        issues = await backend.list();
      } catch (err) {
        void vscode.window.showErrorMessage(messageFor(err));
        return;
      }
      const candidates = issues.filter((i) => i.id !== issue.id);
      // Epics first (issues more likely to be parents), then everything else, each alphabetically by id.
      candidates.sort((a, b) => Number(a.issueType !== 'epic') - Number(b.issueType !== 'epic') || a.id.localeCompare(b.id));
      const items = [
        { label: 'No parent', description: issue.parent === undefined ? 'current' : undefined, parent: undefined as string | undefined },
        ...candidates.map((i) => ({
          label: `${i.id} ${i.title}`,
          description: `${i.issueType === 'epic' ? 'epic · ' : ''}${i.status} · P${i.priority}${i.id === issue.parent ? ' · current' : ''}`,
          parent: i.id as string | undefined,
        })),
      ];
      const picked = await vscode.window.showQuickPick(items, { placeHolder: `Parent for ${issue.id} (currently ${issue.parent ?? 'none'})`, matchOnDescription: true });
      if (!picked || picked.parent === issue.parent) {
        return;
      }
      reportWriteResult(issue.id, await actions.setParent(issue, picked.parent));
    }),
    reg('addIssueDependency', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Add a dependency to which issue?');
      if (!issue) {
        return;
      }
      const type = await vscode.window.showQuickPick(DEPENDENCY_TYPES, { title: `Beadweaver: Add Dependency to ${issue.id}`, placeHolder: 'Dependency type', ignoreFocusOut: true });
      if (!type) {
        return;
      }
      const placeHolder = type === 'blocks' ? `${issue.id} is blocked by which issue?` : `Add a "${type}" dependency from ${issue.id} to which issue?`;
      const target = await pickIssue(backend, placeHolder, (i) => i.id !== issue.id);
      if (!target) {
        return;
      }
      reportWriteResult(issue.id, await actions.addDependency(issue, target.id, type));
    }),
    reg('removeIssueDependency', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const hasRemovable = (i: Issue) => i.dependencies.some((d) => d.type !== 'parent-child');
      const issue = await resolveIssue(arg, backend, 'Remove a dependency from which issue?', hasRemovable);
      if (!issue) {
        return;
      }
      const current = issue.dependencies.filter((d) => d.type !== 'parent-child');
      if (current.length === 0) {
        void vscode.window.showInformationMessage(`${issue.id} has no dependencies to remove.`);
        return;
      }
      const picked = await vscode.window.showQuickPick(
        current.map((d) => ({ label: d.dependsOnId, description: d.type, dependsOnId: d.dependsOnId })),
        { placeHolder: `Remove which dependency from ${issue.id}?` },
      );
      if (!picked) {
        return;
      }
      reportWriteResult(issue.id, await actions.removeDependency(issue, picked.dependsOnId));
    }),
    reg('deleteIssue', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Delete which issue?');
      if (!issue) {
        return;
      }
      reportWriteResult(issue.id, await actions.delete(issue));
    }),
    reg('editIssueDescription', (arg?: IssueArg) => openField(arg, 'description', 'Edit the description of which issue?')),
    reg('editAcceptanceCriteria', (arg?: IssueArg) => openField(arg, 'acceptanceCriteria', 'Edit the acceptance criteria of which issue?')),
    reg('editIssueDesign', (arg?: IssueArg) => openField(arg, 'design', 'Edit the design of which issue?')),
    reg('editIssueNotes', (arg?: IssueArg) => openField(arg, 'notes', 'Edit the notes of which issue?')),
    reg('reopenIssue', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Reopen which issue?', (i) => i.status === 'closed');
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
      const issue = await resolveIssue(arg, backend, 'Add a comment to which issue?');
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
    // Edit Bead… (bw-yzwf.9): a hub quick pick of every field action, reached from every surface a bead appears on.
    reg('editBead', async (arg?: IssueArg) => {
      const backend = requireBackend();
      if (!backend) {
        return;
      }
      const issue = await resolveIssue(arg, backend, 'Edit which bead?');
      if (!issue) {
        return;
      }
      await runEditBeadHub(
        issue,
        (items) => Promise.resolve(vscode.window.showQuickPick(items, { title: `Beadweaver: Edit ${issue.id}`, placeHolder: 'Choose a field to edit', ignoreFocusOut: true })),
        async (command, id) => void (await vscode.commands.executeCommand(command, id)),
      );
    }),
  ];
}

/**
 * The Edit Labels... picker (bw-yzwf.4): every label across the store, current ones checked,
 * lifecycle labels (`isLifecycleLabel`) under their own separator, plus one free-text entry for a
 * new label. `undefined` means cancelled (any step); `IssueActions.setLabels` applies the diff.
 */
async function pickLabels(backend: IssueBackend, issue: Issue): Promise<string[] | undefined> {
  let issues: Issue[];
  try {
    issues = await backend.list();
  } catch (err) {
    void vscode.window.showErrorMessage(messageFor(err));
    return undefined;
  }
  const current = new Set(issue.labels ?? []);
  const allLabels = new Set<string>(current);
  for (const i of issues) {
    for (const l of i.labels ?? []) {
      allLabels.add(l);
    }
  }
  const plain = [...allLabels].filter((l) => !isLifecycleLabel(l)).sort();
  const lifecycle = [...allLabels].filter((l) => isLifecycleLabel(l)).sort();
  const toItem = (l: string) => ({ label: l, picked: current.has(l) });
  const items: (vscode.QuickPickItem & { picked?: boolean })[] = [...plain.map(toItem)];
  if (lifecycle.length > 0) {
    items.push({ label: 'Lifecycle (managed by Beadweaver)', kind: vscode.QuickPickItemKind.Separator }, ...lifecycle.map(toItem));
  }
  const picked = await vscode.window.showQuickPick(items, {
    title: `Beadweaver: Edit Labels for ${issue.id}`,
    placeHolder: 'Select labels to apply',
    canPickMany: true,
    ignoreFocusOut: true,
  });
  if (!picked) {
    return undefined;
  }
  const chosen = new Set(picked.map((p) => p.label));
  const extra = await vscode.window.showInputBox({
    title: `Beadweaver: Edit Labels for ${issue.id}`,
    prompt: 'Add a new label (optional); Enter with nothing to skip',
    ignoreFocusOut: true,
    validateInput: (v) => (v.trim() !== '' && !isValidNewLabel(v.trim()) ? 'A label cannot contain whitespace or a comma.' : undefined),
  });
  if (extra === undefined) {
    return undefined;
  }
  const trimmed = extra.trim();
  if (trimmed !== '') {
    chosen.add(trimmed);
  }
  return [...chosen];
}

/**
 * The Set Assignee… picker (bw-yzwf.2): "Unassign", "you" (`git config user.name`, when readable),
 * every other assignee already in use across the store, and a free-text entry. `undefined` means
 * cancelled; the chosen `assignee` may itself be `undefined` (Unassign, or a typed blank).
 */
async function pickAssignee(backend: IssueBackend, issue: Issue): Promise<{ assignee: string | undefined } | undefined> {
  let issues: Issue[];
  try {
    issues = await backend.list();
  } catch (err) {
    void vscode.window.showErrorMessage(messageFor(err));
    return undefined;
  }
  const you = readGitUserName(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
  const known = [...new Set(issues.map((i) => i.assignee).filter((a): a is string => typeof a === 'string' && a !== '' && a !== you))].sort();
  const toItem = (a: string | undefined, label: string) => ({ label, description: a === issue.assignee ? 'current' : undefined, assignee: a, typed: false });
  const items: (vscode.QuickPickItem & { assignee?: string; typed: boolean })[] = [toItem(undefined, 'Unassign')];
  if (you) {
    items.push(toItem(you, you === issue.assignee ? you : `${you} (you)`));
  }
  items.push(...known.map((a) => toItem(a, a)), { label: 'Type a name…', typed: true });
  const picked = await vscode.window.showQuickPick(items, { placeHolder: `Assignee for ${issue.id} (currently ${issue.assignee ?? 'unassigned'})`, ignoreFocusOut: true });
  if (!picked) {
    return undefined;
  }
  if (!picked.typed) {
    return { assignee: picked.assignee };
  }
  const typed = await vscode.window.showInputBox({ title: `Beadweaver: Set Assignee for ${issue.id}`, prompt: 'Assignee', ignoreFocusOut: true });
  if (typed === undefined) {
    return undefined;
  }
  const trimmed = typed.trim();
  return { assignee: trimmed === '' ? undefined : trimmed };
}

/** The one UI port `IssueActions` needs: confirmation before writing a bead a live session still owns. */
export const vscodeIssueActionsUi = {
  async confirm(message: string, actionLabel = 'Continue'): Promise<boolean> {
    return (await vscode.window.showWarningMessage(message, { modal: true }, actionLabel)) === actionLabel;
  },
};
