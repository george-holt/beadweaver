import * as assert from 'assert';
import * as vscode from 'vscode';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { BeadPanel, BeadPanelActionsDeps, BEAD_PANEL_VIEW_TYPE } from '../../../views/beadPanel';
import { SnapshotSource } from '../../../dispatch/snapshot';
import { IssueActionsBackend } from '../../../views/issueActions';
import { IssuesTreeProvider } from '../../../views/issuesTree';
import { settledAt } from '../waitFor';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backendOf = (show: (id: string) => Promise<Issue>): IssueBackend => ({
  list: async () => [], show, ready: async () => [], create: async () => { throw new Error('unused'); },
  addLabel: async () => {}, removeLabel: async () => {}, setMetadata: async () => {}, unsetMetadata: async () => {}, setStatus: async () => {}, defer: async () => {}, undefer: async () => {}, reopen: async () => {}, setPriority: async () => {}, setIssueType: async () => {}, setAssignee: async () => {}, setParent: async () => {}, addDependency: async () => {}, removeDependency: async () => {}, appendNotes: async () => {}, updateText: async () => {}, close: async () => {}, addComment: async () => {}, comments: async () => [], dependents: async () => [], delete: async () => {},
});
/** An `IssueActionsBackend` that records every call, for the save/delete/create message tests. */
function recordingActionsBackend(overrides: Partial<IssueActionsBackend> = {}): { backend: IssueActionsBackend; calls: [string, ...unknown[]][] } {
  const calls: [string, ...unknown[]][] = [];
  const rec = (name: string, fn?: (...args: unknown[]) => unknown) => async (...args: unknown[]) => {
    calls.push([name, ...args]);
    return fn ? fn(...args) : undefined;
  };
  const backend: IssueActionsBackend = {
    create: rec('create', overrides.create as never) as IssueActionsBackend['create'],
    setStatus: rec('setStatus') as IssueActionsBackend['setStatus'],
    setPriority: rec('setPriority') as IssueActionsBackend['setPriority'],
    setIssueType: rec('setIssueType') as IssueActionsBackend['setIssueType'],
    setAssignee: rec('setAssignee') as IssueActionsBackend['setAssignee'],
    close: rec('close') as IssueActionsBackend['close'],
    undefer: rec('undefer') as IssueActionsBackend['undefer'],
    reopen: rec('reopen') as IssueActionsBackend['reopen'],
    addComment: rec('addComment') as IssueActionsBackend['addComment'],
    addLabel: rec('addLabel') as IssueActionsBackend['addLabel'],
    removeLabel: rec('removeLabel') as IssueActionsBackend['removeLabel'],
    setParent: rec('setParent') as IssueActionsBackend['setParent'],
    addDependency: rec('addDependency') as IssueActionsBackend['addDependency'],
    removeDependency: rec('removeDependency') as IssueActionsBackend['removeDependency'],
    dependents: (overrides.dependents as IssueActionsBackend['dependents']) ?? (async () => []),
    delete: rec('delete') as IssueActionsBackend['delete'],
    updateText: rec('updateText') as IssueActionsBackend['updateText'],
  };
  return { backend, calls };
}
const noopActionsDeps: BeadPanelActionsDeps = { backend: recordingActionsBackend().backend, refresh: () => {} };
const tabs = () =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(BEAD_PANEL_VIEW_TYPE));
const panels: BeadPanel[] = [];
const show = (id: string, b: IssueBackend | undefined, ev: vscode.Event<void>, actionsDeps: BeadPanelActionsDeps = noopActionsDeps) => {
  const p = BeadPanel.show(id, () => b, ev, actionsDeps);
  panels.push(p);
  return p;
};

