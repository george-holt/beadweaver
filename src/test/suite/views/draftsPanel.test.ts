import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DRAFTS_VIEW_TYPE, DraftsDeps, DraftsPanel } from '../../../views/draftsPanel';
import { renderDrafts } from '../../../views/draftsHtml';
import { pageStateScriptOf, runPageState } from './pageStateHarness';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

const bead = (id: string, labels: string[]): Issue => ({ id, title: `Title ${id}`, status: 'open', priority: 1, issueType: 'task', dependencies: [], labels });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `FakeIssueBackend` (bw-auda.2) seeded with `issues`, plus the `removed` log the approve tests assert against (bw-auda.6). */
function harness(issues: Issue[], over: Partial<DraftsDeps> = {}) {
  const removed: { id: string; label: string }[] = [];
  const errors: string[] = [];
  const changed = new vscode.EventEmitter<void>();
  class Backend extends FakeIssueBackend {
    async removeLabel(id: string, label: string) {
      removed.push({ id, label });
      await super.removeLabel(id, label);
    }
  }
  const backend = new Backend();
  for (const i of issues) {
    backend.seed(i);
  }
  const deps: DraftsDeps = { load: () => backend.list(), getBackend: () => backend, onChange: changed.event, showError: (m) => void errors.push(m), ...over };
  return { deps, removed, errors, changed };
}

suite('DraftsPanel', () => {
  teardown(() => DraftsPanel.current?.panel.dispose());

  test('opens in one editor tab; a second show reuses it', async () => {
    const h = harness([bead('bw-a', ['draft'])]);
    assert.strictEqual(DraftsPanel.show(h.deps), DraftsPanel.show(h.deps));
    await sleep(100);
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(DRAFTS_VIEW_TYPE));
    assert.strictEqual(tabs.length, 1);
  });

  test('renders only draft beads, each with Approve', async () => {
    const p = DraftsPanel.show(harness([bead('bw-a', ['draft']), bead('bw-b', [])]).deps);
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('data-approve="bw-a"'));
    assert.ok(!p.panel.webview.html.includes('bw-b'));
  });

  test('approve removes the draft label, reads it back, and the row disappears', async () => {
    const h = harness([bead('bw-a', ['draft', 'keep'])]);
    const p = DraftsPanel.show(h.deps);
    await sleep(50);
    await p.handleMessage({ type: 'approve', id: 'bw-a' });
    assert.deepStrictEqual(h.removed, [{ id: 'bw-a', label: 'draft' }]);
    assert.ok(!p.panel.webview.html.includes('data-approve="bw-a"'));
    assert.deepStrictEqual(h.errors, []);
  });

  test('an id that is not a currently shown draft is refused without touching the backend', async () => {
    const h = harness([bead('bw-a', ['draft']), bead('bw-b', [])]);
    const p = DraftsPanel.show(h.deps);
    await sleep(50);
    await p.handleMessage({ type: 'approve', id: 'bw-b' });
    await p.handleMessage({ type: 'approve', id: 42 });
    assert.deepStrictEqual(h.removed, []);
    assert.strictEqual(h.errors.length, 1);
  });

  test('a failing read renders a message instead of throwing', async () => {
    const p = DraftsPanel.show(harness([], { load: async () => { throw new Error('bd is gone'); } }).deps);
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('bd is gone'));
  });
});

suite('full-page views keep your place: Drafts', () => {
  teardown(() => DraftsPanel.current?.panel.dispose());

  test('a change event with identical data leaves webview.html unassigned; a real change still assigns', async () => {
    const h = harness([bead('bw-a', ['draft'])]);
    const p = DraftsPanel.show(h.deps);
    await sleep(80);
    let sets = 0;
    let html = p.panel.webview.html;
    Object.defineProperty(p.panel.webview, 'html', { configurable: true, get: () => html, set: (v: string) => ((html = v), sets++) });
    h.changed.fire();
    h.changed.fire();
    await sleep(80);
    assert.strictEqual(sets, 0, 'identical data does not reload the page');
    await h.deps.getBackend()!.updateText('bw-a', 'title', 'Retitled');
    h.changed.fire();
    await sleep(80);
    assert.strictEqual(sets, 1);
    assert.ok(html.includes('Retitled'));
  });

  test('the page includes the page-state script and restores a saved scroll and open-details set', () => {
    const script = pageStateScriptOf(renderDrafts([], 'n0nce'));
    assert.ok(script, 'page-state script present');
    const r = runPageState(script, { fields: {}, checked: [], open: [1], scroll: 90 }, [false, false]);
    assert.strictEqual(r.scrolledTo, 90);
    assert.deepStrictEqual(r.opened, [false, true]);
  });
});
