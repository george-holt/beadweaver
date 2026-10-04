import * as assert from 'assert';
import * as vm from 'vm';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { IssuesTreeProvider } from '../../../views/issuesTree';
import { renderIssuesList } from '../../../views/issuesListHtml';
import { ISSUES_LIST_VIEW_TYPE, IssuesListPanel } from '../../../views/issuesListPanel';
import { BackendError } from '../../../backend/types';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const listTabs = () =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(ISSUES_LIST_VIEW_TYPE));

suite('renderIssuesList', () => {
  test('one row per issue with id, title, status, priority, type, assignee', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('bw-1', { assignee: 'Ann', priority: 1, status: 'in_progress', issueType: 'bug' })] }, 'n0nce');
    for (const want of ['bw-1', 'Title bw-1', 'in_progress', 'P1', 'bug', 'Ann']) {
      assert.ok(html.includes(want), `html contains ${want}`);
    }
    assert.strictEqual(html.match(/<tr data-id=/g)?.length, 1);
  });

  test('issue text is HTML-escaped', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('bw-1', { title: '<img src=x onerror=alert(1)> & "q"' })] }, 'n0nce');
    assert.ok(!html.includes('<img src=x'), 'raw tag must not appear');
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;'));
  });

  test('CSP allows only nonce-tagged script; no remote sources', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [] }, 'abc123');
    assert.ok(/Content-Security-Policy/.test(html));
    assert.ok(html.includes(`script-src 'nonce-abc123'`));
    assert.ok(html.includes(`<script nonce="abc123">`));
    assert.ok(!/https?:\/\//.test(html), 'no remote URLs');
  });

  test('message state shows the text and no table', () => {
    const html = renderIssuesList({ kind: 'message', text: 'No <b>workspace</b>' }, 'n');
    assert.ok(html.includes('No &lt;b&gt;workspace&lt;/b&gt;'));
    assert.ok(!html.includes('<table'));
  });
});

suite('IssuesListPanel', () => {
  teardown(() => {
    IssuesListPanel.current?.panel.dispose();
  });

  test('opens in an editor group, and a second show reuses the same tab', async () => {
    const changed = new vscode.EventEmitter<void>();
    const load = async () => [issue('bw-1')];
    const a = IssuesListPanel.show(load, changed.event);
    const b = IssuesListPanel.show(load, changed.event);
    assert.strictEqual(a, b);
    await sleep(100); // the tab model updates asynchronously
    assert.strictEqual(listTabs().length, 1, 'exactly one list tab in the editor area');
  });

  test('renders loaded issues into the webview', async () => {
    const changed = new vscode.EventEmitter<void>();
    const p = IssuesListPanel.show(async () => [issue('bw-7', { title: 'Seven' })], changed.event);
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('bw-7'));
  });

  test('re-reads and re-renders when the change event fires', async () => {
    const changed = new vscode.EventEmitter<void>();
    let calls = 0;
    const p = IssuesListPanel.show(async () => [issue(`bw-${++calls}`)], changed.event);
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('bw-1'));
    changed.fire();
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('bw-2'));
    assert.ok(!p.panel.webview.html.includes('bw-1<'), 'old row replaced');
  });

  test('a failing read renders a message instead of throwing', async () => {
    const changed = new vscode.EventEmitter<void>();
    const p = IssuesListPanel.show(async () => {
      throw new BackendError('no-workspace', 'x');
    }, changed.event);
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('No Beads workspace'));
  });

  test('disposing the tab clears current and stops listening', async () => {
    const changed = new vscode.EventEmitter<void>();
    let calls = 0;
    const p = IssuesListPanel.show(async () => (calls++, []), changed.event);
    await sleep(50);
    p.panel.dispose();
    assert.strictEqual(IssuesListPanel.current, undefined);
    const before = calls;
    changed.fire();
    await sleep(50);
    assert.strictEqual(calls, before);
  });
});

suite('IssuesTreeProvider.load', () => {
  test('load() returns issues and its footprint is ignored by requestRefresh (shared with the list panel)', async () => {
    const backend = { list: async () => [issue('a')], show: async () => issue('a'), ready: async () => [],
      addLabel: async () => {}, removeLabel: async () => {}, setMetadata: async () => {}, setStatus: async () => {}, appendNotes: async () => {}, close: async () => {} };
    const p = new IssuesTreeProvider(() => backend, { debounceMs: 20, quietMs: 150 });
    let fired = 0;
    p.onDidChangeTreeData(() => fired++);
    assert.deepStrictEqual((await p.load()).map((i) => i.id), ['a']);
    p.requestRefresh();
    await sleep(80);
    assert.strictEqual(fired, 0);
  });

  test('load() with no backend throws a no-workspace BackendError', async () => {
    const p = new IssuesTreeProvider(() => undefined);
    await assert.rejects(p.load(), (e: BackendError) => e.kind === 'no-workspace');
  });
});

suite('renderIssuesList: session-manager features', () => {
  const NOW = Date.parse('2026-10-02T12:00:00Z');
  const render = (issues: Issue[]) => renderIssuesList({ kind: 'issues', issues }, 'n0nce', NOW);

  test('each row has a status dot class and a relative age', () => {
    const html = render([issue('bw-1', { status: 'in_progress', updatedAt: new Date(NOW - 3 * 3600_000).toISOString() })]);
    assert.ok(html.includes('class="dot s-in_progress"'), 'dot per status');
    assert.ok(html.includes('>3h<'), 'age text');
  });

  test('toolbar has a search box, an Active toggle and a checkbox only for statuses present', () => {
    const html = render([issue('a', { status: 'open' }), issue('b', { status: 'blocked' })]);
    assert.ok(html.includes('id="search"'));
    assert.ok(html.includes('id="active"'));
    assert.ok(html.includes('data-status-filter="open"') && html.includes('data-status-filter="blocked"'));
    assert.ok(!html.includes('data-status-filter="closed"'));
  });

  test('a bead claimed by a Claude session gets an agent badge carrying the escaped session id; others do not', () => {
    const html = render([
      issue('claimed', { status: 'in_progress', metadata: { claude_session_id: 'sess"<1>' } }),
      issue('plain'),
      issue('done', { status: 'closed', metadata: { claude_session_id: 'old' } }),
    ]);
    assert.strictEqual(html.match(/class="agent"/g)?.length, 1);
    assert.ok(html.includes('sess&quot;&lt;1&gt;'));
    assert.ok(!html.includes('sess"<1>'));
  });

  test('rows carry the data the filter script needs', () => {
    const html = render([issue('bw-9', { title: 'Hello World', status: 'blocked' })]);
    assert.ok(/<tr data-id="bw-9" data-status="blocked" data-text="bw-9 hello world"/.test(html), html);
  });

  test('the embedded script is valid JavaScript and carries the shared model functions', () => {
    const html = render([issue('a')]);
    const script = /<script nonce="n0nce">([\s\S]*)<\/script>/.exec(html)![1];
    assert.doesNotThrow(() => new vm.Script(script));
    for (const fn of ['relativeAge', 'rowVisible', 'isActiveStatus']) {
      assert.ok(script.includes(`function ${fn}`), `${fn} injected`);
    }
  });
});
