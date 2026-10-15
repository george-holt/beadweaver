import * as assert from 'assert';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { epicsTree, queueTree, sessionsTree } from '../../../views/dispatchTrees';
import { NeedsYouTreeProvider } from '../../../views/dispatchTrees';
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
  test('a Queue tree bead item has no command; Open Bead is context-menu-only', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = queueTree(store);
    const [node] = tree.getChildren();
    const item = tree.getTreeItem(node as never);
    assert.strictEqual(item.command, undefined);
  });

  test('a Sessions tree bead item has no command', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = sessionsTree(store);
    const [node] = tree.getChildren();
    const item = tree.getTreeItem(node as never);
    assert.strictEqual(item.command, undefined);
  });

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

  test('a Needs-you bead item has no command, but a pending ask still answers on click', async () => {
    const store = setupStore();
    await store.refresh();
    const ask: PendingAsk = { beadId: 'bw-input', sessionId: 's1', toolUseId: 't1', toolName: 'Bash', input: {} };
    const tree = new NeedsYouTreeProvider(store, { pending: () => [ask], onDidChange: () => () => undefined });
    const top = tree.getChildren();
    const askingGroup = top.find((n) => 'kind' in n && n.kind === 'asking')!;
    const [askNode] = tree.getChildren(askingGroup);
    const askItem = tree.getTreeItem(askNode);
    assert.strictEqual(askItem.command?.command, 'beadweaver.answerAsk');

    const beadGroups = top.filter((n) => 'kind' in n && n.kind === 'group');
    const children = beadGroups.flatMap((g) => tree.getChildren(g));
    assert.ok(children.length > 0, 'expected at least one needs-you bead row to check');
    for (const child of children) {
      const item = tree.getTreeItem(child);
      assert.strictEqual(item.command, undefined);
    }
  });
});

suite('dispatch trees: a shown session keeps the row’s identity (bw-mzcx)', () => {
  test('a Needs-you row gains .shown in its contextValue but keeps its tree item id, so selection survives the flip', async () => {
    const issues = syntheticIssues().map((i) => ({ ...i, metadata: { ...i.metadata, dispatch_session: `s-${i.id}` } }));
    let open: { pid: number; sessionId: string; cwd: string }[] = [];
    const store = new DispatchStore(
      { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
      () => PREFS,
      undefined,
      { sessions: () => open, onDidChange: () => undefined },
    );
    const tree = new NeedsYouTreeProvider(store, { pending: () => [], onDidChange: () => () => undefined });
    const rows = () =>
      tree
        .getChildren()
        .filter((n) => 'kind' in n && n.kind === 'group')
        .flatMap((g) => tree.getChildren(g))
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
