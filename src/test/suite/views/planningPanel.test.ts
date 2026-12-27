import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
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

suite('cockpit pages post only changes (bw-mysd.2): Planning panel', () => {
  teardown(settle);

  test('an unchanged view is not posted again; a failed read keeps the last view, marked stale', async () => {
    const { panel, store } = await opened();
    const first = panel.posted;
    assert.strictEqual(first?.type, 'model');
    const fire = () => (store as unknown as { fire(): void }).fire();
    fire();
    assert.strictEqual(panel.posted, first);
    store.model = undefined;
    store.planning = undefined;
    store.error = new Error('bd is gone');
    fire();
    assert.ok(panel.posted?.type === 'model' && panel.posted.stale !== undefined, `posted ${panel.posted?.type}`);
    assert.deepStrictEqual(panel.posted.view, first.view);
  });
});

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
    assert.ok(!/<script(?![^>]* src=)/.test(html), `no inline script: ${JSON.stringify(/<script(?![^>]* src=)[^]{0,100}/.exec(html)?.[0])}`);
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

  // bw-tjpj: the host owns the direction; the page only names the button clicked.
  const sortOf = (panel: PlanningPanel) => {
    assert.ok(panel.posted?.type === 'model');
    return [panel.posted.view.sort, panel.posted.view.sortDirection];
  };

  test('choosing the active sort again reverses its order, and a third time restores it', async () => {
    const { panel } = await opened();
    const ids = () => (panel.posted?.type === 'model' ? panel.posted.view.ids : []);
    await panel.handleMessage({ type: 'setSort', sort: 'percentDone' });
    const first = ids();
    await panel.handleMessage({ type: 'setSort', sort: 'percentDone' });
    assert.deepStrictEqual(sortOf(panel), ['percentDone', 'asc']);
    assert.notDeepStrictEqual(ids(), first);
    await panel.handleMessage({ type: 'setSort', sort: 'percentDone' });
    assert.deepStrictEqual(sortOf(panel), ['percentDone', 'desc']);
    assert.deepStrictEqual(ids(), first);
  });

  test('choosing a different sort starts in its default direction, whatever the last one was', async () => {
    const { panel } = await opened();
    await panel.handleMessage({ type: 'setSort', sort: 'priority' });
    assert.deepStrictEqual(sortOf(panel), ['priority', 'desc']);
    await panel.handleMessage({ type: 'setSort', sort: 'lastActivity' });
    assert.deepStrictEqual(sortOf(panel), ['lastActivity', 'desc']);
    await panel.handleMessage({ type: 'setSort', sort: 'priority' });
    assert.deepStrictEqual(sortOf(panel), ['priority', 'asc']);
  });

  test('a direction sent by the page is ignored, valid-looking or not', async () => {
    const { panel } = await opened();
    await panel.handleMessage({ type: 'setSort', sort: 'percentDone', direction: 'sideways' });
    assert.deepStrictEqual(sortOf(panel), ['percentDone', 'desc']);
    await panel.handleMessage({ type: 'setSort', sort: 'lastActivity', direction: 'asc' });
    assert.deepStrictEqual(sortOf(panel), ['lastActivity', 'desc']);
    await panel.handleMessage({ type: 'setSort', sort: 'nope', direction: 'asc' });
    assert.deepStrictEqual(sortOf(panel), ['lastActivity', 'desc']);
  });

  test('malformed sort/includeClosed messages are ignored', async () => {
    const { panel } = await opened();
    for (const m of [{ type: 'setSort', sort: 'nope' }, { type: 'setIncludeClosed', value: 'yes' }, { type: 'setSort' }]) {
      await panel.handleMessage(m);
    }
    assert.strictEqual(panel.posted?.type === 'model' && panel.posted.view.sort, 'priority');
    assert.strictEqual(panel.posted?.type === 'model' && panel.posted.view.includeClosed, false);
  });

  test('clicking an epic opens Dispatch on the graph, which keeps showing every epic (bw-dmsk)', async () => {
    const { panel, store, executed } = await opened();
    const id = store.planning!.epics.find((e) => !e.closed)!.id!;
    await panel.handleMessage({ type: 'openEpic', id });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.showDispatchGraph', args: [] }]);
    assert.ok(buildDispatchView(store.model!, store.selectedBeadId).lanes.lanes.length > 1, 'more than one epic lane is drawn');
  });

  test('an id not in the last posted model is ignored', async () => {
    const { panel, executed } = await opened();
    await panel.handleMessage({ type: 'openEpic', id: 'bw-not-an-epic' });
    assert.deepStrictEqual(executed, []);
  });

  test('a change made elsewhere (another refresh) reaches the page', async () => {
    const { panel, store } = await opened();
    await store.refresh();
    assert.strictEqual(panel.posted?.type, 'model');
  });

  suite('the Board tab (bw-1wr.3)', () => {
    const board = (panel: PlanningPanel) => {
      assert.ok(panel.posted?.type === 'model');
      return panel.posted.view.board;
    };

    test('clicking a card opens the bead panel for it; an id not on the board is ignored', async () => {
      const { panel, executed } = await opened();
      const id = board(panel).ids[0];
      await panel.handleMessage({ type: 'openBead', id });
      await panel.handleMessage({ type: 'openBead', id: 'bw-not-on-board' });
      assert.deepStrictEqual(executed, [{ command: 'beadweaver.openBead', args: [id] }]);
    });

    test('a filter from the page is applied; one it does not offer is ignored', async () => {
      const { panel, store } = await opened();
      const type = board(panel).typeOptions[0];
      await panel.handleMessage({ type: 'setBoardFilter', filter: { epic: 'all', type } });
      assert.deepStrictEqual(board(panel).filter, { epic: 'all', type });
      assert.deepStrictEqual([...board(panel).ids].sort(), store.model!.items.filter((i) => i.issueType === type).map((i) => i.id).sort());
      await panel.handleMessage({ type: 'setBoardFilter', filter: { epic: 'bw-nope', type: 'all' } });
      assert.deepStrictEqual(board(panel).filter, { epic: 'all', type });
    });

    test('a snapshot change reaches the board without a reload', async () => {
      const issues = syntheticIssues();
      const h = harness(issues);
      const { panel } = await opened(h);
      const before = board(panel).ids.length;
      issues.push({ id: 'bw-newly', title: 'Newly added', status: 'open', priority: 1, issueType: 'task', acceptanceCriteria: 'x', dependencies: [] } as Issue);
      h.change();
      await sleep(200);
      assert.ok(board(panel).ids.includes('bw-newly'), 'the new bead is on the board');
      assert.strictEqual(board(panel).ids.length, before + 1);
    });

    test('the board filters come back after a reload', async () => {
      let saved: unknown;
      const viewState = { get: () => saved, set: (s: unknown) => void (saved = s) };
      const h = harness();
      h.deps.viewState = viewState;
      const { panel } = await opened(h);
      const type = board(panel).typeOptions[0];
      await panel.handleMessage({ type: 'setTab', tab: 'board' });
      await panel.handleMessage({ type: 'setBoardFilter', filter: { epic: 'all', type } });
      await settle();
      const again = harness();
      again.deps.viewState = viewState;
      const after = await opened(again);
      assert.deepStrictEqual(board(after.panel).filter, { epic: 'all', type });
      assert.strictEqual((saved as { tab: string }).tab, 'board');
    });
  });

  suite('the Options tab (bw-1wr.18)', () => {
    const options = (panel: PlanningPanel) => {
      assert.ok(panel.posted?.type === 'model');
      return panel.posted.view.options;
    };

    test('planning panel: Sling from a card posts the existing launchBead command; an id not on a card is ignored', async () => {
      const { panel, executed } = await opened();
      const id = options(panel).ids[0];
      assert.ok(id, 'premise: the fixture has an eligible bead');
      await panel.handleMessage({ type: 'sling', id });
      await panel.handleMessage({ type: 'sling', id: 'bw-not-a-card' });
      assert.deepStrictEqual(executed, [{ command: 'beadweaver.launchBead', args: [{ id, beadState: 'ready' }] }]);
    });

    test('planning panel: the cards are the model\'s eligible beads in queue order', async () => {
      const { panel, store } = await opened();
      const ready = store.model!.items.filter((i) => i.state === 'ready').sort((a, b) => a.rank!.epic - b.rank!.epic);
      assert.deepStrictEqual(options(panel).ids, ready.slice(0, options(panel).ids.length).map((i) => i.id));
    });

    test('planning panel: clicking a card opens the bead; the Options tab is kept across a reload', async () => {
      let saved: unknown;
      const h = harness();
      h.deps.viewState = { get: () => saved, set: (s: unknown) => void (saved = s) };
      const { panel, executed } = await opened(h);
      const id = options(panel).ids[0];
      await panel.handleMessage({ type: 'openBead', id });
      assert.deepStrictEqual(executed, [{ command: 'beadweaver.openBead', args: [id] }]);
      await panel.handleMessage({ type: 'setTab', tab: 'options' });
      assert.strictEqual((saved as { tab: string }).tab, 'options');
    });
  });

  suite('the Lanes tab (bw-1wr.4)', () => {
    const lanes = (panel: PlanningPanel) => {
      assert.ok(panel.posted?.type === 'model');
      return panel.posted.view.lanes;
    };

    test('every open work item is on the lanes, with the lanes in epic order', async () => {
      const { panel, store } = await opened();
      assert.deepStrictEqual([...lanes(panel).ids].sort(), store.model!.items.map((i) => i.id).sort());
      const epicLanes = lanes(panel).lanes.map((l) => l.id).filter((id) => id !== 'none');
      const order = store.model!.epics.map((e) => e.id);
      assert.deepStrictEqual(epicLanes, order.filter((id) => epicLanes.includes(id)));
    });

    test('selecting a card makes it the shared selection and reveals it in the trees; the lanes then mark it', async () => {
      const revealed: string[] = [];
      const h = harness();
      h.deps.reveal = async (id) => (revealed.push(id), true);
      const { panel, store } = await opened(h);
      const id = lanes(panel).ids[1];
      await panel.handleMessage({ type: 'select', id });
      assert.strictEqual(store.selectedBeadId, id);
      assert.deepStrictEqual(revealed, [id]);
      assert.strictEqual(lanes(panel).selected, id);
    });

    test('a selection made elsewhere reaches the lanes', async () => {
      const { panel, store } = await opened();
      const id = lanes(panel).ids[0];
      store.select(id);
      assert.strictEqual(lanes(panel).selected, id);
    });

    test('an id not on the lanes is ignored', async () => {
      const { panel, store } = await opened();
      await panel.handleMessage({ type: 'select', id: 'bw-not-on-lanes' });
      assert.strictEqual(store.selectedBeadId, undefined);
    });

    test('the Lanes tab is one the host keeps across a reload', async () => {
      let saved: unknown;
      const h = harness();
      h.deps.viewState = { get: () => saved, set: (s: unknown) => void (saved = s) };
      const { panel } = await opened(h);
      await panel.handleMessage({ type: 'setTab', tab: 'lanes' });
      assert.strictEqual((saved as { tab: string }).tab, 'lanes');
    });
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

    test('a reversed sort comes back reversed, and reversing it again saves the default', async () => {
      const viewState = memento();
      const h = harness();
      h.deps.viewState = viewState;
      const { panel } = await opened(h);
      await panel.handleMessage({ type: 'setSort', sort: 'percentDone' });
      await panel.handleMessage({ type: 'setSort', sort: 'percentDone' });
      assert.strictEqual((viewState.get() as { sortReversed?: unknown }).sortReversed, true);
      await settle();

      const after = await reopened(viewState);
      assert.ok(after.panel.posted?.type === 'model');
      assert.strictEqual(after.panel.posted.view.sortDirection, 'asc');
      await after.panel.handleMessage({ type: 'setSort', sort: 'percentDone' });
      assert.strictEqual((viewState.get() as { sortReversed?: unknown }).sortReversed, undefined);
    });

    test('a state saved before there was a direction restores in the default order', async () => {
      const after = await reopened(memento({ tab: 'progress', includeClosed: false, sort: 'lastActivity' }));
      assert.ok(after.panel.posted?.type === 'model');
      assert.strictEqual(after.panel.posted.view.sortDirection, 'desc');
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
      await panel.handleMessage({ type: 'setTab', tab: 'nope' });
      assert.strictEqual((viewState.get() as { tab: string }).tab, 'progress');
    });
  });
});
