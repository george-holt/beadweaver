import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { deriveDispatch, DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { buildLanesView } from '../../../views/dispatchGraphModel';
import { DispatchPanel, DispatchPanelDeps } from '../../../views/dispatchPanel';
import { LanesView } from '../../../views/dispatchGraphModel';
import { buildNowView, neighbourhoodIds, nowNeighbourhood } from '../../../views/nowModel';
import { bead, blocks, NOW } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: ['needs-design'], staleAfterDays: 5 };

/**
 * `bw-mid` waits on two open blockers (`bw-up1` in another epic, `bw-up2`) and one closed one
 * (`bw-upx`); two open beads wait on it (`bw-down1`, `bw-down2`) and one closed one does
 * (`bw-downx`). `bw-far` is two hops downstream and `bw-other` is unrelated: neither is one hop.
 */
function issues(): Issue[] {
  return [
    bead('bw-ea', { issueType: 'epic', title: 'A' }),
    bead('bw-eb', { issueType: 'epic', title: 'B' }),
    bead('bw-up1', { parent: 'bw-eb' }),
    bead('bw-up2', { parent: 'bw-ea' }),
    bead('bw-upx', { parent: 'bw-ea', status: 'closed' }),
    bead('bw-mid', { parent: 'bw-ea', dependencies: blocks('bw-up1', 'bw-up2', 'bw-upx') }),
    bead('bw-down1', { parent: 'bw-ea', dependencies: blocks('bw-mid') }),
    bead('bw-down2', { parent: 'bw-eb', dependencies: blocks('bw-mid') }),
    bead('bw-downx', { parent: 'bw-ea', status: 'closed', dependencies: blocks('bw-mid') }),
    bead('bw-far', { parent: 'bw-ea', dependencies: blocks('bw-down1') }),
    bead('bw-other', { parent: 'bw-ea' }),
  ];
}

/** Ground truth straight from the issues, not the model: open `blocks` targets, and open beads with a `blocks` edge onto `id`. */
function openBlockersOf(all: Issue[], id: string): string[] {
  const open = new Set(all.filter((i) => i.status !== 'closed').map((i) => i.id));
  const me = all.find((i) => i.id === id)!;
  return me.dependencies.filter((d) => d.type === 'blocks' && open.has(d.dependsOnId)).map((d) => d.dependsOnId).sort();
}
function openDependentsOf(all: Issue[], id: string): string[] {
  return all
    .filter((i) => i.status !== 'closed' && i.dependencies.some((d) => d.type === 'blocks' && d.dependsOnId === id))
    .map((i) => i.id)
    .sort();
}

const cardIds = (lanes: LanesView): string[] =>
  lanes.lanes.flatMap((l) => [...l.columns.flat(), ...l.plan, ...l.doneCards].map((c) => c.id)).sort();

suite('nowNeighbourhood: a selected Now card\'s one hop (bw-vkgh.3 AC1)', () => {
  const all = issues();
  const model = deriveDispatch({ issues: all, liveSessions: new Set(), now: NOW }, PREFS);

  test('waits on / unblocks equal the bead\'s open blockers / open dependents, for every open bead', () => {
    for (const i of all.filter((x) => x.status !== 'closed' && x.issueType !== 'epic')) {
      const n = nowNeighbourhood(model, i.id);
      assert.ok(n, `${i.id} has a neighbourhood`);
      assert.deepStrictEqual(n!.waitsOn.map((r) => r.id).sort(), openBlockersOf(all, i.id), `${i.id} waits on`);
      assert.deepStrictEqual(n!.unblocks.map((r) => r.id).sort(), openDependentsOf(all, i.id), `${i.id} unblocks`);
    }
  });

  test('bw-mid: closed blockers and closed dependents are left out', () => {
    const n = nowNeighbourhood(model, 'bw-mid')!;
    assert.deepStrictEqual(n.waitsOn.map((r) => r.id).sort(), ['bw-up1', 'bw-up2']);
    assert.deepStrictEqual(n.unblocks.map((r) => r.id).sort(), ['bw-down1', 'bw-down2']);
    assert.strictEqual(n.waitsOn.find((r) => r.id === 'bw-up1')?.title, 'T bw-up1', 'each entry carries its title');
  });

  test('the Now view carries the selected bead\'s neighbourhood, and none without a selection', () => {
    assert.strictEqual(buildNowView(model, undefined).selected, undefined);
    assert.strictEqual(buildNowView(model, undefined, 'bw-mid').selected?.id, 'bw-mid');
    assert.strictEqual(buildNowView(model, undefined, 'bw-not-a-bead').selected, undefined);
  });
});

