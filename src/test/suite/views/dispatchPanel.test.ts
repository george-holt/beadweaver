import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { DispatchActions } from '../../../dispatch/actions';
import { DispatchStore } from '../../../dispatch/store';
import { FakeIssueBackend } from '../../fakes/fakeBackend';
import { DISPATCH_VIEW_TYPE, DispatchPanel, DispatchPanelDeps } from '../../../views/dispatchPanel';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';
import { settledAt } from '../waitFor';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Leave no tab behind: the next suite that opens a panel counts editor tabs, and a tab still closing makes it flaky. */
async function settle(): Promise<void> {
  DispatchPanel.current?.panel.dispose();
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
  const revealed: string[] = [];
  const reordered: Array<{ id: string; before?: string; after?: string }> = [];
  let lastLook: number | undefined;
  const deps: DispatchPanelDeps = {
    store,
    extensionUri: vscode.Uri.file(__dirname),
    execute: async (command, ...args) => void executed.push({ command, args }),
    reveal: async (id) => (revealed.push(id), true),
    reorder: async (id, before, after) => (reordered.push({ id, before, after }), { ok: true }),
    lastLookAt: { get: () => lastLook, set: (ms) => (lastLook = ms) },
  };
  return { store, deps, executed, revealed, reordered, change: () => listeners.forEach((l) => l()) };
}

/** A function boundary, so TS does not carry the literal narrowing from this clear into the caller's later read. */
function clearPosted(panel: DispatchPanel): void {
  panel.posted = undefined;
}

async function opened(h = harness()) {
  await h.store.refresh();
  const panel = DispatchPanel.show(h.deps);
  await panel.handleMessage({ type: 'ready' });
  return { ...h, panel };
}

