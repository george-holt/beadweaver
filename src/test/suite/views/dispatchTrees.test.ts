import * as assert from 'assert';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { ActiveBeadsTreeProvider, activeBeadsTree, epicsTree } from '../../../views/dispatchTrees';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };

function setupStore() {
  const listeners: Array<() => void> = [];
  const store = new DispatchStore(
    { get: async () => syntheticIssues(), onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => PREFS,
  );
  return store;
}

suite('dispatch trees: no default open-bead click (bw-cuzr)', () => {
  test('an Epics tree bead item has no command', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = epicsTree(store);
    const [band] = tree.getChildren();
    const [epic] = tree.getChildren(band);
    const [beadNode] = tree.getChildren(epic);
    const item = tree.getTreeItem(beadNode);
    assert.strictEqual(item.command, undefined);
  });

  test('an Active Beads bead item has no command, but a pending ask still answers on click', async () => {
    const store = setupStore();
    await store.refresh();
    const ask: PendingAsk = { beadId: 'bw-input', sessionId: 's1', toolUseId: 't1', toolName: 'Bash', input: {} };
    const tree = new ActiveBeadsTreeProvider(store, { pending: () => [ask], onDidChange: () => () => undefined });
    // Flattens every lifecycle group, and Needs you's own first-move sub-groups, into one row list.
    const rows = tree.getChildren().flatMap((g) => tree.getChildren(g).flatMap((n) => ('kind' in n && n.kind === 'firstMove' ? tree.getChildren(n) : [n])));
    const askRows = rows.filter((n) => 'ask' in n);
    const plainBeadRows = rows.filter((n) => !('ask' in n));
    assert.ok(askRows.length > 0, 'expected the pending ask to appear as a row');
    for (const n of askRows) {
      assert.strictEqual(tree.getTreeItem(n).command?.command, 'beadweaver.answerAsk');
    }
    assert.ok(plainBeadRows.length > 0, 'expected at least one plain bead row to check');
    for (const n of plainBeadRows) {
      const item = tree.getTreeItem(n);
      assert.strictEqual(item.command, undefined, item.label as string);
    }
  });
});

suite('All Issues tree: a "No epic" node for standalone beads (bw-nzzt.3 AC2)', () => {
  test('is last among the top-level nodes, holds every open non-epic bead with no parent epic, and no others', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = epicsTree(store);
    const top = tree.getChildren();
    const noEpic = top[top.length - 1] as { kind: string; label: string; children: Array<{ id: string }> };
    assert.strictEqual(noEpic.kind, 'noEpic');
    assert.strictEqual(noEpic.label, 'No epic');
    const item = tree.getTreeItem(noEpic as never);
    assert.strictEqual(item.contextValue, 'noEpic');
    const standalone = store.model!.items.filter((i) => i.epicId === undefined);
    assert.deepStrictEqual([...noEpic.children.map((c) => c.id)].sort(), standalone.map((i) => i.id).sort());
    const seenElsewhere = top
      .slice(0, -1)
      .flatMap((band) => tree.getChildren(band as never))
      .flatMap((epic) => tree.getChildren(epic as never))
      .map((n) => (n as { id: string }).id);
    for (const id of standalone.map((i) => i.id)) {
      assert.ok(!seenElsewhere.includes(id), `${id} must not also appear under an epic band`);
    }
  });
});

suite('dispatch trees: a shown session keeps the row’s identity (bw-mzcx)', () => {
  test('an Active Beads row gains .shown in its contextValue but keeps its tree item id, so selection survives the flip', async () => {
    const issues = syntheticIssues().map((i) => ({ ...i, metadata: { ...i.metadata, dispatch_session: `s-${i.id}` } }));
    let open: { pid: number; sessionId: string; cwd: string }[] = [];
    const store = new DispatchStore(
      { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
      () => PREFS,
      undefined,
      { sessions: () => open, onDidChange: () => undefined },
    );
    const tree = new ActiveBeadsTreeProvider(store, { pending: () => [], onDidChange: () => () => undefined });
    // Flattens every lifecycle group, and Needs you's own first-move sub-groups, into one row list.
    const rows = () =>
      tree
        .getChildren()
        .flatMap((g) => tree.getChildren(g))
        .flatMap((n) => ('kind' in n && n.kind === 'firstMove' ? tree.getChildren(n) : [n]))
        .map((c) => tree.getTreeItem(c))
        .filter((t) => String(t.id).includes('bw-fail'));
    await store.refresh();
    const [before] = rows();
    open = issues.map((i, n) => ({ pid: n + 1, sessionId: `s-${i.id}`, cwd: 'c:/x' }));
    await store.refresh();
    const [after] = rows();
    assert.strictEqual(after.contextValue, `${before.contextValue}.shown`);
    assert.strictEqual(after.id, before.id);
  });
});

suite('dispatch trees: the Active Beads pane replaces Needs you, Queue and Sessions (bw-nzzt.2)', () => {
  test('find() resolves a bead that used to live only in Needs You and one that used to live only in Sessions, from the one tree', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    tree.getChildren();
    assert.strictEqual(tree.find('bw-input')?.id, 'bw-input', 'bw-input (needs-input) used to be Needs-You-only');
    assert.strictEqual(tree.find('bw-run')?.id, 'bw-run', 'bw-run (in-session) used to be Sessions-only');
    assert.strictEqual(tree.find('bw-merge')?.id, 'bw-merge', 'bw-merge (awaiting-merge) used to be Needs-You-only');
  });

  test('the Needs you node sub-groups by first move: Answer, Check on it and Tidy up, not one group per NeedsYouKind', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    const groups = tree.getChildren();
    const needsYou = groups.find((g) => 'kind' in g && g.kind === 'activeBeadsGroup' && g.activeNode === 'needsYou')!;
    const subGroups = tree.getChildren(needsYou);
    const moves = subGroups.map((g) => ('kind' in g && g.kind === 'firstMove' ? g.move : undefined));
    assert.deepStrictEqual(moves, [...new Set(moves)], 'no duplicate sub-group');
    for (const m of moves) {
      assert.ok(['answer', 'checkOnIt', 'tidyUp'].includes(m as string), m);
    }
    const answerIds = tree.getChildren(subGroups.find((g) => 'kind' in g && g.kind === 'firstMove' && g.move === 'answer')!).map((c) => ('id' in c ? c.id : undefined));
    assert.ok(answerIds.includes('bw-input'), 'needs-input lands in Answer');
  });
});
