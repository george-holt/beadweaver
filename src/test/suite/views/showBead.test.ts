import * as assert from 'assert';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { showBeadOnGraph, showBeadOrEpic } from '../../../views/dispatchCommands';
import { showBeadPickItems } from '../../../views/dispatchTreeModel';
import { bead, LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };

async function setup() {
  const store = new DispatchStore(
    { get: async () => syntheticIssues(), onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => PREFS,
  );
  await store.refresh();
  const calls: string[] = [];
  const deps = {
    store,
    reveal: async (id: string) => (calls.push(`tree:${id}`), true),
    showOnGraph: (id: string) => void calls.push(`graph:${id}`),
    // Not Show Bead…'s to call any more: the record and Peek.
    openBead: (id: string) => void calls.push(`record:${id}`),
    peek: (id: string) => void calls.push(`peek:${id}`),
  };
  return { store, calls, deps };
}

suite('Show Bead… lands on the bead in the Dispatch graph, not its record (bw-twjg)', () => {
  test('selects it, reveals it in the tree and shows it on the graph; no record, no Peek', async () => {
    const { store, calls, deps } = await setup();
    await showBeadOnGraph(deps, 'bw-r1');
    assert.strictEqual(store.selectedBeadId, 'bw-r1');
    assert.deepStrictEqual(calls, ['tree:bw-r1', 'graph:bw-r1']);
  });

  test("a graph focused on another epic moves to the bead's epic, so its card is drawn", async () => {
    const { store, deps } = await setup();
    store.focusEpic('bw-e2');
    await showBeadOnGraph(deps, 'bw-r1');
    assert.strictEqual(store.focusEpicId, 'bw-e1');
  });

  test("a graph focused on the bead's own epic keeps that focus; an unfocused graph stays unfocused", async () => {
    const { store, deps } = await setup();
    store.focusEpic('bw-e2');
    await showBeadOnGraph(deps, 'bw-x1');
    assert.strictEqual(store.focusEpicId, 'bw-e2');
    store.focusEpic(undefined);
    await showBeadOnGraph(deps, 'bw-x1');
    assert.strictEqual(store.focusEpicId, undefined);
  });
});

suite('showBead offers open epics, marked as epics, and picking one focuses it (bw-etzv)', () => {
  async function epicSetup() {
    const store = new DispatchStore(
      {
        get: async () => [...syntheticIssues(), bead('bw-ec', { issueType: 'epic', status: 'closed', title: 'Gamma' }), bead('bw-ec.1', { parent: 'bw-ec', status: 'closed' })],
        onDidChange: () => ({ dispose: () => undefined }),
      },
      { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
      () => PREFS,
    );
    await store.refresh();
    const calls: string[] = [];
    const deps = {
      store,
      reveal: async (id: string) => (calls.push(`tree:${id}`), true),
      revealEpic: async (id: string) => (calls.push(`epicTree:${id}`), true),
      showOnGraph: (id: string) => void calls.push(`graph:${id}`),
    };
    return { store, calls, deps };
  }

  test('the picker lists each open epic beside the work beads, with "Epic" in its text; a closed epic is not offered', async () => {
    const { store } = await epicSetup();
    const items = showBeadPickItems(store.model!);
    const ids = items.map((i) => i.id);
    for (const epic of ['bw-e1', 'bw-e2']) {
      const item = items.find((i) => i.id === epic)!;
      assert.ok(item, `${epic} offered`);
      assert.match(item.description ?? '', /^Epic\b/, `${epic} is labelled an epic in text, not by colour or icon alone`);
    }
    assert.ok(ids.includes('bw-r1'), 'work beads are still offered');
    assert.ok(!ids.includes('bw-ec'), 'a closed epic is not offered');
    assert.strictEqual(new Set(ids).size, ids.length, 'nothing offered twice');
  });

  test("typing the epic's id or a word of its title matches it", async () => {
    const { store } = await epicSetup();
    const epic = showBeadPickItems(store.model!).find((i) => i.id === 'bw-e2')!;
    // VS Code's quick pick matches the label (icons stripped) and, with matchOnDescription, the description.
    const text = `${epic.label.replace(/\$\([^)]*\)\s*/g, '')} ${epic.description}`;
    assert.ok(text.includes('bw-e2'));
    assert.ok(text.includes('Beta'));
  });

  test('choosing an epic does what Focus Epic does: focus the graph on it and reveal it in the Epics tree', async () => {
    const { store, calls, deps } = await epicSetup();
    await showBeadOrEpic(deps, 'bw-e2');
    assert.strictEqual(store.focusEpicId, 'bw-e2');
    assert.deepStrictEqual(calls, ['epicTree:bw-e2']);
    assert.strictEqual(store.selectedBeadId, undefined, 'no card is selected for an epic, which has none');
  });

  test('choosing a work bead behaves exactly as before', async () => {
    const { store, calls, deps } = await epicSetup();
    store.focusEpic('bw-e2');
    await showBeadOrEpic(deps, 'bw-r1');
    assert.strictEqual(store.selectedBeadId, 'bw-r1');
    assert.strictEqual(store.focusEpicId, 'bw-e1');
    assert.deepStrictEqual(calls, ['tree:bw-r1', 'graph:bw-r1']);
  });
});
