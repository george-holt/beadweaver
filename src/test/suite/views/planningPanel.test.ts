import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { PLANNING_VIEW_TYPE, PlanningPanel, PlanningPanelDeps } from '../../../views/planningPanel';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function settle(): Promise<void> {
  PlanningPanel.current?.panel.dispose();
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await sleep(50);
}

function harness(issues: Issue[] = syntheticIssues(), prefs: DispatchPrefs = PREFS) {
  const listeners: Array<() => void> = [];
  const store = new DispatchStore(
    { get: async () => issues, onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => prefs,
  );
  const executed: Array<{ command: string; args: unknown[] }> = [];
  const deps: PlanningPanelDeps = {
    store,
    extensionUri: vscode.Uri.file(__dirname),
    execute: async (command, ...args) => void executed.push({ command, args }),
  };
  return { store, deps, executed, change: () => listeners.forEach((l) => l()) };
}

async function opened(h = harness()) {
  await h.store.refresh();
  const panel = PlanningPanel.show(h.deps);
  await panel.handleMessage({ type: 'ready' });
  return { ...h, panel };
}

suite('PlanningPanel', () => {
  teardown(settle);

  test('opens in an editor tab; a second show reuses it', async () => {
    const h = harness();
    const a = PlanningPanel.show(h.deps);
    assert.strictEqual(PlanningPanel.show(h.deps), a);
    await sleep(100);
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(PLANNING_VIEW_TYPE));
    assert.strictEqual(tabs.length, 1);
  });

  test('its page is a nonce-guarded script from the extension, with no inline script or remote URL', async () => {
    const { panel } = await opened();
    const html = panel.panel.webview.html;
    const nonce = /script-src 'nonce-([0-9a-f]+)'/.exec(html)?.[1];
    assert.ok(nonce, html);
    assert.ok(html.includes(`<script nonce="${nonce}" src=`));
    assert.ok(!/<script(?![^>]* src=)/.test(html), 'no inline script');
  });

  test('after the page says it is ready, the full planning view is posted, every epic in the model', async () => {
    const { panel, store } = await opened();
    assert.strictEqual(panel.posted?.type, 'model');
    const model = store.planning!;
    assert.strictEqual(panel.posted.view.epics.length, model.epics.filter((e) => !e.closed).length);
  });

  test('Include closed toggled on the page shows closed epics too; toggled off hides them again', async () => {
    const { panel, store } = await opened();
    await panel.handleMessage({ type: 'setIncludeClosed', value: true });
    assert.strictEqual(panel.posted?.type, 'model');
    const all = store.planning!.epics.length;
    assert.strictEqual(panel.posted.view.epics.length, all);
    await panel.handleMessage({ type: 'setIncludeClosed', value: false });
    assert.ok(panel.posted.type === 'model' && panel.posted.view.epics.every((e) => !e.closed));
  });

  test('a sort change re-sorts the posted rows', async () => {
    const { panel } = await opened();
    await panel.handleMessage({ type: 'setSort', sort: 'percentDone' });
    assert.strictEqual(panel.posted?.type === 'model' && panel.posted.view.sort, 'percentDone');
  });

  test('malformed sort/includeClosed messages are ignored', async () => {
    const { panel } = await opened();
    for (const m of [{ type: 'setSort', sort: 'nope' }, { type: 'setIncludeClosed', value: 'yes' }, { type: 'setSort' }]) {
      await panel.handleMessage(m);
    }
    assert.strictEqual(panel.posted?.type === 'model' && panel.posted.view.sort, 'priority');
    assert.strictEqual(panel.posted?.type === 'model' && panel.posted.view.includeClosed, false);
  });

  test('clicking an epic focuses it in the store and opens Dispatch on the graph', async () => {
    const { panel, store, executed } = await opened();
    const id = store.planning!.epics.find((e) => !e.closed)!.id!;
    await panel.handleMessage({ type: 'openEpic', id });
    assert.strictEqual(store.focusEpicId, id);
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.showDispatchGraph', args: [] }]);
  });

  test('an id not in the last posted model is ignored', async () => {
    const { panel, store, executed } = await opened();
    await panel.handleMessage({ type: 'openEpic', id: 'bw-not-an-epic' });
    assert.strictEqual(store.focusEpicId, undefined);
    assert.deepStrictEqual(executed, []);
  });

  test('a change made elsewhere (another refresh) reaches the page', async () => {
    const { panel, store } = await opened();
    await store.refresh();
    assert.strictEqual(panel.posted?.type, 'model');
  });

  test('a failed read posts a message, not a model', async () => {
    const h = harness();
    h.store.error = new Error('bd is gone');
    h.store.model = undefined;
    const panel = PlanningPanel.show(h.deps);
    await panel.handleMessage({ type: 'ready' });
    assert.strictEqual(panel.posted?.type, 'message');
  });

  suite('tab and filters across a reload (bw-1wr.12)', () => {
    /** workspaceState as a reload sees it: outlives the panel and the store. */
    function memento(initial?: unknown) {
      let saved = initial;
      return { get: () => saved, set: (s: unknown) => void (saved = s) };
    }

    async function reopened(viewState: ReturnType<typeof memento>) {
      const h = harness();
      h.deps.viewState = viewState;
      await h.store.refresh();
      const panel = PlanningPanel.show(h.deps);
      const sent: unknown[] = [];
      const post = panel.panel.webview.postMessage.bind(panel.panel.webview);
      panel.panel.webview.postMessage = (m: unknown) => (sent.push(m), post(m));
      await panel.handleMessage({ type: 'ready' });
      return { ...h, panel, sent };
    }

    test('the tab, Include closed, the sort and the Goal-back target come back; the page gets its tab before the model', async () => {
      const viewState = memento();
      const h = harness();
      h.deps.viewState = viewState;
      const { panel, store } = await opened(h);
      const target = store.model!.items[0].id;
      await panel.handleMessage({ type: 'setTab', tab: 'goalback' });
      await panel.handleMessage({ type: 'setIncludeClosed', value: true });
      await panel.handleMessage({ type: 'setSort', sort: 'lastActivity' });
      await panel.handleMessage({ type: 'setGoalBackTarget', id: target });
      await settle();

      const after = await reopened(viewState);
      assert.deepStrictEqual(after.sent[0], { type: 'restoreView', tab: 'goalback' });
      assert.ok(after.panel.posted?.type === 'model');
      assert.strictEqual(after.panel.posted.view.includeClosed, true);
      assert.strictEqual(after.panel.posted.view.sort, 'lastActivity');
      assert.strictEqual(after.panel.posted.view.goalBack.selected?.target, target);
    });

    test('a Goal-back target gone since is dropped silently; the rest survives', async () => {
      const viewState = memento({ tab: 'goalback', includeClosed: true, sort: 'percentDone', goalBackTarget: 'bw-gone' });
      const after = await reopened(viewState);
      assert.ok(after.panel.posted?.type === 'model');
      assert.strictEqual(after.panel.posted.view.goalBack.selected, undefined);
      assert.strictEqual(after.panel.posted.view.sort, 'percentDone');
      assert.deepStrictEqual(viewState.get(), { tab: 'goalback', includeClosed: true, sort: 'percentDone' });
    });

    test('a tab the page does not offer is ignored', async () => {
      const viewState = memento();
      const h = harness();
      h.deps.viewState = viewState;
      const { panel } = await opened(h);
      await panel.handleMessage({ type: 'setTab', tab: 'board' });
      assert.strictEqual((viewState.get() as { tab: string }).tab, 'progress');
    });
  });
});
