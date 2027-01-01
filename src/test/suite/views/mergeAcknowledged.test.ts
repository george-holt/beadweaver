import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { DecisionPanel } from '../../../views/decisionPanel';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { buildStripView } from '../../../views/dispatchStripModel';
import { activeBeadsTree } from '../../../views/dispatchTrees';
import { activeBeadsNeedsYouCount, statusBarState } from '../../../views/needsYouModel';
import { bead } from '../dispatch/model/fixture';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-gyke.8: choosing Merge takes the bead out of Needs you at once and shows it Merging, on every surface, while the
 * merge queue is still working. The merge action is held open, so every read below happens before it returns.
 */

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 5, gateLabels: [], staleAfterDays: 5 };

function captureCommands(): { handler(id: string): (...args: any[]) => unknown; restore(): void } {
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const original = vscode.commands.registerCommand;
  (vscode.commands as any).registerCommand = (id: string, fn: (...args: any[]) => unknown) => {
    handlers.set(id, fn);
    return { dispose: () => handlers.delete(id) };
  };
  return {
    handler: (id) => {
      const fn = handlers.get(id);
      assert.ok(fn, `no command handler captured for ${id}`);
      return fn!;
    },
    restore: () => {
      (vscode.commands as any).registerCommand = original;
    },
  };
}

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A slow merge queue: `merge` waits for the test, `overridableChecks` has nothing to override. */
class SlowMerge {
  release: ((r: { queued: boolean; message?: string }) => void) | undefined;
  calls = 0;
  async mergeOpensDecision(): Promise<boolean> {
    return false;
  }
  async overridableChecks(): Promise<string[]> {
    return [];
  }
  merge(): Promise<{ queued: boolean; message?: string }> {
    this.calls++;
    return new Promise((resolve) => (this.release = resolve));
  }
}

async function harness(issues: Issue[]) {
  const backend = new FakeIssueBackend();
  for (const i of issues) {
    backend.seed(i);
  }
  const store = new DispatchStore(
    { get: () => backend.list(), onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [], onDidChange: () => undefined },
    () => PREFS,
  );
  await store.refresh();
  const queue = new SlowMerge();
  const pending = new PendingActions();
  store.attachPending(pending);
  const changed = new vscode.EventEmitter<void>();
  const deps = {
    store,
    actions: queue,
    showOnGraph: () => undefined,
    reveal: async () => true,
    revealEpic: async () => true,
    refresh: () => undefined,
    openDiff: async () => ({ ok: true }),
    showReview: async () => undefined,
    openDecision: (id: string) => void DecisionPanel.show(id, { backend, actions: queue as never, report: () => undefined, pending }, changed.event),
    openOutput: async () => undefined,
    copy: async () => undefined,
    readClipboard: async () => '',
    peek: () => undefined,
    spotlight: () => undefined,
    openSlingPreview: async () => undefined,
    pending,
  } as unknown as CommandDeps;
  const capture = captureCommands();
  let commands: vscode.Disposable[];
  try {
    commands = registerDispatchCommands(deps);
  } finally {
    capture.restore();
  }
  return { store, pending, queue, backend, commands, run: capture.handler };
}

/** Each surface's own read of the store as it is now. */
function surfaces(h: Awaited<ReturnType<typeof harness>>, id: string) {
  const model = h.store.model!;
  const tree = activeBeadsTree(h.store, undefined, h.pending);
  const groups = tree.getChildren() as any[];
  const rowIn = (key: string) => {
    const g = groups.find((x) => x.id === key);
    return g ? (tree.getChildren(g) as any[]).find((r) => r.id === id) : undefined;
  };
  const panel = buildDispatchView(model, undefined);
  const need = activeBeadsNeedsYouCount(model);
  const strip = buildStripView(model, Date.now(), need);
  return {
    treeNeedsYou: rowIn('active.needsYou'),
    treeWorking: rowIn('active.working') as { description: string } | undefined,
    panelRow: panel.beads.find((b) => b.id === id)!,
    panelBar: Object.fromEntries(panel.stateBar.map((s) => [s.group, s.count])),
    stripBar: Object.fromEntries(strip.stateBar.map((s) => [s.group, s.count])),
    stripText: strip.text,
    statusBar: statusBarState(model, 0, Date.now(), need).text,
    need,
  };
}