suite('DispatchPanel', () => {
  teardown(settle);

  test('opens in an editor tab; a second show reuses it', async () => {
    const h = harness();
    const a = DispatchPanel.show(h.deps);
    assert.strictEqual(DispatchPanel.show(h.deps), a);
    const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(DISPATCH_VIEW_TYPE));
    assert.strictEqual(await settledAt(() => tabs().length, 1), 1);
  });

  test('iconPath is {light, dark} with the 16 px colour SVGs', () => {
    const { deps } = harness();
    const panel = DispatchPanel.show(deps);
    const iconPath = panel.panel.iconPath as { light: vscode.Uri; dark: vscode.Uri };
    assert.ok(iconPath.light.fsPath.endsWith(path.join('resources', 'logo', 'beadweaver-16-color-light.svg')));
    assert.ok(iconPath.dark.fsPath.endsWith(path.join('resources', 'logo', 'beadweaver-16-color-dark.svg')));
  });

  test('its page is a nonce-guarded script from the extension, with no inline script or remote URL', async () => {
    const { panel } = await opened();
    const html = panel.panel.webview.html;
    const nonce = /script-src 'nonce-([0-9a-f]+)'/.exec(html)?.[1];
    assert.ok(nonce, html);
    assert.ok(html.includes(`<script nonce="${nonce}" src=`));
    assert.ok(!/<script(?![^>]* src=)/.test(html), 'no inline script');
    assert.ok(!/https?:\/\/(?!file)/.test(html.replace(/https:\/\/[^"']*vscode-cdn[^"']*/g, '')), 'no remote URLs');
  });

  test('after the page says it is ready, the full view model is posted', async () => {
    const { panel, store } = await opened();
    assert.strictEqual(panel.posted?.type, 'model');
    assert.strictEqual(panel.posted.view.bar.eligible, store.model!.ledger.byState.ready);
  });

  test('a message naming an id that was not in the last posted model is ignored', async () => {
    const { panel, store, executed, revealed } = await opened();
    await panel.handleMessage({ type: 'select', id: 'bw-not-in-the-model' });
    await panel.handleMessage({ type: 'select', id: 'bw-done' }); // closed: real, but not posted
    await panel.handleMessage({ type: 'action', kind: 'sling', id: 'bw-not-in-the-model' });
    assert.strictEqual(store.selectedBeadId, undefined);
    assert.deepStrictEqual(executed, []);
    assert.deepStrictEqual(revealed, []);
  });

  test('AC4 (bw-estf): with verb logging on, verb messages are logged as received, with their shape and whether the id was posted; off logs nothing', async () => {
    const h = harness();
    const lines: string[] = [];
    let on = true;
    h.deps.verbLog = { enabled: () => on, write: (l) => void lines.push(l) };
    const { panel } = await opened(h);
    await panel.handleMessage({ type: 'sling', id: 'bw-r1', title: 'SECRET' });
    await panel.handleMessage({ type: 'action', kind: 'sling', id: 'bw-not-in-the-model' });
    await panel.handleMessage({ type: 'cardAction', kind: 'stop' }); // the id was lost on the way
    await panel.handleMessage({ type: 'ready' }); // not a verb
    assert.strictEqual(lines.length, 3, lines.join('\n'));
    assert.ok(lines[0].includes('type=sling') && lines[0].includes('id=bw-r1') && lines[0].includes('id=in-posted-model'), lines[0]);
    assert.ok(!lines.join('\n').includes('SECRET'), 'AC5');
    assert.ok(lines[1].includes('kind=sling') && lines[1].includes('NOT-in-posted-model'), lines[1]);
    assert.ok(lines[2].includes('keys=[type,kind]') && lines[2].includes('no-id-or-no-model'), lines[2]);
    on = false;
    await panel.handleMessage({ type: 'sling', id: 'bw-r1' });
    assert.strictEqual(lines.length, 3, 'off: nothing new');
  });

  test('malformed messages are ignored', async () => {
    const { panel, store, executed } = await opened();
    for (const m of [undefined, null, 'select', 5, {}, { type: 'select' }, { type: 'select', id: 7 }, { type: 'action', id: 'bw-r1' }, { type: 'action', kind: 'rm -rf', id: 'bw-r1' }]) {
      await panel.handleMessage(m);
    }
    assert.strictEqual(store.selectedBeadId, undefined);
    assert.deepStrictEqual(executed, []);
  });

  test('a pending ask reaches the Now tab\'s Waiting on you, and the page re-renders when one arrives or is answered (bw-wcyn)', async () => {
    const h = harness();
    let pending: PendingAsk[] = [];
    const askListeners: Array<() => void> = [];
    let unsubscribed = 0;
    h.deps.asks = {
      pending: () => pending,
      onDidChange: (cb) => (askListeners.push(cb), () => void unsubscribed++),
    };
    const { panel } = await opened(h);
    const askRows = () => (panel.posted?.type === 'model' ? panel.posted.view.nowView.needsYou.filter((c) => 'ask' in c) : undefined);
    assert.deepStrictEqual(askRows(), []);
    pending = [{ beadId: 'bw-r1', sessionId: 's1', toolUseId: 'tu-1', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which way?' }] } }];
    askListeners.forEach((l) => l());
    assert.deepStrictEqual(askRows()?.map((c) => c.id), ['bw-r1']);
    pending = [];
    askListeners.forEach((l) => l());
    assert.deepStrictEqual(askRows(), []);
    panel.panel.dispose();
    assert.strictEqual(unsubscribed, 1, 'the ask subscription ends with the panel');
  });

  test('selecting a posted bead selects it in the store and the trees', async () => {
    const { panel, store, revealed } = await opened();
    await panel.handleMessage({ type: 'select', id: 'bw-r1' });
    assert.strictEqual(store.selectedBeadId, 'bw-r1');
    assert.deepStrictEqual(revealed, ['bw-r1']);
  });

  test('a selection made elsewhere (a tree) reaches the page', async () => {
    const { panel, store } = await opened();
    store.select('bw-noac');
    assert.strictEqual(panel.posted?.type === 'model' && panel.posted.view.selected?.id, 'bw-noac');
  });

  test('an action is run only for the selected bead and only if the column offered it', async () => {
    const { panel, store, executed } = await opened();
    await panel.handleMessage({ type: 'action', kind: 'sling', id: 'bw-r1' }); // nothing selected yet
    assert.deepStrictEqual(executed, []);
    store.select('bw-r1');
    await panel.handleMessage({ type: 'action', kind: 'setAside', id: 'bw-r1' }); // not offered for an eligible bead
    await panel.handleMessage({ type: 'action', kind: 'sling', id: 'bw-r2' }); // offered, but not for this bead
    assert.deepStrictEqual(executed, []);
    await panel.handleMessage({ type: 'action', kind: 'sling', id: 'bw-r1' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.launchBead', args: ['bw-r1'] }]);
  });

  test('each action kind runs the command that does it', async () => {
    const { panel, store, executed } = await opened();
    const run = async (id: string, kind: string) => {
      store.select(id);
      await panel.handleMessage({ type: 'action', kind, id });
    };
    await run('bw-lost', 'relaunch');
    await run('bw-lost', 'setAside');
    await run('bw-input', 'showSession');
    await run('bw-input', 'verifyNow');
    await run('bw-merge', 'merge');
    await run('bw-merge', 'mergeReview');
    await run('bw-run', 'viewOutput');
    await run('bw-merge', 'openDiff');
    await run('bw-noac', 'openDetails');
    assert.deepStrictEqual(executed, [
      { command: 'beadweaver.relaunchBead', args: ['bw-lost'] },
      { command: 'beadweaver.setAsideBead', args: ['bw-lost'] },
      { command: 'beadweaver.showSessionBead', args: ['bw-input'] },
      { command: 'beadweaver.verifyNowBead', args: ['bw-input'] },
      { command: 'beadweaver.mergeBead', args: ['bw-merge'] },
      { command: 'beadweaver.mergeReviewBead', args: ['bw-merge'] },
      { command: 'beadweaver.viewOutputBead', args: ['bw-run'] },
      { command: 'beadweaver.diffBead', args: ['bw-merge'] },
      { command: 'beadweaver.openBead', args: ['bw-noac'] },
    ]);
  });

  test('the ledger Sling… opens the slot planner view; the panel no longer slings a batch or takes planner clicks', async () => {
    const { panel, executed, store, revealed } = await opened();
    await panel.handleMessage({ type: 'openPlanner' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.openPlanner', args: [] }]);
    executed.length = 0;
    await panel.handleMessage({ type: 'slingBatch', ids: [store.model!.queue[0]] });
    await panel.handleMessage({ type: 'planSelect', id: 'bw-r1' });
    assert.deepStrictEqual(executed, []);
    assert.deepStrictEqual(revealed, []);
  });

  test('a select action moves the selection to the named blocker', async () => {
    const { panel, store } = await opened();
    store.select('bw-xblk');
    await panel.handleMessage({ type: 'action', kind: 'select', id: 'bw-xblk' });
    assert.strictEqual(store.selectedBeadId, 'bw-r2');
  });

  test('Open details opens the bead tab for a bead named by the page, if it was posted', async () => {
    const { panel, executed } = await opened();
    await panel.handleMessage({ type: 'openDetails', id: 'bw-r1' });
    await panel.handleMessage({ type: 'openDetails', id: 'bw-nope' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.openBead', args: ['bw-r1'] }]);
  });

  test('Go to Bead runs the bead quick-pick, with no bead id of its own', async () => {
    const { panel, executed } = await opened();
    await panel.handleMessage({ type: 'showBead' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.showBead', args: [] }]);
  });

  test('Go to Bead works even before a model has been posted', async () => {
    const h = harness();
    const panel = DispatchPanel.show(h.deps);
    await panel.handleMessage({ type: 'showBead' });
    assert.deepStrictEqual(h.executed, [{ command: 'beadweaver.showBead', args: [] }]);
  });

  test('a failed read posts a message, not a model', async () => {
    const h = harness();
    h.store.error = new Error('bd is gone');
    h.store.model = undefined;
    const panel = DispatchPanel.show(h.deps);
    await panel.handleMessage({ type: 'ready' });
    assert.strictEqual(panel.posted?.type, 'message');
  });
});

/** Make the store announce a change without changing anything (a `bd` event that touched nothing visible). */
function fire(store: DispatchStore): void {
  (store as unknown as { fire(): void }).fire();
}

/** The store as a failed read leaves it: no model, an error (store.ts: "model unset while failed"). */
function failRead(store: DispatchStore): void {
  store.model = undefined;
  store.planning = undefined;
  store.error = new Error('bd is gone');
  fire(store);
}

suite('cockpit pages post only changes (bw-mysd.2): Dispatch panel', () => {
  teardown(settle);

  test('two store changes yielding an identical model produce one post', async () => {
    const { panel, store } = await opened();
    const first = panel.posted;
    assert.strictEqual(first?.type, 'model');
    fire(store);
    fire(store);
    assert.strictEqual(panel.posted, first, 'the same message object: nothing was sent again');
    store.select('bw-noac');
    assert.notStrictEqual(panel.posted, first, 'a real change still posts');
  });

  test('a failed read after a good one posts the last model marked stale, never a message', async () => {
    const { panel, store } = await opened();
    const good = panel.posted;
    assert.ok(good?.type === 'model' && good.stale === undefined);
    failRead(store);
    assert.ok(panel.posted?.type === 'model', `posted ${panel.posted?.type}`);
    assert.deepStrictEqual(panel.posted.view, good.view);
    assert.match(panel.posted.stale ?? '', /./);
    const stale = panel.posted;
    fire(store);
    assert.strictEqual(panel.posted, stale, 'the same failure is not posted twice');
    // The page may still name beads of the kept view.
    await panel.handleMessage({ type: 'select', id: 'bw-noac' });
    assert.strictEqual(store.selectedBeadId, 'bw-noac');
  });

  test('a recovered read posts the fresh model without the stale mark', async () => {
    const { panel, store } = await opened();
    failRead(store);
    await store.refresh();
    assert.ok(panel.posted?.type === 'model');
    assert.strictEqual(panel.posted.stale, undefined);
  });
});

suite('DispatchPanel: trace panel verb routing (bw-uczr.8)', () => {
  teardown(settle);

  test("a root cause's button runs the same command the context menu would for the cause's own id, not the selected bead's", async () => {
    const { panel, store, executed } = await opened();
    store.select('bw-xblk'); // waits on bw-r2 (ready): a root cause, not the selection itself
    await panel.handleMessage({ type: 'traceVerb', id: 'bw-r2' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.launchBead', args: ['bw-r2'] }]);
  });

  test('an id that is not among the selected bead\'s root causes is ignored, even if it was posted', async () => {
    const { panel, store, executed } = await opened();
    store.select('bw-xblk');
    await panel.handleMessage({ type: 'traceVerb', id: 'bw-r1' }); // posted, but not a cause of bw-xblk
    assert.deepStrictEqual(executed, []);
  });

  test('nothing selected: no trace, so nothing runs', async () => {
    const { panel, executed } = await opened();
    await panel.handleMessage({ type: 'traceVerb', id: 'bw-r2' });
    assert.deepStrictEqual(executed, []);
  });
});

suite('DispatchPanel: epic focus', () => {
  teardown(settle);

  test('choosing an epic in the page focuses it in the store; choosing all epics clears it', async () => {
    const { panel, store } = await opened();
    await panel.handleMessage({ type: 'focusEpic', id: 'bw-e1' });
    assert.strictEqual(store.focusEpicId, 'bw-e1');
    await panel.handleMessage({ type: 'focusEpic' });
    assert.strictEqual(store.focusEpicId, undefined);
  });

  test('an id that is not an epic of the last posted model is ignored', async () => {
    const { panel, store } = await opened();
    await panel.handleMessage({ type: 'focusEpic', id: 'bw-r1' }); // a bead
    await panel.handleMessage({ type: 'focusEpic', id: 'bw-gone' });
    await panel.handleMessage({ type: 'focusEpic', id: 7 });
    assert.strictEqual(store.focusEpicId, undefined);
  });

  test('a focus made elsewhere (Focus Epic…) reaches the page', async () => {
    const { panel, store } = await opened();
    store.focusEpic('bw-e2');
    assert.strictEqual(panel.posted?.type === 'model' && panel.posted.view.focusEpicId, 'bw-e2');
  });
});

suite('DispatchPanel: requestGraph (the Planning panel\'s "open on the graph")', () => {
  teardown(settle);

  test('requested after the page is ready, it is posted right away', async () => {
    const { panel } = await opened();
    panel.requestGraph();
    assert.strictEqual(panel.posted?.type, 'showGraph');
  });

  test('requested before the page says ready, it is posted once the model is, not lost', async () => {
    const h = harness();
    await h.store.refresh();
    const panel = DispatchPanel.show(h.deps);
    panel.requestGraph();
    await panel.handleMessage({ type: 'ready' });
    assert.strictEqual(panel.posted?.type, 'showGraph');
  });

  test('show(deps, { graph: true }) requests it on open, including a reused panel', async () => {
    const h = harness();
    await h.store.refresh();
    const panel = DispatchPanel.show(h.deps, { graph: true });
    await panel.handleMessage({ type: 'ready' });
    assert.strictEqual(panel.posted?.type, 'showGraph');
    clearPosted(panel);
    assert.strictEqual(DispatchPanel.show(h.deps, { graph: true }), panel);
    assert.strictEqual(panel.posted?.type, 'showGraph');
  });
});

suite('DispatchPanel: reorder writes stack rank (bw-kkqa.1)', () => {
  teardown(settle);

  test('a reorder of an epic below another epic of the last posted model is forwarded', async () => {
    const { panel, reordered } = await opened();
    await panel.handleMessage({ type: 'reorder', id: 'bw-e1', before: 'bw-e2' });
    assert.deepStrictEqual(reordered, [{ id: 'bw-e1', before: 'bw-e2', after: undefined }]);
  });

  test('a reorder of a bead above another bead of the same epic is forwarded', async () => {
    const { panel, reordered } = await opened();
    await panel.handleMessage({ type: 'reorder', id: 'bw-r2', after: 'bw-r1' });
    assert.deepStrictEqual(reordered, [{ id: 'bw-r2', before: undefined, after: 'bw-r1' }]);
  });

  test('a reorder naming an item outside the posted set, or a bead across epics, or an epic beside a bead, is refused', async () => {
    const { panel, reordered } = await opened();
    const bad: unknown[] = [
      { type: 'reorder', id: 'bw-gone', before: 'bw-e1' }, // not in the posted set
      { type: 'reorder', id: 'bw-e1', before: 'bw-gone' },
      { type: 'reorder', id: 'bw-e1', after: 'bw-e1' }, // itself
      { type: 'reorder', id: 'bw-r1', before: 'bw-x1' }, // a bead of another epic
      { type: 'reorder', id: 'bw-r1', after: 'bw-e1' }, // an epic beside a bead
      { type: 'reorder', id: 'bw-e1', before: 'bw-r1' }, // a bead beside an epic
      { type: 'reorder', id: 'bw-e1', before: 7 },
      { type: 'reorder', id: 7, before: 'bw-e2' },
      { type: 'reorder', before: 'bw-e2' },
    ];
    for (const m of bad) {
      await panel.handleMessage(m);
    }
    assert.deepStrictEqual(reordered, []);
  });

  test('the old priority-band message runs nothing', async () => {
    const { panel, reordered } = await opened();
    await panel.handleMessage({ type: 'reorderEpics', id: 'bw-e1', priority: 2 });
    assert.deepStrictEqual(reordered, []);
  });

  test('after a reorder and a refresh, the posted model shows the new order and the epics\' priorities are unchanged', async () => {
    const backend = new FakeIssueBackend();
    for (const i of syntheticIssues()) {
      backend.seed(i);
    }
    const store = new DispatchStore(
      { get: () => backend.list(), onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
      () => PREFS,
    );
    const actions = new DispatchActions({
      launcher: {} as never,
      backend,
      ui: { chooseSetAside: async () => undefined },
      verify: async () => {},
      model: () => store.model,
      refresh: () => void store.refresh(),
      epicBaseline: () => new Map(),
    });
    const h = harness();
    const panel = DispatchPanel.show({ ...h.deps, store, reorder: (id, before, after) => actions.reorder(id, before, after) });
    await store.refresh();
    await panel.handleMessage({ type: 'ready' });
    const orderOf = () => (panel.posted?.type === 'model' ? panel.posted.view.epics.map((e) => e.id) : []);
    const before = orderOf();
    assert.deepStrictEqual(before, ['bw-e2', 'bw-e1']); // unranked: by priority, P0 first
    await panel.handleMessage({ type: 'reorder', id: 'bw-e2', before: 'bw-e1' });
    await store.refresh();
    await panel.handleMessage({ type: 'ready' });
    assert.deepStrictEqual(orderOf(), ['bw-e1', 'bw-e2']);
    assert.deepStrictEqual(
      (await backend.list()).filter((i) => i.issueType === 'epic').map((i) => [i.id, i.priority]),
      [['bw-e1', 1], ['bw-e2', 0]],
    );
  });

  test('the page has no Reset to suggested or Toggle Ranking Mode any more, so neither message runs anything (bw-tzap.1)', async () => {
    const { panel, executed, reordered } = await opened();
    await panel.handleMessage({ type: 'resetEpicOrder' });
    await panel.handleMessage({ type: 'toggleRankingMode' });
    assert.deepStrictEqual(executed, []);
    assert.deepStrictEqual(reordered, []);
  });
});

suite('DispatchPanel: Peek and Spotlight from the context menu, S on a card (bw-vczt.7)', () => {
  teardown(settle);

  test('peek and spotlight are posted to a ready page right away', async () => {
    const { panel } = await opened();
    panel.peek('bw-r1');
    assert.deepStrictEqual(panel.posted, { type: 'peek', id: 'bw-r1' });
    panel.spotlight({ epic: 'bw-e1' });
    assert.deepStrictEqual(panel.posted, { type: 'spotlight', epic: 'bw-e1' });
    panel.spotlight({ group: 'ready' });
    assert.deepStrictEqual(panel.posted, { type: 'spotlight', group: 'ready' });
  });

  test('asked before the page is ready, they are posted after the model, in order, not lost', async () => {
    const h = harness();
    await h.store.refresh();
    const panel = DispatchPanel.show(h.deps);
    const sent: unknown[] = [];
    const post = panel.panel.webview.postMessage.bind(panel.panel.webview);
    panel.panel.webview.postMessage = (m: unknown) => (sent.push(m), post(m));
    panel.spotlight({ group: 'you' });
    panel.peek('bw-r1');
    assert.deepStrictEqual(sent, [], 'nothing reaches a page that is not listening yet');
    await panel.handleMessage({ type: 'ready' });
    assert.deepStrictEqual(sent.map((m) => (m as { type: string }).type), ['model', 'spotlight', 'peek']);
  });

  test('reveal (Show Bead…, bw-twjg) is posted to a ready page right away, and after the model to one not ready yet', async () => {
    const { panel } = await opened();
    panel.reveal('bw-r1');
    assert.deepStrictEqual(panel.posted, { type: 'reveal', id: 'bw-r1' });
    await settle();
    const h = harness();
    await h.store.refresh();
    const fresh = DispatchPanel.show(h.deps);
    const sent: unknown[] = [];
    const post = fresh.panel.webview.postMessage.bind(fresh.panel.webview);
    fresh.panel.webview.postMessage = (m: unknown) => (sent.push(m), post(m));
    fresh.reveal('bw-r2');
    assert.deepStrictEqual(sent, []);
    await fresh.handleMessage({ type: 'ready' });
    assert.deepStrictEqual(sent.map((m) => (m as { type: string }).type), ['model', 'reveal']);
  });

  test("S: the page's sling runs Sling on the bead with the state it was drawn in, only for a bead the last model showed ready", async () => {
    const { panel, executed } = await opened();
    await panel.handleMessage({ type: 'sling', id: 'bw-r1' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.launchBead', args: [{ id: 'bw-r1', beadState: 'ready' }] }]);
    executed.length = 0;
    for (const id of ['bw-run', 'bw-gate', 'bw-nope']) {
      await panel.handleMessage({ type: 'sling', id });
    }
    assert.deepStrictEqual(executed, []);
  });

  test("S on a waiting (blocked) bead runs Sling with the state it was drawn in, 'waiting' (bw-vddu)", async () => {
    const { panel, executed } = await opened();
    await panel.handleMessage({ type: 'sling', id: 'bw-xblk' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.launchBead', args: [{ id: 'bw-xblk', beadState: 'waiting' }] }]);
  });
});

suite('DispatchPanel: selection, focus, tab and filter across a reload (bw-1wr.12)', () => {
  teardown(settle);

  /** workspaceState as a reload sees it: outlives the panel and the store. */
  function memento(initial?: unknown) {
    let saved = initial;
    return { get: () => saved, set: (s: unknown) => void (saved = s) };
  }

  /** A reload: a fresh store and panel over the same memento, recording what reaches the page. */
  async function reopened(viewState: ReturnType<typeof memento>) {
    const h = harness();
    h.deps.viewState = viewState;
    await h.store.refresh();
    const panel = DispatchPanel.show(h.deps);
    const sent: unknown[] = [];
    const post = panel.panel.webview.postMessage.bind(panel.panel.webview);
    panel.panel.webview.postMessage = (m: unknown) => (sent.push(m), post(m));
    await panel.handleMessage({ type: 'ready' });
    return { ...h, panel, sent };
  }

  test('what was chosen before the reload comes back: the store gets the selection and focus, the page its tab first', async () => {
    const viewState = memento();
    const h = harness();
    h.deps.viewState = viewState;
    const { panel } = await opened(h);
    await panel.handleMessage({ type: 'select', id: 'bw-r1' });
    await panel.handleMessage({ type: 'focusEpic', id: 'bw-e1' });
    await panel.handleMessage({ type: 'viewState', tab: 'matrix' });
    await settle();

    const after = await reopened(viewState);
    assert.strictEqual(after.store.selectedBeadId, 'bw-r1');
    assert.strictEqual(after.store.focusEpicId, 'bw-e1');
    assert.deepStrictEqual(after.sent[0], { type: 'restoreView', tab: 'matrix' });
    assert.ok(after.panel.posted?.type === 'model');
    assert.strictEqual(after.panel.posted.view.selected?.id, 'bw-r1');
    assert.strictEqual(after.panel.posted.view.focusEpicId, 'bw-e1');
  });

  test('a bead or epic gone since is dropped silently, and the saved copy forgets it', async () => {
    const viewState = memento({ selectedBeadId: 'bw-gone', focusEpicId: 'bw-gone-epic', tab: 'dispatch', epicFilter: 'has-eligible' });
    const after = await reopened(viewState);
    assert.strictEqual(after.store.selectedBeadId, undefined);
    assert.strictEqual(after.store.focusEpicId, undefined);
    // The pre-bw-rdad 'dispatch' tab restores to the Graph tab (no centre was saved beside it).
    assert.deepStrictEqual(after.sent[0], { type: 'restoreView', tab: 'graph' });
    assert.strictEqual(after.panel.posted?.type, 'model');
    assert.deepStrictEqual(viewState.get(), { tab: 'graph' });
  });

  test('a selection the trees already made this session is not overridden by the saved one', async () => {
    const viewState = memento({ selectedBeadId: 'bw-r1', tab: 'now' });
    const h = harness();
    h.deps.viewState = viewState;
    await h.store.refresh();
    h.store.select('bw-r2');
    await opened(h);
    assert.strictEqual(h.store.selectedBeadId, 'bw-r2');
  });

  test("a page's tab it does not offer is ignored, part by part", async () => {
    const viewState = memento();
    const h = harness();
    h.deps.viewState = viewState;
    const { panel } = await opened(h);
    await panel.handleMessage({ type: 'viewState', tab: 'board' });
    assert.deepStrictEqual(viewState.get(), { tab: 'now' });
  });
});
