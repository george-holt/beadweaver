import * as assert from 'assert';
import * as vscode from 'vscode';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { IssueNode, IssuesTreeProvider } from '../../../views/issuesTree';

function issue(id: string, status: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status, priority: 2, issueType: 'task', dependencies: [], ...over };
}

class FakeBackend implements IssueBackend {
  listCalls = 0;
  constructor(public result: Issue[] | Error) {}
  async list(): Promise<Issue[]> {
    this.listCalls++;
    if (this.result instanceof Error) {
      throw this.result;
    }
    return this.result;
  }
  async show(): Promise<Issue> {
    throw new Error('unused');
  }
  async ready(): Promise<Issue[]> {
    return [];
  }
  async addLabel(): Promise<void> {}
  async removeLabel(): Promise<void> {}
  async setMetadata(): Promise<void> {}
  async setStatus(): Promise<void> {}
  async appendNotes(): Promise<void> {}
  async close(): Promise<void> {}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TIMING = { debounceMs: 20, quietMs: 150 };

/** Stand-in for VS Code: pull the root again whenever the tree says it changed. */
function pullOnChange(p: IssuesTreeProvider): void {
  p.onDidChangeTreeData(() => void p.getChildren());
}

suite('IssuesTreeProvider', () => {
  test('groups issues by status in a fixed order, omitting empty groups', async () => {
    const backend = new FakeBackend([issue('a', 'open'), issue('b', 'closed'), issue('c', 'in_progress'), issue('d', 'open')]);
    const p = new IssuesTreeProvider(() => backend);
    const roots = await p.getChildren();
    assert.deepStrictEqual(
      roots.map((n) => (n.kind === 'group' ? [n.status, n.issues.length] : n.kind)),
      [
        ['in_progress', 1],
        ['open', 2],
        ['closed', 1],
      ],
    );
  });

  test('unknown statuses get their own group after the known ones', async () => {
    const p = new IssuesTreeProvider(() => new FakeBackend([issue('a', 'open'), issue('b', 'triage')]));
    const roots = await p.getChildren();
    assert.deepStrictEqual(roots.map((n) => n.kind === 'group' && n.status), ['open', 'triage']);
  });

  test('group children are issues sorted by priority then id', async () => {
    const p = new IssuesTreeProvider(
      () => new FakeBackend([issue('b', 'open', { priority: 1 }), issue('a', 'open', { priority: 2 }), issue('c', 'open', { priority: 1 })]),
    );
    const [group] = await p.getChildren();
    const kids = await p.getChildren(group);
    assert.deepStrictEqual(
      kids.map((n) => n.kind === 'issue' && n.issue.id),
      ['b', 'c', 'a'],
    );
  });

  test('tree items: group shows count, issue shows id and title', async () => {
    const p = new IssuesTreeProvider(() => new FakeBackend([issue('bw-1', 'open', { priority: 1, assignee: 'Ann' })]));
    const [group] = await p.getChildren();
    const g = p.getTreeItem(group);
    assert.strictEqual(g.label, 'open (1)');
    assert.strictEqual(g.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
    const [kid] = await p.getChildren(group);
    const i = p.getTreeItem(kid);
    assert.strictEqual(i.label, 'bw-1 Title bw-1');
    assert.ok(String(i.description).includes('P1'), 'description carries priority');
    assert.ok(String(i.description).includes('Ann'), 'description carries assignee');
    assert.strictEqual(i.collapsibleState, vscode.TreeItemCollapsibleState.None);
  });

  test('no backend (no folder open) yields an explanatory message node', async () => {
    const p = new IssuesTreeProvider(() => undefined);
    const roots = await p.getChildren();
    assert.strictEqual(roots.length, 1);
    assert.strictEqual(roots[0].kind, 'message');
  });

  test('BackendError kinds map to distinct messages; an empty workspace says so', async () => {
    const text = async (result: Issue[] | Error) => {
      const [n] = await new IssuesTreeProvider(() => new FakeBackend(result)).getChildren();
      assert.strictEqual(n.kind, 'message');
      return (n as Extract<IssueNode, { kind: 'message' }>).text;
    };
    const messages = [
      await text(new BackendError('no-workspace', 'x')),
      await text(new BackendError('bd-missing', 'x')),
      await text(new BackendError('command-failed', 'boom')),
      await text([]),
    ];
    assert.strictEqual(new Set(messages).size, 4, `messages differ: ${messages.join(' | ')}`);
    assert.ok(messages[2].includes('boom'), 'command failure detail is shown');
  });

  test('refresh() fires onDidChangeTreeData and the next root read refetches', async () => {
    const backend = new FakeBackend([issue('a', 'open')]);
    const p = new IssuesTreeProvider(() => backend, TIMING);
    let fired = 0;
    p.onDidChangeTreeData(() => fired++);
    await p.getChildren();
    backend.result = [issue('a', 'open'), issue('b', 'open')];
    p.refresh();
    assert.strictEqual(fired, 1);
    const [group] = await p.getChildren();
    assert.strictEqual(group.kind === 'group' && group.issues.length, 2);
    assert.strictEqual(backend.listCalls, 2);
  });

  test('a burst of file events becomes one refresh after the debounce', async () => {
    const p = new IssuesTreeProvider(() => new FakeBackend([]), TIMING);
    let fired = 0;
    p.onDidChangeTreeData(() => fired++);
    p.requestRefresh();
    p.requestRefresh();
    p.requestRefresh();
    assert.strictEqual(fired, 0, 'not synchronous');
    await sleep(TIMING.debounceMs + 60);
    assert.strictEqual(fired, 1);
  });

  test('file events caused by our own read are ignored (no refresh loop)', async () => {
    const backend = new FakeBackend([issue('a', 'open')]);
    const p = new IssuesTreeProvider(() => backend, TIMING);
    let fired = 0;
    p.onDidChangeTreeData(() => fired++);
    pullOnChange(p);
    await p.getChildren();
    p.requestRefresh(); // bd's own read touching .beads, right after the read finished
    await sleep(TIMING.debounceMs + 60);
    assert.strictEqual(fired, 0, 'event inside the quiet window is dropped');
    await sleep(TIMING.quietMs);
    p.requestRefresh(); // a real external change, after the window
    await sleep(TIMING.debounceMs + 60);
    assert.strictEqual(fired, 1);
  });

  test('dispose cancels a pending debounced refresh', async () => {
    const p = new IssuesTreeProvider(() => new FakeBackend([]), TIMING);
    let fired = 0;
    p.onDidChangeTreeData(() => fired++);
    p.requestRefresh();
    p.dispose();
    await sleep(TIMING.debounceMs + 60);
    assert.strictEqual(fired, 0);
  });
});