suite('Merge is acknowledged at once on every surface (bw-gyke.8)', () => {
  const ISSUES = () => [bead('bw-a', { labels: ['dispatch-needs-merge'] }), bead('bw-b', { labels: ['dispatch-needs-merge'] })];

  const assertMerging = (s: ReturnType<typeof surfaces>, before: ReturnType<typeof surfaces>) => {
    assert.ok(before.treeNeedsYou && before.panelRow.state === 'awaiting-merge', 'precondition: Ready to merge, under Needs you');
    assert.strictEqual(s.treeNeedsYou, undefined, 'sidebar tree: gone from Needs you');
    assert.match(s.treeWorking?.description ?? '', /^Merging…/, 'sidebar tree: a Merging row under Working');
    assert.strictEqual(s.panelRow.state, 'merging', 'Dispatch panel: the row is Merging');
    assert.strictEqual(s.panelRow.stateLabel, 'Merging');
    assert.strictEqual(s.need, before.need - 1, 'the Needs you count follows');
    assert.strictEqual(s.panelBar.you, (before.panelBar.you ?? 0) - 1, 'panel state bar: one fewer in Needs you');
    assert.strictEqual(s.stripBar.you, s.panelBar.you, 'strip bar = panel bar');
    assert.strictEqual(s.panelBar.system, (before.panelBar.system ?? 0) + 1, 'the bead is in the working (system) segment');
    assert.strictEqual(s.stripBar.system, s.panelBar.system);
    assert.match(s.stripText, new RegExp(`${s.need} need the user`), 'strip text');
    assert.match(s.statusBar, new RegExp(`${s.need} need the user`), 'status bar');
  };

  test('AC1: a Merge from the command leaves Needs you and shows Merging on every surface before the queue returns', async () => {
    const h = await harness(ISSUES());
    const before = surfaces(h, 'bw-a');
    const started = Date.now();
    const merging = h.run('beadweaver.mergeBead')('bw-a');
    await sleep();
    assert.ok(h.queue.release, 'the merge queue was reached and is still held open');
    const after = surfaces(h, 'bw-a');
    assert.ok(Date.now() - started < 100 + 50, 'read within the 100 ms budget (plus the test\'s own tick)');
    assertMerging(after, before);
    h.queue.release!({ queued: true });
    await merging;
  });

  test('AC1: a Merge from the decision screen does the same, from the click on Merge', async () => {
    const h = await harness(ISSUES());
    const before = surfaces(h, 'bw-a');
    h.run('beadweaver.mergeReviewBead')('bw-a');
    await sleep(50);
    const panel = DecisionPanel.of('bw-a')!;
    assert.ok(panel, 'the decision screen is open');
    const click = panel.handleMessage({ type: 'merge' });
    await sleep();
    assert.ok(h.queue.release, 'the merge queue was reached and is still held open');
    assertMerging(surfaces(h, 'bw-a'), before);
    h.queue.release!({ queued: true });
    await click;
    await sleep();
  });

  test('a refused Merge puts the bead back under Ready to merge', async () => {
    const h = await harness(ISSUES());
    const merging = h.run('beadweaver.mergeBead')('bw-a');
    await sleep();
    assert.strictEqual(h.store.model!.items.find((i) => i.id === 'bw-a')!.state, 'merging');
    h.queue.release!({ queued: false, message: 'main moved' });
    await merging;
    await sleep();
    assert.strictEqual(h.pending.has('bw-a'), false);
    assert.strictEqual(h.store.model!.items.find((i) => i.id === 'bw-a')!.state, 'awaiting-merge');
  });

  test('a bd read that began before the click does not end the pending state', async () => {
    const h = await harness(ISSUES());
    const merging = h.run('beadweaver.mergeBead')('bw-a');
    await sleep();
    await h.store.refresh(); // the store still says dispatch-needs-merge
    h.pending.resolveAgainst((id) => h.store.observedState(id));
    assert.strictEqual(h.pending.has('bw-a'), true);
    assert.strictEqual(h.store.model!.items.find((i) => i.id === 'bw-a')!.state, 'merging');
    h.queue.release!({ queued: true });
    await merging;
  });

  test('AC2: opening the decision screen and closing it without Merge changes nothing on any surface', async () => {
    const h = await harness(ISSUES());
    const before = surfaces(h, 'bw-a');
    const modelBefore = JSON.stringify(h.store.model!.items.map((i) => [i.id, i.state, i.group]));
    h.run('beadweaver.mergeReviewBead')('bw-a');
    await sleep(50);
    const panel = DecisionPanel.of('bw-a')!;
    assert.ok(panel, 'the decision screen is open');
    assert.deepStrictEqual(surfaces(h, 'bw-a').panelBar, before.panelBar, 'open: nothing moved');
    panel.panel.dispose();
    await sleep();
    assert.strictEqual(h.pending.has('bw-a'), false, 'no pending Merge was registered');
    assert.strictEqual(h.queue.calls, 0, 'the merge queue was never asked');
    const after = surfaces(h, 'bw-a');
    assert.deepStrictEqual({ ...after, panelRow: undefined, treeNeedsYou: !!after.treeNeedsYou }, { ...before, panelRow: undefined, treeNeedsYou: !!before.treeNeedsYou });
    assert.strictEqual(after.panelRow.state, 'awaiting-merge');
    assert.strictEqual(JSON.stringify(h.store.model!.items.map((i) => [i.id, i.state, i.group])), modelBefore);
  });
});
