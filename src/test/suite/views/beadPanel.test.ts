import * as assert from 'assert';
import * as vscode from 'vscode';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { BeadPanel, BEAD_PANEL_VIEW_TYPE, ChangedFilesReader } from '../../../views/beadPanel';
import { IssuesTreeProvider } from '../../../views/issuesTree';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backendOf = (show: (id: string) => Promise<Issue>): IssueBackend => ({
  list: async () => [], show, ready: async () => [],
  addLabel: async () => {}, removeLabel: async () => {}, setMetadata: async () => {}, setStatus: async () => {}, appendNotes: async () => {}, close: async () => {},
});
const tabs = () =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(BEAD_PANEL_VIEW_TYPE));
const noFiles: ChangedFilesReader = async () => undefined;
const panels: BeadPanel[] = [];
const show = (id: string, b: IssueBackend | undefined, ev: vscode.Event<void>, files = noFiles) => {
  const p = BeadPanel.show(id, () => b, files, ev);
  panels.push(p);
  return p;
};

suite('BeadPanel', () => {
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
    await sleep(100);
    assert.strictEqual(tabs().length, 2);
  });

  test('renders the bead, with its changed files, and re-reads on a change event', async () => {
    const ev = new vscode.EventEmitter<void>();
    let n = 0;
    const p = show('bw-7', backendOf(async (id) => issue(id, { title: `Read ${++n}`, metadata: { footprint: '["src/a"]' } })), ev.event, async () => ['src/a/x.ts', 'z.ts']);
    await sleep(80);
    assert.ok(p.panel.webview.html.includes('Read 1') && p.panel.webview.html.includes('z.ts'));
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
  test('an issue item opens the bead panel for its id', () => {
    const p = new IssuesTreeProvider(() => undefined);
    const item = p.getTreeItem({ kind: 'issue', issue: issue('bw-3') });
    assert.deepStrictEqual(item.command?.arguments, ['bw-3']);
    assert.strictEqual(item.command?.command, 'beadweaver.openBead');
  });
});
