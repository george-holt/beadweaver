import * as assert from 'assert';
import * as vscode from 'vscode';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { BeadPanel, BEAD_PANEL_VIEW_TYPE } from '../../../views/beadPanel';
import { SnapshotSource } from '../../../dispatch/snapshot';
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
const tabs = () =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(BEAD_PANEL_VIEW_TYPE));
const panels: BeadPanel[] = [];
const show = (id: string, b: IssueBackend | undefined, ev: vscode.Event<void>) => {
  const p = BeadPanel.show(id, () => b, ev);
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
});

suite('issue tree click', () => {
  test('an issue item has no default click command; opening is explicit (context menu / inspector)', () => {
    const p = new IssuesTreeProvider(new SnapshotSource(() => undefined));
    const item = p.getTreeItem({ kind: 'issue', issue: issue('bw-3') });
    assert.strictEqual(item.command, undefined);
  });
});