suite('BeadPanel', () => {
  // Tabs from an earlier suite still closing would be counted by the tab test below.
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => {
    panels.splice(0).forEach((p) => p.panel.dispose());
  });

  test('opens one tab per bead; showing the same bead again reuses it', async () => {
    const ev = new vscode.EventEmitter<void>();
    const b = backendOf(async (id) => issue(id));
    const a1 = show('bw-1', b, ev.event);
    const a2 = show('bw-1', b, ev.event);
    show('bw-2', b, ev.event);
    assert.strictEqual(a1, a2);
    assert.strictEqual(await settledAt(() => tabs().length, 2), 2);
  });

  test('renders the bead and re-reads on a change event', async () => {
    const ev = new vscode.EventEmitter<void>();
    let n = 0;
    const p = show('bw-7', backendOf(async (id) => issue(id, { title: `Read ${++n}` })), ev.event);
    await sleep(80);
    assert.ok(p.panel.webview.html.includes('Read 1'));
    ev.fire();
    await sleep(80);
    assert.ok(p.panel.webview.html.includes('Read 2'));
  });

  test('a failing read or a missing backend renders a message', async () => {
    const ev = new vscode.EventEmitter<void>();
    const failing = show('bw-8', backendOf(async () => { throw new BackendError('no-workspace', 'x'); }), ev.event);
    const none = show('bw-9', undefined, ev.event);
    await sleep(80);
    assert.ok(failing.panel.webview.html.includes('No Beads workspace'));
    assert.ok(none.panel.webview.html.includes('No folder is open'));
  });

  test('a deleted bead (show rejects command-failed) renders "was deleted", not a throw', async () => {
    const ev = new vscode.EventEmitter<void>();
    const deleted = show('bw-x', backendOf(async (id) => { throw new BackendError('command-failed', `bd show ${id} failed: Issue ${id} not found`); }), ev.event);
    await sleep(80);
    assert.ok(deleted.panel.webview.html.includes('bw-x was deleted'));
  });

  test('disposing the tab stops listening', async () => {
    const ev = new vscode.EventEmitter<void>();
    let calls = 0;
    const p = show('bw-5', backendOf(async (id) => (calls++, issue(id))), ev.event);
    await sleep(60);
    p.panel.dispose();
    const before = calls;
    ev.fire();
    await sleep(60);
    assert.strictEqual(calls, before);
  });

  test('a change event while the form has unsaved edits does not overwrite the open form', async () => {
    const ev = new vscode.EventEmitter<void>();
    let n = 0;
    const p = show('bw-edit', backendOf(async (id) => issue(id, { title: `Read ${++n}` })), ev.event);
    await sleep(60);
    assert.ok(p.panel.webview.html.includes('value="Read 1"'));
    await p.handleMessage({ type: 'editing', editing: true });
    ev.fire();
    await sleep(60);
    assert.ok(p.panel.webview.html.includes('value="Read 1"'), 'the form still shows what the user had open, not the newer read');
  });
});

/** A minimal, valid `BeadFormFields`-shaped submission; tests override only what they care about. */
const FIELDS = {
  title: 'Title bw-s',
  issueType: 'task',
  priority: 2,
  status: 'open',
  assignee: '',
  description: '',
  acceptanceCriteria: '',
  design: '',
  notes: '',
  labels: [] as string[],
  parent: '',
  dependencies: [] as { dependsOnId: string; type: string }[],
};

