import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { BeadContext } from '../../../views/beadContext';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { renderDrafts } from '../../../views/draftsHtml';
import { renderInbox } from '../../../views/inboxHtml';
import { buildInbox } from '../../../views/inboxModel';
import { renderIssuesList } from '../../../views/issuesListHtml';

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** Every `data-vscode-context` the page carries, decoded. */
const contexts = (html: string): BeadContext[] => [...html.matchAll(/data-vscode-context="([^"]*)"/g)].map((m) => JSON.parse(unescape(m[1])));

const issue = (id: string, over: Partial<Issue> = {}): Issue => ({ id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over });
const STATES: Record<string, string> = { 'bw-a': 'ready', 'bw-b': 'session-lost' };
const stateOf = (id: string) => STATES[id];

suite('webview/context: server-rendered pages tag each bead with its id and state', () => {
  test('Issues list: one tagged row per issue; a bead the dispatcher does not track carries an empty state', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('bw-a'), issue('bw-b'), issue('bw-z', { status: 'closed' })] }, 'n0nce', Date.now(), stateOf);
    assert.deepStrictEqual(
      contexts(html).map((c) => [c.id, c.beadState]).sort(),
      [['bw-a', 'ready'], ['bw-b', 'session-lost'], ['bw-z', '']],
    );
    assert.strictEqual(html.match(/<tr data-id=/g)?.length, 3);
    assert.ok(/<tr data-id="bw-a"[^>]*data-vscode-context=/.test(html), 'the attribute is on the row');
  });

  test('Issues list: with no state lookup the rows are still tagged, with an empty state', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('bw-a')] }, 'n0nce');
    assert.deepStrictEqual(contexts(html).map((c) => [c.id, c.beadState]), [['bw-a', '']]);
  });

  test('Inbox: every item in every category is tagged, with the state the lookup gives', () => {
    const beads = [
      issue('bw-a', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { question: 'Which?' } }),
      issue('bw-b', { status: 'in_progress', labels: ['dispatch-needs-merge'], metadata: { git_branch: 'bead/bw-b' } }),
    ];
    const html = renderInbox(buildInbox(beads), 'n0nce', [], stateOf);
    assert.deepStrictEqual(contexts(html).map((c) => [c.id, c.beadState]).sort(), [['bw-a', 'ready'], ['bw-b', 'session-lost']]);
  });

  test('Inbox: the static (script-free) page is tagged too', () => {
    const html = renderInbox(buildInbox([issue('bw-a', { status: 'in_progress', labels: ['dispatch-failed'] })]), undefined, [], stateOf);
    assert.deepStrictEqual(contexts(html).map((c) => c.id), ['bw-a']);
  });

  test('Drafts: every draft is tagged as a draft, whatever the lookup says', () => {
    const html = renderDrafts([{ id: 'bw-a', title: 'T', type: 'task' }, { id: 'bw-b', title: 'T', type: 'task' }], 'n0nce');
    assert.deepStrictEqual(contexts(html).map((c) => [c.id, c.beadState]), [['bw-a', 'draft'], ['bw-b', 'draft']]);
  });

  test("Bead panel: the header carries the bead's id and state; the rest of the page does not", () => {
    const html = renderBeadPanel({ kind: 'bead', issue: issue('bw-b') }, undefined, stateOf);
    assert.deepStrictEqual(contexts(html).map((c) => [c.id, c.beadState]), [['bw-b', 'session-lost']]);
    assert.ok(/<header[^>]*data-vscode-context=[^>]*>\s*<h1>bw-b /.test(html), 'wraps the heading');
  });

  test('Bead panel: a message page has no bead to tag', () => {
    assert.deepStrictEqual(contexts(renderBeadPanel({ kind: 'message', text: 'No folder is open' }, undefined, stateOf)), []);
  });

  test('a hostile id cannot break out of the attribute', () => {
    const html = renderIssuesList({ kind: 'issues', issues: [issue('x"><img src=x onerror=alert(1)>')] }, 'n0nce');
    assert.ok(!html.includes('<img src=x'), 'no raw tag');
    assert.strictEqual(contexts(html)[0].id, 'x"><img src=x onerror=alert(1)>');
  });

  test('no page posts a message for the menu: the new attributes add no script', () => {
    const html = renderBeadPanel({ kind: 'bead', issue: issue('bw-a') }, undefined, stateOf);
    assert.ok(!/<script/.test(html) && !html.includes('postMessage'));
  });
});
