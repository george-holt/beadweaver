import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { PLANNER_VIEW_TYPE, PlannerPanel, PlannerPanelDeps } from '../../../views/plannerPanel';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';
import { settledAt } from '../waitFor';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Leave no tab behind: the next suite that opens a panel counts editor tabs, and a tab still closing makes it flaky. */
async function settle(): Promise<void> {
  PlannerPanel.current?.panel.dispose();
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await sleep(50);
}

function harness(issues: Issue[] = syntheticIssues(), prefs: DispatchPrefs = PREFS) {
  const store = new DispatchStore(
    { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => prefs,
  );
  const executed: Array<{ command: string; args: unknown[] }> = [];
  const revealed: string[] = [];
  const deps: PlannerPanelDeps = {
    store,
    extensionUri: vscode.Uri.file(__dirname),
    execute: async (command, ...args) => void executed.push({ command, args }),
    reveal: async (id) => (revealed.push(id), true),
  };
  return { store, deps, executed, revealed };
}

async function opened(h = harness()) {
  await h.store.refresh();
  const panel = PlannerPanel.show(h.deps);
  await panel.handleMessage({ type: 'ready' });
  return { ...h, panel };
}

suite('cockpit pages post only changes (bw-mysd.2): Planner panel', () => {
  teardown(settle);

  test('an unchanged model is not posted again; a failed read keeps the last model, marked stale', async () => {
    const { panel, store } = await opened();
    const first = panel.posted;
    assert.strictEqual(first?.type, 'model');
    const fire = () => (store as unknown as { fire(): void }).fire();
    fire();
    assert.strictEqual(panel.posted, first);
    store.model = undefined;
    store.error = new Error('bd is gone');
    fire();
    assert.ok(panel.posted?.type === 'model' && panel.posted.stale !== undefined, `posted ${panel.posted?.type}`);
    assert.deepStrictEqual(panel.posted.view, first.view);
  });
});

suite('PlannerPanel', () => {
  teardown(settle);

  test('opens in an editor tab; a second show reuses it', async () => {
    const h = harness();
    const a = PlannerPanel.show(h.deps);
    assert.strictEqual(PlannerPanel.show(h.deps), a);
    const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(PLANNER_VIEW_TYPE));
    assert.strictEqual(await settledAt(() => tabs().length, 1), 1);
  });

  test('its page is a nonce-guarded script from the extension, with no inline script', async () => {
    const html = PlannerPanel.show(harness().deps).panel.webview.html;
    assert.match(html, /script-src 'nonce-[0-9a-f]{32}'/);
    assert.ok(/<script nonce="[0-9a-f]{32}" src="[^"]*planner\.js"/.test(html));
    assert.ok(!/<script(?![^>]* src=)/.test(html), `no inline script: ${JSON.stringify(/<script(?![^>]* src=)[^]{0,100}/.exec(html)?.[0])}`);
  });

  test('after the page says it is ready, the Dispatch view model, planner included, is posted', async () => {
    const { panel } = await opened();
    assert.strictEqual(panel.posted?.type, 'model');
    assert.ok(panel.posted?.type === 'model' && panel.posted.view.planner.candidates.length > 0);
  });

  test('Sling N runs the batch command with the ids chosen, only when each is a posted candidate and they fit the free slots', async () => {
    const { panel, executed, store } = await opened(harness(syntheticIssues(), { ...PREFS, cap: 5 }));
    const queue = store.model!.queue;
    const [a, b, c] = queue;
    const bad: unknown[] = [
      { type: 'slingBatch' },
      { type: 'slingBatch', ids: [] },
      { type: 'slingBatch', ids: 'bw-r1' },
      { type: 'slingBatch', ids: [a, 7] },
      { type: 'slingBatch', ids: ['bw-not-in-the-model'] },
      { type: 'slingBatch', ids: ['bw-done'] }, // real but closed
      { type: 'slingBatch', ids: ['bw-run'] }, // posted, but not an eligible candidate
      { type: 'slingBatch', ids: [a, a] }, // twice
      { type: 'slingBatch', ids: [a, b, c, queue[3]] }, // 4 beads, 3 free slots
    ];
    for (const m of bad) {
      await panel.handleMessage(m);
    }
    assert.deepStrictEqual(executed, []);
    await panel.handleMessage({ type: 'slingBatch', ids: [b, a] });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.startBatch', args: [[b, a]] }]);
  });

  test('clicking a planner card selects the bead and reveals it; the graph keeps showing every epic (bw-dmsk)', async () => {
    const { panel, store, revealed } = await opened();
    await panel.handleMessage({ type: 'planSelect', id: 'bw-r1' });
    assert.strictEqual(store.selectedBeadId, 'bw-r1');
    assert.deepStrictEqual(revealed, ['bw-r1']);
    await panel.handleMessage({ type: 'planSelect', id: 'bw-x1' });
    assert.strictEqual(store.selectedBeadId, 'bw-x1');
    assert.ok(panel.posted?.type === 'model');
    assert.ok(panel.posted.view.lanes.lanes.length > 1, 'more than one epic lane is drawn');
  });

  test('a planner click on a bead with no epic selects it; an unposted id or malformed message does nothing', async () => {
    const { panel, store } = await opened();
    await panel.handleMessage({ type: 'planSelect', id: 'bw-def' }); // deferred, no parent
    assert.strictEqual(store.selectedBeadId, 'bw-def');
    await panel.handleMessage({ type: 'planSelect', id: 'bw-nope' });
    await panel.handleMessage(null);
    await panel.handleMessage('x');
    assert.strictEqual(store.selectedBeadId, 'bw-def');
  });
});
