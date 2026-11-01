import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { BeadContext, menuFor } from '../../../views/beadContext';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { renderDrafts } from '../../../views/draftsHtml';
import { renderIssuesList } from '../../../views/issuesListHtml';

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const allContexts = (html: string): BeadContext[] => [...html.matchAll(/data-vscode-context="([^"]*)"/g)].map((m) => JSON.parse(unescape(m[1])));
/** Every `data-vscode-context` the page carries, decoded -- the 'bead' sections (the bead panel's form has no other, since bw-yzwf.11 replaced the field-level context menu with one form). */
const contexts = (html: string): BeadContext[] => allContexts(html).filter((c): c is BeadContext => c.webviewSection === 'bead');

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

  test('issues list: a held bead\'s row carries the held flag and its menu offers Release hold, not Hold (bw-steg)', () => {
    const flagsOf = (id: string) => (id === 'bw-a' ? { held: true, session: 'sess-1' } : undefined);
    const html = renderIssuesList({ kind: 'issues', issues: [issue('bw-a'), issue('bw-b')] }, 'n0nce', Date.now(), () => 'ready', undefined, flagsOf);
    const [held, free] = ['bw-a', 'bw-b'].map((id) => contexts(html).find((c) => c.id === id)!);
    assert.strictEqual(held.beadHeld, true);
    assert.strictEqual(held.beadSession, true);
    assert.strictEqual(free.beadHeld, false);
    const offered = (c: BeadContext) => menuFor(c.beadState, c.beadSession, c.beadTerminal, c.beadManual, c.beadEpic, c.beadHeld).map((m) => m.command);
    assert.ok(offered(held).includes('beadweaver.releaseHoldBead'), 'Release hold offered on a held row');
    assert.ok(!offered(held).includes('beadweaver.holdBead'), 'Hold not offered on a held row');
    assert.ok(offered(free).includes('beadweaver.holdBead') && !offered(free).includes('beadweaver.releaseHoldBead'));
  });

  test('Drafts: every draft is tagged as a draft, whatever the lookup says', () => {
    const html = renderDrafts([{ id: 'bw-a', title: 'T', type: 'task' }, { id: 'bw-b', title: 'T', type: 'task' }], 'n0nce');
    assert.deepStrictEqual(contexts(html).map((c) => [c.id, c.beadState]), [['bw-a', 'draft'], ['bw-b', 'draft']]);
  });

  test("Bead panel: the header carries the bead's id and state; no other 'bead' section does", () => {
    const html = renderBeadPanel({ kind: 'bead', issue: issue('bw-b') }, undefined, stateOf);
    assert.deepStrictEqual(contexts(html).map((c) => [c.id, c.beadState]), [['bw-b', 'session-lost']]);
    assert.ok(/<header[^>]*data-vscode-context=[^>]*>\s*<h1>bw-b /.test(html), 'wraps the heading');
  });

  test('Bead panel: the header tags an epic with beadEpic; a task or bug carries it false (bw-acng, bw-suxd.1)', () => {
    const epicHtml = renderBeadPanel({ kind: 'bead', issue: issue('bw-b', { issueType: 'epic' }) }, undefined, stateOf);
    assert.strictEqual(contexts(epicHtml)[0].beadEpic, true);
    const taskHtml = renderBeadPanel({ kind: 'bead', issue: issue('bw-b') }, undefined, stateOf);
    assert.strictEqual(contexts(taskHtml)[0].beadEpic, false, 'false for a task');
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
