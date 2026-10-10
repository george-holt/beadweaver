import * as assert from 'assert';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { showBeadOnGraph } from '../../../views/dispatchCommands';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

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