suite('nowNeighbourhood: Show in graph scopes the Graph to the bead and its one hop (bw-vkgh.3 AC2)', () => {
  const all = issues();
  const model = deriveDispatch({ issues: all, liveSessions: new Set(), now: NOW }, PREFS);

  test('the scope is exactly the bead plus its open blockers and open dependents', () => {
    assert.deepStrictEqual(neighbourhoodIds(nowNeighbourhood(model, 'bw-mid')!).sort(), ['bw-down1', 'bw-down2', 'bw-mid', 'bw-up1', 'bw-up2']);
  });

  test('buildLanesView scoped to those ids draws exactly those cards, across both epics, and only edges between them', () => {
    const ids = neighbourhoodIds(nowNeighbourhood(model, 'bw-mid')!);
    const lanes = buildLanesView(model, { scopeIds: ids, selectedId: 'bw-mid' });
    assert.deepStrictEqual(cardIds(lanes), [...ids].sort());
    assert.deepStrictEqual(lanes.lanes.map((l) => l.id).sort(), ['bw-ea', 'bw-eb']);
    const scoped = new Set(ids);
    assert.ok(lanes.edges.length > 0 && lanes.edges.every((e) => scoped.has(e.from) && scoped.has(e.to)), JSON.stringify(lanes.edges));
  });

  suite('through the panel', () => {
    teardown(async () => {
      DispatchPanel.current?.panel.dispose();
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    async function opened() {
      const store = new DispatchStore(
        { get: async () => all, onDidChange: () => ({ dispose: () => undefined }) },
        { liveSessions: () => [], onDidChange: () => undefined },
        () => PREFS,
      );
      let lastLook: number | undefined;
      const deps: DispatchPanelDeps = {
        store,
        extensionUri: vscode.Uri.file(__dirname),
        execute: async () => undefined,
        reveal: async () => true,
        reorderEpic: async () => ({ ok: true }),
        resetEpicOrder: async () => ({ ok: true }),
        lastLookAt: { get: () => lastLook, set: (ms) => (lastLook = ms) },
      };
      await store.refresh();
      const panel = DispatchPanel.show(deps);
      await panel.handleMessage({ type: 'ready' });
      return { panel, store };
    }

    test('showInGraph selects the bead, posts a Graph scoped to its one hop, and nudges the page to the Graph', async () => {
      const { panel, store } = await opened();
      const sent: unknown[] = [];
      const post = panel.panel.webview.postMessage.bind(panel.panel.webview);
      (panel.panel.webview as { postMessage: (m: unknown) => Thenable<boolean> }).postMessage = (m) => (sent.push(m), post(m));
      await panel.handleMessage({ type: 'showInGraph', id: 'bw-mid' });
      assert.strictEqual(store.selectedBeadId, 'bw-mid');
      const model = sent.filter((m): m is { type: 'model'; view: { lanes: LanesView; graphScope?: { id: string; ids: string[] } } } => (m as { type: string }).type === 'model').pop();
      assert.ok(model, 'a model was posted');
      assert.deepStrictEqual(cardIds(model!.view.lanes), ['bw-down1', 'bw-down2', 'bw-mid', 'bw-up1', 'bw-up2']);
      assert.strictEqual(model!.view.graphScope?.id, 'bw-mid');
      assert.ok(sent.some((m) => (m as { type: string }).type === 'showGraph'), 'the page is sent to the Graph');
    });

    test('clearGraphScope, or focusing an epic, returns the Graph to every bead', async () => {
      const { panel } = await opened();
      await panel.handleMessage({ type: 'showInGraph', id: 'bw-mid' });
      await panel.handleMessage({ type: 'clearGraphScope' });
      let view = panel.posted?.type === 'model' ? panel.posted.view : undefined;
      assert.strictEqual(view?.graphScope, undefined);
      assert.ok(cardIds(view!.lanes).includes('bw-other'));
      await panel.handleMessage({ type: 'showInGraph', id: 'bw-mid' });
      await panel.handleMessage({ type: 'focusEpic', id: undefined });
      view = panel.posted?.type === 'model' ? panel.posted.view : undefined;
      assert.strictEqual(view?.graphScope, undefined);
    });

    test('showInGraph for an id not in the posted model is ignored', async () => {
      const { panel, store } = await opened();
      await panel.handleMessage({ type: 'showInGraph', id: 'bw-upx' });
      assert.strictEqual(store.selectedBeadId, undefined);
      assert.strictEqual(panel.posted?.type === 'model' ? panel.posted.view.graphScope : 'none', undefined);
    });
  });
});
