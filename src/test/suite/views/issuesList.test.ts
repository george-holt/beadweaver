import * as assert from 'assert';
import * as vm from 'vm';
import * as vscode from 'vscode';
import { BackendError, Issue } from '../../../backend/types';
import { renderIssuesList } from '../../../views/issuesListHtml';
import { pageStateScriptOf, runPageState } from './pageStateHarness';
import { ISSUES_LIST_VIEW_TYPE, IssuesListPanel } from '../../../views/issuesListPanel';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Polls until `done` holds: the tab model and the webview update asynchronously, at a slow runner's own pace (bw-skgz). */
async function until(what: string, done: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!done()) {
    assert.ok(Date.now() < deadline, `timed out after ${ms} ms waiting for ${what}`);
    await sleep(20);
  }
}
const tabsOf = (viewType: string) =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(viewType));
const listTabs = () => tabsOf(ISSUES_LIST_VIEW_TYPE);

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

  test('a row shows its user labels as chips and hides system labels (bw-mxvu)', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('bw-1', { labels: ['design-review', 'dispatch-running', 'hold', 'ui'] })] }, 'n0nce');
    assert.ok(html.includes('data-label="design-review"') && html.includes('data-label="ui"'));
    assert.ok(!html.includes('dispatch-running') && !html.includes('data-label="hold"'), 'system labels are not shown');
    assert.ok(html.includes('data-labels="[&quot;design-review&quot;,&quot;ui&quot;]"'), 'the row carries its labels for the filter');
  });

  test('free-text search covers label names (bw-mxvu)', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('bw-1', { labels: ['Design-Review'] })] }, 'n0nce');
    assert.ok(/data-text="[^"]*design-review/.test(html));
  });

  test('the toolbar lists each user label with its count and has a clear control (bw-mxvu)', () => {
    const html = renderIssuesList(
      { kind: 'issues', issues: [issue('bw-1', { labels: ['a', 'hold'] }), issue('bw-2', { labels: ['a', 'b'] })] },
      'n0nce',
    );
    assert.ok(html.includes('<option value="a">a (2)</option>') && html.includes('<option value="b">b (1)</option>'));
    assert.ok(!html.includes('<option value="hold">'), 'a system label is not offered');
    assert.ok(html.includes('label-clear'), 'the script draws a Clear control');
    assert.ok(html.includes('const initialLabels = undefined;'), 'no initial filter by default');
  });

  test('initial labels are embedded as data, escaped, and the script still parses (bw-mxvu)', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('bw-1')] }, 'n0nce', Date.now(), undefined, ['</script><b>', 'ui']);
    assert.ok(!html.includes('</script><b>'), 'no raw closing tag in the page');
    const script = html.match(/<script nonce="n0nce">([\s\S]*)<\/script>/)?.[1] ?? '';
    assert.doesNotThrow(() => new vm.Script(script));
    assert.ok(script.includes('const initialLabels = ["\\u003c/script>\\u003cb>","ui"];'));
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
    // The first list tab showing does not mean a second one is not still on its way. Tab changes arrive in the order
    // the panels were opened, so once a panel opened after both shows has its tab, every list tab has arrived.
    const marker = vscode.window.createWebviewPanel('beadweaver.test.marker', 'marker', vscode.ViewColumn.Active);
    try {
      await until('the marker tab', () => tabsOf('beadweaver.test.marker').length === 1);
      await until('the list tab', () => listTabs().length > 0);
      assert.strictEqual(listTabs().length, 1, 'exactly one list tab in the editor area');
    } finally {
      marker.dispose();
    }
  });

  test('a panel opened with labels renders them as the initial filter, once (bw-mxvu)', async () => {
    const changed = new vscode.EventEmitter<void>();
    let rows = [issue('bw-1', { labels: ['ui'] })];
    const p = IssuesListPanel.show(async () => rows, changed.event, undefined, ['ui']);
    await until('the initial filter', () => p.panel.webview.html.includes('const initialLabels = ["ui"];'));
    rows = [...rows, issue('bw-2')]; // an identical re-read is skipped (bw-mysd.5), so the data must change to redraw
    changed.fire();
    await until('the redraw', () => p.panel.webview.html.includes('bw-2'));
    assert.ok(p.panel.webview.html.includes('const initialLabels = undefined;'),'a later data change keeps the webview\'s own filter, not the initial one');
  });

  test('renders loaded issues into the webview', async () => {
    const changed = new vscode.EventEmitter<void>();
    const p = IssuesListPanel.show(async () => [issue('bw-7', { title: 'Seven' })], changed.event);
    await until('the loaded row', () => p.panel.webview.html.includes('bw-7'));
  });

  test('re-reads and re-renders when the change event fires', async () => {
    const changed = new vscode.EventEmitter<void>();
    let calls = 0;
    const p = IssuesListPanel.show(async () => [issue(`bw-${++calls}`)], changed.event);
    await until('the first read', () => p.panel.webview.html.includes('bw-1'));
    changed.fire();
    await until('the re-read', () => p.panel.webview.html.includes('bw-2'));
    assert.ok(!p.panel.webview.html.includes('bw-1<'), 'old row replaced');
  });

  test('a failing read renders a message instead of throwing', async () => {
    const changed = new vscode.EventEmitter<void>();
    const p = IssuesListPanel.show(async () => {
      throw new BackendError('no-workspace', 'x');
    }, changed.event);
    await until('the message', () => p.panel.webview.html.includes('No Beads workspace'));
  });

  test('disposing the tab clears current and stops listening', async () => {
    const changed = new vscode.EventEmitter<void>();
    let calls = 0;
    const p = IssuesListPanel.show(async () => (calls++, []), changed.event);
    await until('the first read', () => calls === 1);
    p.panel.dispose();
    assert.strictEqual(IssuesListPanel.current, undefined);
    const before = calls;
    changed.fire();
    await sleep(50);
    assert.strictEqual(calls, before);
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
    assert.ok(/<tr data-id="bw-9" data-status="blocked" data-labels="\[\]" data-text="bw-9 hello world"/.test(html), html);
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

suite('full-page views keep your place: All Issues', () => {
  teardown(() => {
    IssuesListPanel.current?.panel.dispose();
  });

  test('a change event with identical data leaves webview.html unassigned; a real change still assigns', async () => {
    const changed = new vscode.EventEmitter<void>();
    let title = 'Same';
    const p = IssuesListPanel.show(async () => [issue('bw-1', { title })], changed.event);
    await until('the first draw', () => p.panel.webview.html.includes('Same'));
    let sets = 0;
    let html = p.panel.webview.html;
    Object.defineProperty(p.panel.webview, 'html', { configurable: true, get: () => html, set: (v: string) => ((html = v), sets++) });
    changed.fire();
    changed.fire();
    await sleep(80);
    assert.strictEqual(sets, 0, 'identical data does not reload the page');
    title = 'Different';
    changed.fire();
    await until('the redraw', () => sets > 0);
    assert.strictEqual(sets, 1);
    assert.ok(html.includes('Different'));
  });

  test('the page includes the page-state script and restores a saved scroll and focused search caret', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('a')] }, 'n0nce');
    const script = pageStateScriptOf(html);
    assert.ok(script, 'page-state script present');
    assert.doesNotThrow(() => new vm.Script(html.slice(html.indexOf('<script nonce="n0nce">') + 22, html.lastIndexOf('</script>'))));
    const r = runPageState(script, { fields: {}, checked: [], open: [], scroll: 240, focus: { id: 'search', start: 2, end: 3 } }, [], true);
    assert.strictEqual(r.scrolledTo, 240);
    assert.strictEqual(r.focused, 'search');
    assert.deepStrictEqual(r.selection, [2, 3]);
  });

  test('the status filters opt out of page-state checkbox restore, which would tick them all alike', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('a')] }, 'n0nce');
    assert.ok(html.includes('<input type="checkbox" data-own-state data-status-filter="open"'));
  });
});
