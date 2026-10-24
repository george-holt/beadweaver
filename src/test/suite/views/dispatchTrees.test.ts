import * as assert from 'assert';
import * as vscode from 'vscode';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { ActiveBeadsTreeProvider, activeBeadsTree, applyIssueFilter, epicsTree, ISSUE_FILTER_KEY } from '../../../views/dispatchTrees';
import { DEFAULT_ISSUE_FILTER, IssueFilter } from '../../../views/dispatchTreeModel';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { bead, blocks, LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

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

// bw-vzhd.22 (promo shot 4): a live, Working session asking a question must come forward under Needs you.
suite('Active Beads tree: a Working session that asks comes forward under Needs you', () => {
  test('a pending AskUserQuestion from a live session puts a Needs you group with the ask row at the root', async () => {
    const store = setupStore();
    await store.refresh();
    const ask: PendingAsk = {
      beadId: 'bw-run',
      sessionId: 's-run',
      toolUseId: 'toolu_promo_shot4',
      toolName: 'AskUserQuestion',
      input: { questions: [{ question: 'A flag or an environment variable?', header: 'Option style', multiSelect: false, options: [{ label: 'A flag', description: 'x' }, { label: 'An environment variable', description: 'y' }] }] },
    };
    const tree = new ActiveBeadsTreeProvider(store, { pending: () => [ask], onDidChange: () => () => undefined });
    const root = tree.getChildren();
    const labels = root.map((g) => tree.getTreeItem(g).label);
    const needsYou = root.find((g) => /^Needs you \(\d+\)$/.test(String(tree.getTreeItem(g).label)));
    assert.ok(needsYou, `no Needs you group at the root: ${JSON.stringify(labels)}`);
    const rows = tree.getChildren(needsYou).flatMap((m) => tree.getChildren(m));
    const askRow = rows.find((n) => 'ask' in n);
    assert.ok(askRow, 'the ask row is under Needs you');
    assert.strictEqual(tree.getTreeItem(askRow!).label, 'bw-run question');
  });

  // VS Code refuses a whole refresh when two items share an id, keeping the old tree on screen.
  test('with the ask, every item in the tree still has a unique id', async () => {
    const store = setupStore();
    await store.refresh();
    const ask: PendingAsk = { beadId: 'bw-run', sessionId: 's-run', toolUseId: 'toolu_promo_shot4', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Q?', header: 'H', multiSelect: false, options: [{ label: 'A', description: 'a' }, { label: 'B', description: 'b' }] }] } };
    const tree = new ActiveBeadsTreeProvider(store, { pending: () => [ask], onDidChange: () => () => undefined });
    const ids: string[] = [];
    const walk = (nodes: ReturnType<typeof tree.getChildren>): void => {
      for (const n of nodes) {
        const item = tree.getTreeItem(n);
        if (item.id !== undefined) {
          ids.push(item.id);
        }
        if (item.collapsibleState === vscode.TreeItemCollapsibleState.Expanded) {
          walk(tree.getChildren(n));
        }
      }
    };
    walk(tree.getChildren());
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    assert.deepStrictEqual(dupes, [], `duplicate tree item ids: ${JSON.stringify(dupes)}`);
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

suite('All Issues tree: filters (bw-nzzt.4)', () => {
  /** A `vscode.Memento` stand-in: values round-trip through JSON, as workspaceState stores them. */
  function fakeMemento() {
    const data = new Map<string, string>();
    return {
      data,
      get: (key: string) => (data.has(key) ? JSON.parse(data.get(key)!) : undefined),
      update: async (key: string, value: unknown) => void data.set(key, JSON.stringify(value)),
    };
  }
  const ids = (tree: ReturnType<typeof epicsTree>): string[] =>
    tree.getChildren().flatMap((top) => ('epics' in top ? top.epics.flatMap((e) => tree.getChildren(e)) : 'kind' in top && top.kind === 'noEpic' ? top.children : [])).map((n) => (n as { id: string }).id);

  test('AC4: the filter survives a reload, stored per workspace', async () => {
    const store = setupStore();
    await store.refresh();
    const memento = fakeMemento();
    const before = epicsTree(store, undefined, memento);
    assert.deepStrictEqual(before.filter, DEFAULT_ISSUE_FILTER, 'nothing stored yet: the default');
    const filter: IssueFilter = { statuses: ['open', 'closed'], types: ['task'], text: 'bw-' };
    await before.setFilter(filter);
    assert.deepStrictEqual(memento.get(ISSUE_FILTER_KEY), filter, 'stored under the workspace key');
    before.dispose();

    const after = epicsTree(store, undefined, memento);
    assert.deepStrictEqual(after.filter, filter, 'a new tree (a reload) reads it back');
    assert.ok(ids(after).includes('bw-done'), 'the restored filter applies: closed bw-done shows');
  });

  test('AC2: closed beads are hidden by default and shown under their epic once closed is selected', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = epicsTree(store, undefined, fakeMemento());
    assert.ok(!ids(tree).includes('bw-done'));
    await tree.setFilter({ ...DEFAULT_ISSUE_FILTER, statuses: ['closed'] });
    const [band] = tree.getChildren().filter((n) => 'epics' in n && n.epics.some((e) => e.id === 'bw-e1'));
    const e1 = tree.getChildren(band).find((e) => (e as { id: string }).id === 'bw-e1')!;
    assert.deepStrictEqual(tree.getChildren(e1).map((n) => (n as { id: string }).id), ['bw-done']);
  });

  test('a filter that matches nothing says so, and setFilter redraws the tree', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = epicsTree(store, undefined, fakeMemento());
    let fired = 0;
    tree.onDidChangeTreeData(() => fired++);
    await tree.setFilter({ ...DEFAULT_ISSUE_FILTER, text: 'no-such-bead-anywhere' });
    assert.ok(fired > 0);
    assert.deepStrictEqual(tree.getChildren(), [{ message: 'No issues match the filters.' }]);
  });

  test('AC3: the view description follows the filter, and clearing it (Clear Filters) removes the description', async () => {
    const store = setupStore();
    await store.refresh();
    const memento = fakeMemento();
    const tree = epicsTree(store, undefined, memento);
    const view: { description?: string } = {};
    await applyIssueFilter(tree, view, { ...DEFAULT_ISSUE_FILTER, types: ['bug'] });
    assert.strictEqual(view.description, 'Type: bug');
    await applyIssueFilter(tree, view, DEFAULT_ISSUE_FILTER);
    assert.deepStrictEqual(tree.filter, DEFAULT_ISSUE_FILTER);
    assert.strictEqual(view.description, undefined);
    assert.deepStrictEqual(memento.get(ISSUE_FILTER_KEY), DEFAULT_ISSUE_FILTER);
  });

  test('AC3: the extension registers Clear Filters and the three filter commands', async () => {
    await vscode.extensions.getExtension('george-holt.beadweaver')!.activate();
    const commands = await vscode.commands.getCommands(true);
    for (const id of ['beadweaver.filterIssuesByStatus', 'beadweaver.filterIssuesByType', 'beadweaver.filterIssuesByText', 'beadweaver.clearIssueFilters']) {
      assert.ok(commands.includes(id), id);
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
    // bw-cmmw: `.shown` stays on the row's own kind, ahead of the bead's menu facts (`;state=...;`).
    const [kind, facts] = [(c: unknown) => String(c).split(';')[0], (c: unknown) => String(c).slice(String(c).indexOf(';'))];
    assert.strictEqual(kind(after.contextValue), `${kind(before.contextValue)}.shown`);
    assert.strictEqual(facts(after.contextValue), facts(before.contextValue));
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

// bw-kbyk: every lifecycle node always shows, an empty one as '<Label> (0)', so rows stop jumping as beads move.
suite('Active Beads tree: all seven lifecycle nodes, always (bw-kbyk)', () => {
  const ORDER = ['blocked', 'queued', 'working', 'verifying', 'needsYou', 'readyToMerge', 'merging'];
  const emptyStore = () =>
    new DispatchStore(
      { get: async () => [], onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [], onDidChange: () => undefined },
      () => PREFS,
    );
  const lifecycle = (tree: ActiveBeadsTreeProvider) =>
    tree.getChildren().filter((g): g is Extract<typeof g, { kind: 'activeBeadsGroup' }> => 'kind' in g && g.kind === 'activeBeadsGroup');

  test('AC1: with a loaded model, every node in ACTIVE_BEADS_NODE_ORDER shows, whatever the bead states', async () => {
    for (const store of [emptyStore(), setupStore()]) {
      await store.refresh();
      const tree = activeBeadsTree(store);
      assert.deepStrictEqual(lifecycle(tree).map((g) => g.activeNode), ORDER);
    }
  });

  test('AC2/AC3/AC4/AC5: an empty node reads "<Label> (0)", keeps its icon and id, and has no expand arrow', async () => {
    const store = emptyStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    const root = tree.getChildren();
    assert.ok(!root.some((n) => 'message' in n), `no message row once a model is loaded: ${JSON.stringify(root)}`);
    const items = lifecycle(tree).map((g) => tree.getTreeItem(g));
    assert.deepStrictEqual(items.map((i) => i.label), ['Blocked (0)', 'Queued (0)', 'Working (0)', 'Verifying (0)', 'Needs you (0)', 'Ready to merge (0)', 'Merging (0)']);
    assert.deepStrictEqual(items.map((i) => i.id), ORDER.map((n) => `active.${n}`));
    for (const i of items) {
      // bw-nzzt.6: an empty Needs you still has its three '(0)' sub-groups, so it alone keeps an arrow.
      const state = i.id === 'active.needsYou' ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None;
      assert.strictEqual(i.collapsibleState, state, String(i.label));
      assert.ok(i.iconPath instanceof vscode.ThemeIcon, String(i.label));
    }
  });

  test('AC2/AC3/AC4: a non-empty node is Expanded with the same id it had when empty; Needs you fills in as before', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    const groups = lifecycle(tree);
    const needsYou = groups.find((g) => g.activeNode === 'needsYou')!;
    assert.ok(needsYou.children.length > 0, 'the fixture has beads needing you');
    const item = tree.getTreeItem(needsYou);
    assert.strictEqual(item.id, 'active.needsYou');
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
    assert.match(String(item.label), /^Needs you \([1-9]\d*\)$/);
  });

  test('AC5: before the model loads it still reads "Reading beads…"', () => {
    const tree = activeBeadsTree(emptyStore());
    assert.deepStrictEqual(tree.getChildren(), [{ message: 'Reading beads…' }]);
  });
});

// bw-nzzt.6: Needs you's sub-groups and Landed never disappear either, an empty one as '(0)' with no arrow.
suite('Active Beads tree: Needs you sub-groups and Landed, always (bw-nzzt.6)', () => {
  const MOVES = ['answer', 'checkOnIt', 'tidyUp'];
  const storeOf = (issues: ReturnType<typeof syntheticIssues>) =>
    new DispatchStore(
      { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
      () => PREFS,
    );
  const needsYouOf = (tree: ActiveBeadsTreeProvider) =>
    tree.getChildren().find((g): g is Extract<typeof g, { kind: 'activeBeadsGroup' }> => 'kind' in g && g.kind === 'activeBeadsGroup' && g.activeNode === 'needsYou')!;
  const subGroupsOf = (tree: ActiveBeadsTreeProvider) =>
    tree.getChildren(needsYouOf(tree)).filter((m): m is Extract<typeof m, { kind: 'firstMove' }> => 'kind' in m && m.kind === 'firstMove');
  const recentlyClosed = () => bead('bw-landed', { status: 'closed', closedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString() });

  test('AC1/AC4: Answer, Check on it and Tidy up always show, in order, with stable ids, empty store or fixture', async () => {
    for (const store of [storeOf([]), setupStore()]) {
      await store.refresh();
      const tree = activeBeadsTree(store);
      const subGroups = subGroupsOf(tree);
      assert.deepStrictEqual(subGroups.map((m) => m.move), MOVES);
      assert.deepStrictEqual(subGroups.map((m) => tree.getTreeItem(m).id), MOVES.map((m) => `needsyou.move.${m}`));
    }
  });

  test('AC2: an empty sub-group reads "<Label> (0)" with no arrow; Needs you (0) is Expanded to show them', async () => {
    const store = storeOf([]);
    await store.refresh();
    const tree = activeBeadsTree(store);
    const needsYou = tree.getTreeItem(needsYouOf(tree));
    assert.strictEqual(needsYou.label, 'Needs you (0)');
    assert.strictEqual(needsYou.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
    const items = subGroupsOf(tree).map((m) => tree.getTreeItem(m));
    assert.deepStrictEqual(items.map((i) => i.label), ['Answer (0)', 'Check on it (0)', 'Tidy up (0)']);
    for (const i of items) {
      assert.strictEqual(i.collapsibleState, vscode.TreeItemCollapsibleState.None, String(i.label));
    }
  });

  test('AC2: a non-empty sub-group renders as before: "<Label> (n)", Expanded, its rows as children', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    const answer = subGroupsOf(tree).find((m) => m.move === 'answer')!;
    assert.ok(answer.children.length > 0, 'the fixture has a bead to answer');
    const item = tree.getTreeItem(answer);
    assert.strictEqual(item.label, `Answer (${answer.children.length})`);
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
    assert.ok(tree.getChildren(answer).some((c) => 'id' in c && c.id === 'bw-input'));
  });

  test('AC3/AC4: with nothing landed, Landed still shows last as "Landed (0)", no arrow, id active.landed', async () => {
    const store = setupStore();
    await store.refresh();
    assert.strictEqual(store.model!.landed.length, 0, 'the fixture has nothing landed');
    const tree = activeBeadsTree(store);
    const root = tree.getChildren();
    const last = tree.getTreeItem(root[root.length - 1]);
    assert.strictEqual(last.id, 'active.landed');
    assert.strictEqual(last.label, 'Landed (0)');
    assert.strictEqual(last.collapsibleState, vscode.TreeItemCollapsibleState.None);
    assert.ok(last.iconPath instanceof vscode.ThemeIcon);
    assert.strictEqual((last.iconPath as vscode.ThemeIcon).id, 'history');
  });

  test('AC3/AC4: with a landed bead, Landed renders as before: "Landed (4h)", Expanded, same id', async () => {
    const store = storeOf([...syntheticIssues(), recentlyClosed()]);
    await store.refresh();
    const tree = activeBeadsTree(store);
    const root = tree.getChildren();
    const landed = root[root.length - 1];
    const item = tree.getTreeItem(landed);
    assert.strictEqual(item.id, 'active.landed');
    assert.strictEqual(item.label, 'Landed (4h)');
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
    assert.deepStrictEqual(tree.getChildren(landed).map((c) => ('id' in c ? c.id : undefined)), ['bw-landed']);
  });

  test('every item in the empty tree still has a unique id', async () => {
    const store = storeOf([]);
    await store.refresh();
    const tree = activeBeadsTree(store);
    const ids: string[] = [];
    const walk = (nodes: ReturnType<typeof tree.getChildren>): void => {
      for (const n of nodes) {
        const item = tree.getTreeItem(n);
        ids.push(String(item.id));
        if (item.collapsibleState === vscode.TreeItemCollapsibleState.Expanded) {
          walk(tree.getChildren(n));
        }
      }
    };
    walk(tree.getChildren());
    assert.strictEqual(new Set(ids).size, ids.length, JSON.stringify(ids));
  });
});

suite('dispatch trees: Waiting on / Unblocks child nodes on a bead row (bw-eazq.4)', () => {
  test('All Issues: a bead row with an open blocker is collapsible and expands to a Waiting on node naming it', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = epicsTree(store);
    const top = tree.getChildren() as Array<{ epics: Array<{ id: string }> }>;
    const e2 = top.flatMap((b) => b.epics).find((e) => e.id === 'bw-e2')!;
    const beads = tree.getChildren(e2 as never) as Array<{ id: string }>;
    const xblk = beads.find((n) => n.id === 'bw-xblk')!;

    const item = tree.getTreeItem(xblk as never);
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);

    const groups = tree.getChildren(xblk as never) as Array<{ label: string }>;
    assert.strictEqual(groups.length, 1, 'bw-xblk waits on bw-r2, nothing waits on bw-xblk');
    assert.strictEqual(groups[0].label, 'Waiting on (1)');
    const groupItem = tree.getTreeItem(groups[0] as never);
    assert.strictEqual(groupItem.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
    const children = tree.getChildren(groups[0] as never) as Array<{ id: string }>;
    assert.deepStrictEqual(children.map((c) => c.id), ['bw-r2']);
  });

  test('a bead row with no open blocker and no open dependent stays a plain leaf', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = epicsTree(store);
    const top = tree.getChildren() as Array<{ kind?: string; children: Array<{ id: string }> }>;
    const noEpic = top[top.length - 1];
    const n1 = noEpic.children.find((c) => c.id === 'bw-n1')!;
    const item = tree.getTreeItem(n1 as never);
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.None);
    assert.deepStrictEqual(tree.getChildren(n1 as never), []);
  });

  test('Active Beads: a Blocked row expands to a Waiting on node naming its active blocker', async () => {
    const issues = [...syntheticIssues(), bead('bw-blocker', { status: 'in_progress', labels: ['dispatch-running'] }), bead('bw-blocked', { dependencies: blocks('bw-blocker') })];
    const store = new DispatchStore(
      { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => ['bw-blocker'], onDidChange: () => undefined },
      () => PREFS,
    );
    await store.refresh();
    const tree = activeBeadsTree(store);
    const groups = tree.getChildren() as Array<{ kind: string; activeNode: string; children: Array<{ id: string }> }>;
    const blocked = groups.find((g) => g.kind === 'activeBeadsGroup' && g.activeNode === 'blocked')!;
    const row = blocked.children.find((n) => n.id === 'bw-blocked')!;

    const item = tree.getTreeItem(row as never);
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);

    const depGroups = tree.getChildren(row as never) as Array<{ label: string }>;
    assert.strictEqual(depGroups.length, 1);
    assert.strictEqual(depGroups[0].label, 'Waiting on (1)');
    const children = tree.getChildren(depGroups[0] as never) as Array<{ id: string }>;
    assert.deepStrictEqual(children.map((c) => c.id), ['bw-blocker']);
  });
});

suite('pending actions reach both trees (bw-tjvp AC2/AC3): a mark on the shared registry redraws the row', () => {
  const findById = (nodes: readonly unknown[], id: string): { description: string; icon?: string } | undefined =>
    nodes.find((n): n is { id: string; description: string; icon?: string } => typeof n === 'object' && n !== null && 'id' in n && (n as { id: unknown }).id === id) as
      | { description: string; icon?: string }
      | undefined;

  test('Active Beads: a Ready-to-merge row reads "Merging…" the instant the registry marks it pending', async () => {
    const store = setupStore();
    await store.refresh();
    const pending = new PendingActions();
    const tree = activeBeadsTree(store, undefined, pending);
    pending.start('bw-merge', 'merge');
    const groups = tree.getChildren();
    const readyToMerge = groups.find((g) => 'kind' in g && g.kind === 'activeBeadsGroup' && g.activeNode === 'readyToMerge')!;
    const row = findById(tree.getChildren(readyToMerge), 'bw-merge')!;
    assert.match(row.description, /^Merging…/);
    assert.strictEqual(row.icon, 'sync');
  });

  test('All Issues: the same mark reaches the epic\'s own bead row', async () => {
    const store = setupStore();
    await store.refresh();
    const pending = new PendingActions();
    const tree = epicsTree(store, pending);
    pending.start('bw-merge', 'merge');
    const bands = tree.getChildren();
    const epic = bands.flatMap((band) => tree.getChildren(band)).find((e) => 'id' in e && e.id === 'bw-e1')!;
    const row = findById(tree.getChildren(epic), 'bw-merge')!;
    assert.match(row.description, /^Merging…/);
  });

  test('Active Beads: Retry on a Failed row (Needs you > Check on it) reads "Retrying…" the instant it is marked pending', async () => {
    const store = setupStore();
    await store.refresh();
    const pending = new PendingActions();
    const tree = activeBeadsTree(store, undefined, pending);
    pending.start('bw-fail', 'retry');
    const groups = tree.getChildren();
    const needsYou = groups.find((g) => 'kind' in g && g.kind === 'activeBeadsGroup' && g.activeNode === 'needsYou')!;
    const checkOnIt = tree.getChildren(needsYou).find((g) => 'kind' in g && g.kind === 'firstMove' && g.move === 'checkOnIt')!;
    const row = findById(tree.getChildren(checkOnIt), 'bw-fail')!;
    assert.match(row.description, /^Retrying…/);
    assert.strictEqual(row.icon, 'sync');
  });

  test('the registry\'s own change event redraws the tree: onDidChangeTreeData fires on start/fail/clear', async () => {
    const store = setupStore();
    await store.refresh();
    const pending = new PendingActions();
    const tree = activeBeadsTree(store, undefined, pending);
    let fires = 0;
    tree.onDidChangeTreeData(() => fires++);
    pending.start('bw-merge', 'merge');
    assert.strictEqual(fires, 1);
    pending.fail('bw-merge', 'nope');
    assert.strictEqual(fires, 2);
    tree.dispose();
    pending.start('bw-x', 'merge');
    assert.strictEqual(fires, 2, 'disposed: no further redraws');
  });
});
