import * as assert from 'assert';
import * as vscode from 'vscode';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { SnapshotSource } from '../../../dispatch/snapshot';
import { IssueNode, IssuesTreeProvider, messageFor } from '../../../views/issuesTree';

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
  async create(): Promise<Issue> {
    throw new Error('unused');
  }
  async addLabel(): Promise<void> {}
  async removeLabel(): Promise<void> {}
  async setMetadata(): Promise<void> {}
  async unsetMetadata(): Promise<void> {}
  async setStatus(): Promise<void> {}
  async defer(): Promise<void> {}
  async undefer(): Promise<void> {}
  async reopen(): Promise<void> {}
  async setPriority(): Promise<void> {}
  async setIssueType(): Promise<void> {}
  async setAssignee(): Promise<void> {}
  async setParent(): Promise<void> {}
  async addDependency(): Promise<void> {}
  async removeDependency(): Promise<void> {}
  async appendNotes(): Promise<void> {}
  async updateText(): Promise<void> {}
  async close(): Promise<void> {}
  async addComment(): Promise<void> {}
  async comments(): Promise<never[]> {
    return [];
  }
  async dependents(): Promise<never[]> {
    return [];
  }
  async delete(): Promise<void> {}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TIMING = { debounceMs: 20, quietMs: 150 };

const sources: SnapshotSource[] = [];
function provider(getBackend: () => IssueBackend | undefined): IssuesTreeProvider {
  const source = new SnapshotSource(getBackend, TIMING);
  sources.push(source);
  return new IssuesTreeProvider(source);
}

suite('IssuesTreeProvider', () => {
  teardown(() => sources.splice(0).forEach((s) => s.dispose()));

  test('groups issues by status in a fixed order, omitting empty groups', async () => {
    const backend = new FakeBackend([issue('a', 'open'), issue('b', 'closed'), issue('c', 'in_progress'), issue('d', 'open')]);
    const p = provider(() => backend);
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
    const p = provider(() => new FakeBackend([issue('a', 'open'), issue('b', 'triage')]));
    const roots = await p.getChildren();
    assert.deepStrictEqual(roots.map((n) => n.kind === 'group' && n.status), ['open', 'triage']);
  });

  test('group children are issues sorted by priority then id', async () => {
    const p = provider(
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
    const p = provider(() => new FakeBackend([issue('bw-1', 'open', { priority: 1, assignee: 'Ann' })]));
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

  test('contextValue carries status plus a `.epic` suffix for epic issues only (bw-yzwf.8, gates New Child Bead…)', async () => {
    const cases: [string, string, string][] = [
      ['open', 'task', 'issue.open'],
      ['closed', 'task', 'issue.closed'],
      ['deferred', 'task', 'issue.deferred'],
      ['open', 'epic', 'issue.open.epic'],
      ['closed', 'epic', 'issue.closed.epic'],
      ['deferred', 'epic', 'issue.deferred.epic'],
    ];
    for (const [status, issueType, expected] of cases) {
      const p = provider(() => new FakeBackend([issue('bw-1', status, { issueType })]));
      const [group] = await p.getChildren();
      const [kid] = await p.getChildren(group);
      assert.strictEqual(p.getTreeItem(kid).contextValue, expected, `${status}/${issueType}`);
    }
  });

  test('no backend (no folder open) yields an explanatory message node', async () => {
    const p = provider(() => undefined);
    const roots = await p.getChildren();
    assert.strictEqual(roots.length, 1);
    assert.strictEqual(roots[0].kind, 'message');
  });

  test('BackendError kinds map to distinct messages; an empty workspace says so', async () => {
    const text = async (result: Issue[] | Error) => {
      const [n] = await provider(() => new FakeBackend(result)).getChildren();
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

  test('refresh() reads again and redraws only when the output changed; the redraw pulls the cache', async () => {
    const backend = new FakeBackend([issue('a', 'open')]);
    const p = provider(() => backend);
    let fired = 0;
    p.onDidChangeTreeData(() => fired++);
    await p.getChildren();
    assert.strictEqual(fired, 1, 'the first snapshot is a change');
    p.refresh();
    await sleep(40);
    assert.strictEqual(fired, 1, 'same output, no redraw');
    backend.result = [issue('a', 'open'), issue('b', 'open')];
    p.refresh();
    await sleep(40);
    assert.strictEqual(fired, 2);
    const [group] = await p.getChildren();
    assert.strictEqual(group.kind === 'group' && group.issues.length, 2);
    assert.strictEqual(backend.listCalls, 3, 'two refreshes, one read each; getChildren read nothing');
  });
});

suite('messageFor', () => {
  test('access-denied points at the Set Dolt Password command', () => {
    const text = messageFor(new BackendError('access-denied', 'Access denied for user'));
    assert.ok(text.includes('Beadweaver: Set Dolt Password'), text);
  });
});