suite('BeadPanel save/delete/create messages (bw-yzwf.11)', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => panels.splice(0).forEach((p) => p.panel.dispose()));

  test('save: a touched field becomes one write, applied through IssueActions', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const b = backendOf(async (id) => issue(id, { title: 'Old title' }));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    await p.handleMessage({ type: 'save', id: 'bw-s', fields: { ...FIELDS, title: 'New title' } });
    assert.ok(calls.some((c) => c[0] === 'updateText' && c[2] === 'title' && c[3] === 'New title'), JSON.stringify(calls));
  });

  test('save: an untouched field is never written, even if it differs from the fixture default', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const b = backendOf(async (id) => issue(id, { title: 'Title bw-s', priority: 4 }));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    await p.handleMessage({ type: 'save', id: 'bw-s', fields: { ...FIELDS, priority: 4 } });
    assert.deepStrictEqual(calls, []);
  });

  test('save: a field changed both in the form and in the store is a conflict, not a write; an unrelated field still saves', async () => {
    const ev = new vscode.EventEmitter<void>();
    let reads = 0;
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const b = backendOf(async (id) => {
      reads += 1;
      // First read (initial render) returns the baseline; every read after that (the save's fresh read) reflects an external change.
      return issue(id, { title: 'Title bw-s', notes: reads === 1 ? 'original' : 'changed elsewhere' });
    });
    const p = show('bw-s', b, ev.event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted: unknown[] = [];
    (p.panel.webview as unknown as { postMessage: (m: unknown) => void }).postMessage = (m: unknown) => void posted.push(m);
    await p.handleMessage({ type: 'save', id: 'bw-s', fields: { ...FIELDS, notes: 'written in the form', title: 'New title' } });
    assert.ok(!calls.some((c) => c[0] === 'updateText' && c[2] === 'notes'), 'the conflicting field is not written');
    assert.ok(calls.some((c) => c[0] === 'updateText' && c[2] === 'title'), 'the unrelated field still saves');
    const result = posted.find((m): m is { type: string; conflicts: { field: string }[] } => (m as { type?: unknown }).type === 'saveResult');
    assert.ok(result && result.conflicts.some((c) => c.field === 'notes'), JSON.stringify(posted));
  });

  test('delete: the dependents/children confirm round-trips through the webview, then deletes', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend({ dependents: async () => [{ id: 'bw-child', type: 'parent-child' }] });
    const b = backendOf(async (id) => issue(id));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted: { type?: unknown; requestId?: unknown }[] = [];
    (p.panel.webview as unknown as { postMessage: (m: unknown) => void }).postMessage = (m: unknown) => void posted.push(m as { type?: unknown });
    const pending = p.handleMessage({ type: 'delete', id: 'bw-s' });
    await sleep(30);
    const confirm = posted.find((m) => m.type === 'confirm');
    assert.ok(confirm, 'a confirm was posted for the dependents warning');
    await p.handleMessage({ type: 'confirmResult', requestId: confirm!.requestId, confirmed: true });
    await pending;
    assert.ok(calls.some((c) => c[0] === 'delete'), JSON.stringify(calls));
  });

  test('delete: declining the confirm deletes nothing', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const b = backendOf(async (id) => issue(id));
    const p = show('bw-s', b, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    await sleep(60);
    const posted: { type?: unknown; requestId?: unknown }[] = [];
    (p.panel.webview as unknown as { postMessage: (m: unknown) => void }).postMessage = (m: unknown) => void posted.push(m as { type?: unknown });
    const pending = p.handleMessage({ type: 'delete', id: 'bw-s' });
    await sleep(30);
    const confirm = posted.find((m) => m.type === 'confirm');
    await p.handleMessage({ type: 'confirmResult', requestId: confirm!.requestId, confirmed: false });
    await pending;
    assert.ok(!calls.some((c) => c[0] === 'delete'));
  });

  test('create: Save posts a create input built from the form, through IssueActions.create', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend({
      create: async (input) => ({ id: 'bw-new', title: (input as { title: string }).title, status: 'open', priority: 2, issueType: 'task', dependencies: [] }),
    });
    const p = BeadPanel.showCreate(() => backendOf(async (id) => issue(id)), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} }, {});
    panels.push(p);
    await p.handleMessage({ type: 'save', mode: 'create', fields: { ...FIELDS, title: 'A brand new bead', labels: ['x'] } });
    const created = calls.find((c) => c[0] === 'create');
    assert.ok(created, JSON.stringify(calls));
    assert.deepStrictEqual(created![1], { title: 'A brand new bead', issueType: 'task', priority: 2, description: undefined, parent: undefined, labels: ['x'], acceptanceCriteria: undefined });
  });

  test('create: New Child Bead…\'s locked parent is used even though the field is disabled in the form', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend({
      create: async (input) => ({ id: 'bw-new', title: (input as { title: string }).title, status: 'open', priority: 2, issueType: 'task', dependencies: [] }),
    });
    const p = BeadPanel.showCreate(
      () => backendOf(async (id) => issue(id)),
      new vscode.EventEmitter<void>().event,
      { backend: actionsBackend, refresh: () => {} },
      { parent: 'bw-epic', parentLocked: true },
    );
    panels.push(p);
    await p.handleMessage({ type: 'save', mode: 'create', fields: { ...FIELDS, title: 'A child bead', parent: '' } });
    const created = calls.find((c) => c[0] === 'create');
    assert.strictEqual((created![1] as { parent?: string }).parent, 'bw-epic');
  });

  test('create: a blank title is refused without calling create', async () => {
    const { backend: actionsBackend, calls } = recordingActionsBackend();
    const p = BeadPanel.showCreate(() => backendOf(async (id) => issue(id)), new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} }, {});
    panels.push(p);
    await p.handleMessage({ type: 'save', mode: 'create', fields: { ...FIELDS, title: '   ' } });
    assert.ok(!calls.some((c) => c[0] === 'create'));
  });

  test('create: a failed save does not clear the editing guard, so an unrelated change event cannot wipe the form afterward', async () => {
    const { backend: actionsBackend } = recordingActionsBackend();
    const ev = new vscode.EventEmitter<void>();
    const p = BeadPanel.showCreate(() => backendOf(async (id) => issue(id)), ev.event, { backend: actionsBackend, refresh: () => {} }, {});
    panels.push(p);
    await p.handleMessage({ type: 'editing', editing: true });
    const htmlBefore = p.panel.webview.html;
    await p.handleMessage({ type: 'save', mode: 'create', fields: { ...FIELDS, title: '   ' } }); // refused: blank title
    ev.fire();
    await sleep(60);
    assert.strictEqual(p.panel.webview.html, htmlBefore, 'the create form was not re-rendered out from under the user');
  });
});

suite('issue tree click', () => {
  test('an issue item has no default click command; opening is explicit (context menu / inspector)', () => {
    const p = new IssuesTreeProvider(new SnapshotSource(() => undefined));
    const item = p.getTreeItem({ kind: 'issue', issue: issue('bw-3') });
    assert.strictEqual(item.command, undefined);
  });
});
