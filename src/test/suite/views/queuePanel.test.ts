import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { QUEUE_VIEW_TYPE, QueuePanel } from '../../../views/queuePanel';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `T ${id}`, status: 'open', priority: 2, issueType: 'task', acceptanceCriteria: 'x', metadata: { footprint: '["src/a/**"]' }, dependencies: [], ...over };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const queueTabs = () =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(QUEUE_VIEW_TYPE));

suite('QueuePanel', () => {
  teardown(() => {
    QueuePanel.current?.panel.dispose();
  });

  test('opens one tab, shows the ready beads, and a second show reuses it', async () => {
    const changed = new vscode.EventEmitter<void>();
    const source = () => ({ ready: async () => [bead('bw-q1')], list: async () => [bead('bw-q1')] });
    const a = QueuePanel.show(source, changed.event);
    const b = QueuePanel.show(source, changed.event);
    assert.strictEqual(a, b);
    await sleep(100);
    assert.strictEqual(queueTabs().length, 1);
    assert.ok(a.panel.webview.html.includes('bw-q1'));
  });

  test('re-reads and re-renders when the change event fires', async () => {
    const changed = new vscode.EventEmitter<void>();
    let beads = [bead('bw-q1')];
    const p = QueuePanel.show(() => ({ ready: async () => beads, list: async () => beads }), changed.event);
    await sleep(50);
    assert.ok(!p.panel.webview.html.includes('bw-q2'));
    beads = [bead('bw-q1'), bead('bw-q2')];
    changed.fire();
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('bw-q2'));
  });

  test('a failing read shows a message instead of a stale queue', async () => {
    const changed = new vscode.EventEmitter<void>();
    const p = QueuePanel.show(() => ({ ready: async () => { throw new Error('boom'); }, list: async () => [] }), changed.event);
    await sleep(50);
    assert.ok(!p.panel.webview.html.includes('<h1>Queue</h1>'));
    assert.ok(p.panel.webview.html.includes('boom'));
  });
});
