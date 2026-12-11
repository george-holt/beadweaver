import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore } from '../../../dispatch/store';
import { registerDispatchStatus } from '../../../views/dispatchStatus';
import { fakeHub } from './statusHubFixture';
import { ActiveBeadsTreeProvider, activeBeadsTree, applyIssueFilter, epicsTree, ISSUE_FILTER_KEY, retryCleanupHandler } from '../../../views/dispatchTrees';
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
    // Flattens the three groups into one row list (bw-hbeg: no sub-groups).
    const rows = tree.getChildren().flatMap((g) => tree.getChildren(g));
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

// bw-jpbr AC3: a session-waiting row's only useful action is to bring its terminal forward, so a click does.
suite('Active Beads tree: clicking a Waiting on you session row brings its terminal forward (bw-jpbr)', () => {
  test('a session-waiting row (and a stopped session, which wears its verbs) runs showSessionBead with its bead id; other bead rows keep no command', () => {
    const issues = [
      bead('bw-w', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-r', { status: 'in_progress', labels: ['dispatch-running'] }),
    ];
    const store = {
      model: deriveDispatch({ issues, liveSessions: new Set(['bw-w', 'bw-s', 'bw-r']), terminalSessions: new Set(['bw-w', 'bw-s']), waitingSessions: new Set(['bw-w']), stoppedSessions: new Set(['bw-s']), now: 0 }, PREFS),
      error: undefined,
      onDidChange: () => ({ dispose: () => undefined }),
    } as unknown as DispatchStore;
    const tree = new ActiveBeadsTreeProvider(store);
    const rows = tree.getChildren().flatMap((g) => tree.getChildren(g));
    const waiting = rows.filter((n) => 'contextValue' in n && n.contextValue.startsWith('needsyou.session-waiting'));
    assert.deepStrictEqual(waiting.map((n) => (n as { id: string }).id).sort(), ['bw-s', 'bw-w']);
    for (const n of waiting) {
      const item = tree.getTreeItem(n);
      assert.strictEqual(item.command?.command, 'beadweaver.showSessionBead');
      assert.deepStrictEqual(item.command?.arguments, [(n as { id: string }).id]);
    }
    const other = rows.find((n) => 'id' in n && n.id === 'bw-r')!;
    assert.strictEqual(tree.getTreeItem(other).command, undefined);
  });
});

// bw-vzhd.22 (promo shot 4): a live, Working session asking a question must come forward under Needs You (Waiting on you bw-eptd.7..bw-hbeg).
suite('Active Beads tree: a Working session that asks comes forward under Needs You', () => {
  test('a pending AskUserQuestion from a live session puts the ask row in the Needs You group at the root', async () => {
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
    const needsYou = root.find((g) => /^Needs the user \(\d+\)$/.test(String(tree.getTreeItem(g).label)));
    assert.ok(needsYou, `no Needs the user group at the root: ${JSON.stringify(labels)}`);
    const rows = tree.getChildren(needsYou);
    const askRow = rows.find((n) => 'ask' in n);
    assert.ok(askRow, 'the ask row is under Needs You');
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
    assert.deepStrictEqual(tree.getChildren(), [{ message: 'No beads match the filters.' }]);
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

suite('dispatch trees: a shown session leaves the row as it was (bw-mzcx; no .shown since Connect went, bw-eptd.7)', () => {
  test('an Active Beads row keeps its contextValue and its tree item id when its session is shown', async () => {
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
    // Flattens the three groups into one row list.
    const rows = () =>
      tree
        .getChildren()
        .flatMap((g) => tree.getChildren(g))
        .map((c) => tree.getTreeItem(c))
        .filter((t) => String(t.id).includes('bw-fail'));
    await store.refresh();
    const [before] = rows();
    open = issues.map((i, n) => ({ pid: n + 1, sessionId: `s-${i.id}`, cwd: 'c:/x' }));
    await store.refresh();
    const [after] = rows();
    assert.strictEqual(after.contextValue, before.contextValue);
    assert.strictEqual(after.id, before.id);
  });
});

// bw-hbeg AC1 (bw-eptd.7, bw-kbyk, bw-nzzt.6 before it; Queued split out, bw-hfze.8): the Active Beads pane shows exactly four groups -- Queued,
// Working, Needs the user, Done -- each always present, an empty one as '<Label> (0)', each header words only, no icon.
suite('Active Beads tree: Working, Needs You and Done, flat and always (bw-hbeg AC1, AC3, AC6)', () => {
  const GROUPS = ['active.queued', 'active.working', 'active.needsYou', 'active.done'];
  const storeOf = (issues: ReturnType<typeof syntheticIssues>) =>
    new DispatchStore(
      { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
      () => PREFS,
    );
  const groupOf = (tree: ActiveBeadsTreeProvider, id: string) => tree.getChildren().find((g) => tree.getTreeItem(g).id === id)!;
  const idsIn = (tree: ActiveBeadsTreeProvider, id: string) => tree.getChildren(groupOf(tree, id)).map((c) => ('id' in c ? c.id : undefined));
  const recentlyClosed = () => bead('bw-landed', { status: 'closed', closedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString() });

  // bw-ysaa AC1: every store, pending and ask change fires a WHOLE-tree refresh (no element). VS Code drops the
  // extension host's handle map on that until getChildren runs again, so a menu verb landing in the gap gets an
  // undefined arg (the observed 'arg=undefined exit=picker-shown'). The handle id itself survives the refresh.
  test('AC1: a store, pending or ask change refreshes the whole tree (undefined element) and row ids survive it', async () => {
    const listeners: Array<() => void> = [];
    const asks = { pending: () => [], onDidChange: (cb: () => void) => (listeners.push(cb), () => undefined) };
    const pending = new PendingActions();
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store, asks, pending);
    const fired: Array<unknown> = [];
    tree.onDidChangeTreeData((e) => fired.push(e));
    const rowIds = () => tree.getChildren().flatMap((g) => tree.getChildren(g)).map((n) => tree.getTreeItem(n).id);
    const before = rowIds();
    await store.refresh();
    listeners.forEach((l) => l());
    pending.start('bw-not-in-model', 'sling');
    assert.ok(fired.length >= 3, `expected a refresh per store, ask and pending change, got ${fired.length}`);
    assert.ok(fired.every((e) => e === undefined), 'every refresh is of the whole tree: no element is passed');
    assert.deepStrictEqual(rowIds(), before);
  });

  test('the groups always show, in order, with stable ids, once the store has beads', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    assert.deepStrictEqual(tree.getChildren().map((g) => tree.getTreeItem(g).id), GROUPS);
  });

  test('welcome (bw-thax.2): an empty store shows the welcome rows, the first opening Create Issue, instead of four empty groups', async () => {
    const store = storeOf([]);
    await store.refresh();
    const tree = activeBeadsTree(store);
    const items = tree.getChildren().map((g) => tree.getTreeItem(g));
    assert.strictEqual(items[0].label, 'Create the first work item');
    assert.strictEqual(items[0].command?.command, 'beadweaver.createIssue');
    assert.ok(items.some((i) => /acceptance criteria/i.test(String(i.label))));
    assert.ok(!items.some((i) => /\(0\)$/.test(String(i.label))), 'no empty group headers');
    assert.deepStrictEqual(items.map((i) => i.collapsibleState), items.map(() => vscode.TreeItemCollapsibleState.None));
  });

  test('AC1/AC3: with beads, the headers still carry no icon, and every Needs You child is a bead or ask row, not a sub-group', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    for (const g of tree.getChildren()) {
      assert.strictEqual(tree.getTreeItem(g).iconPath, undefined, String(tree.getTreeItem(g).label));
    }
    const rows = tree.getChildren(groupOf(tree, 'active.needsYou'));
    assert.ok(rows.length > 0);
    for (const r of rows) {
      assert.ok(!('kind' in r), `${'id' in r ? r.id : '?'} is a row`);
      assert.ok(tree.getTreeItem(r).iconPath instanceof vscode.ThemeIcon);
    }
  });

  test("Working holds the system's moves; Needs You holds the question, Ready to merge, the lost and the failed bead", async () => {
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    // bw-yours is the fixture's stale taken-over claim: a heuristic, so Working now (bw-hbeg).
    assert.deepStrictEqual(idsIn(tree, 'active.working'), ['bw-out', 'bw-run', 'bw-yours']);
    for (const id of ['bw-input', 'bw-merge', 'bw-lost', 'bw-fail']) {
      assert.ok(idsIn(tree, 'active.needsYou').includes(id), `${id} lands in Needs You`);
    }
    const needsYou = tree.getTreeItem(groupOf(tree, 'active.needsYou'));
    assert.match(String(needsYou.label), /^Needs the user \([1-9]\d*\)$/);
    assert.strictEqual(needsYou.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
  });

  test('find() resolves a bead in either open group, from the one tree', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    tree.getChildren();
    for (const id of ['bw-input', 'bw-run', 'bw-merge']) {
      assert.strictEqual(tree.find(id)?.id, id);
    }
  });

  test('with nothing landed, Done still shows last as "Done (0)", no arrow, no icon', async () => {
    const store = setupStore();
    await store.refresh();
    assert.strictEqual(store.model!.landed.length, 0, 'the fixture has nothing landed');
    const tree = activeBeadsTree(store);
    const root = tree.getChildren();
    const last = tree.getTreeItem(root[root.length - 1]);
    assert.deepStrictEqual([last.id, last.label, last.collapsibleState], ['active.done', 'Done (0)', vscode.TreeItemCollapsibleState.None]);
    assert.strictEqual(last.iconPath, undefined);
  });

  // AC6: VS Code restores a user's expand of a node with a stable id across a reload, and applies the provider's own
  // collapsibleState only to an id it has not seen: so Done must start Collapsed under the same id every render.
  test('AC6: with a landed bead, Done reads "Done (4h)", starts Collapsed under the stable id active.done, its rows the landed beads', async () => {
    const store = storeOf([...syntheticIssues(), recentlyClosed()]);
    await store.refresh();
    const tree = activeBeadsTree(store);
    const root = tree.getChildren();
    const done = root[root.length - 1];
    const item = tree.getTreeItem(done);
    assert.deepStrictEqual([item.id, item.label, item.collapsibleState], ['active.done', 'Done (4h)', vscode.TreeItemCollapsibleState.Collapsed]);
    assert.deepStrictEqual(tree.getChildren(done).map((c) => ('id' in c ? c.id : undefined)), ['bw-landed']);
    await store.refresh();
    assert.strictEqual(tree.getTreeItem(tree.getChildren()[3]).id, 'active.done', 'the same id after a refresh');
  });

  test('AC7: a retryable cleanup is a Done row whose inline and context menus offer Retry cleanup', async () => {
    const store = storeOf([...syntheticIssues(), bead('bw-cl', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { merged_commit: 'abc' } })]);
    await store.refresh();
    const tree = activeBeadsTree(store);
    const done = groupOf(tree, 'active.done');
    const row =tree.getChildren(done).find((c) => 'id' in c && c.id === 'bw-cl')!;
    const item = tree.getTreeItem(row);
    assert.strictEqual((item.iconPath as vscode.ThemeIcon).id, 'warning');
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8'));
    const entries = (manifest.contributes.menus['view/item/context'] as { command: string; when: string; group: string }[]).filter((e) => e.command === 'beadweaver.retryCleanup');
    const matches = (when: string) => {
      const re = /viewItem =~ \/(.*)\/$/.exec(when)![1].replace(/\\\\/g, '\\');
      return when.includes('view == beadweaver.activeBeads') && new RegExp(re).test(String(item.contextValue));
    };
    assert.deepStrictEqual(entries.filter((e) => matches(e.when)).map((e) => e.group.split('@')[0]).sort(), ['2_act', 'inline']);
  });

  test('AC7: Retry cleanup runs the queue cleanup on the row id, reports either outcome and refreshes', async () => {
    const calls: string[] = [];
    const handler = (fail: boolean) =>
      retryCleanupHandler({
        retryCleanup: async (id) => {
          calls.push(`cleanup ${id}`);
          if (fail) {
            throw new Error('dirty');
          }
        },
        info: (m) => calls.push(`info ${m}`),
        warn: (m) => calls.push(`warn ${m}`),
        refresh: () => calls.push('refresh'),
      });
    await handler(false)('bw-cl');
    await handler(true)('bw-cl');
    await handler(false)(undefined);
    assert.deepStrictEqual(calls, ['cleanup bw-cl', 'info bw-cl: cleanup done', 'refresh', 'cleanup bw-cl', 'warn bw-cl: cleanup not done: dirty', 'refresh']);
    await vscode.extensions.getExtension('george-holt.beadweaver')!.activate();
    assert.ok((await vscode.commands.getCommands(true)).includes('beadweaver.retryCleanup'), 'the extension registers it');
  });

  test('AC8: the activity-bar badge equals the Needs You count, a pending ask included', async () => {
    const store = setupStore();
    await store.refresh();
    const ask: PendingAsk = { beadId: 'bw-run', sessionId: 's', toolUseId: 't', toolName: 'Bash', input: {} };
    const asks = { pending: () => [ask], onDidChange: () => () => undefined };
    const tree = activeBeadsTree(store, asks);
    let badge: { value: number } | undefined;
    const status = registerDispatchStatus({ store, hub: fakeHub(), asks, setBadge: (b) => (badge = b), notifyOn: () => [], notify: () => undefined });
    const label = String(tree.getTreeItem(groupOf(tree, 'active.needsYou')).label);
    assert.strictEqual(label, `Needs the user (${badge?.value})`);
    status.dispose();
  });

  test('before the model loads it still reads "Reading beads…"', () => {
    const tree = activeBeadsTree(storeOf([]));
    assert.deepStrictEqual(tree.getChildren(), [{ message: 'Reading beads…' }]);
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

// bw-hbeg AC5: dependency expansion sits behind beadweaver.trees.dependencyExpansion, default off, in both trees.
suite('dispatch trees: dependency expansion off by default (bw-hbeg AC5)', () => {
  const depIssues = () => [...syntheticIssues(), bead('bw-blocker', { status: 'in_progress', labels: ['dispatch-running'] }), bead('bw-blocked', { dependencies: blocks('bw-blocker') })];
  const storeOf = () =>
    new DispatchStore(
      { get: async () => depIssues(), onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => ['bw-blocker'], onDidChange: () => undefined },
      () => PREFS,
    );
  /** Every item under the root, one level of groups down (Active Beads) or band > epic > beads (All Issues). */
  const walk = <N>(tree: { getChildren(n?: N): N[]; getTreeItem(n: N): vscode.TreeItem }, depth: number): vscode.TreeItem[] => {
    const out: vscode.TreeItem[] = [];
    const go = (nodes: N[], d: number) => {
      for (const n of nodes) {
        const item = tree.getTreeItem(n);
        if (d === depth) {
          out.push(item);
        } else {
          go(tree.getChildren(n), d + 1);
        }
      }
    };
    go(tree.getChildren(), 0);
    return out;
  };

  test('the setting is contributed, boolean, default false', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8'));
    const setting = manifest.contributes.configuration.properties['beadweaver.trees.dependencyExpansion'];
    assert.deepStrictEqual([setting?.type, setting?.default], ['boolean', false]);
    assert.strictEqual(vscode.workspace.getConfiguration('beadweaver').get('trees.dependencyExpansion'), false);
  });

  test('off (the default reader): no Active Beads bead row is collapsible, and none has children', async () => {
    const store = storeOf();
    await store.refresh();
    const tree = activeBeadsTree(store);
    const rows = walk(tree, 1);
    assert.ok(rows.some((r) => String(r.id).endsWith(':bw-blocker')), 'bw-blocker, which unblocks bw-blocked, is a row');
    for (const r of rows) {
      assert.strictEqual(r.collapsibleState, vscode.TreeItemCollapsibleState.None, String(r.label));
    }
  });

  test('off (the default reader): no All Issues bead row is collapsible', async () => {
    const store = storeOf();
    await store.refresh();
    const tree = epicsTree(store);
    const top = tree.getChildren();
    const beads = top.flatMap((t) => ('epics' in t ? t.epics.flatMap((e) => tree.getChildren(e)) : 'kind' in t && t.kind === 'noEpic' ? t.children : []));
    assert.ok(beads.some((b) => 'id' in b && b.id === 'bw-blocked'));
    for (const b of beads) {
      assert.strictEqual(tree.getTreeItem(b).collapsibleState, vscode.TreeItemCollapsibleState.None, String(tree.getTreeItem(b).label));
    }
  });

  test('on: the same rows are collapsible again in both trees', async () => {
    const store = storeOf();
    await store.refresh();
    const active = activeBeadsTree(store, undefined, undefined, undefined, () => true);
    assert.ok(walk(active, 1).some((r) => r.collapsibleState === vscode.TreeItemCollapsibleState.Collapsed));
    const issues = epicsTree(store, undefined, undefined, undefined, () => true);
    const noEpic = issues.getChildren().find((t) => 'kind' in t && t.kind === 'noEpic')!;
    assert.ok(issues.getChildren(noEpic).some((b) => issues.getTreeItem(b).collapsibleState === vscode.TreeItemCollapsibleState.Collapsed));
  });
});

suite('dispatch trees: Waiting on / Unblocks child nodes on a bead row (bw-eazq.4)', () => {
  test('All Issues: a bead row with an open blocker is collapsible and expands to a Waiting on node naming it', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = epicsTree(store, undefined, undefined, undefined, () => true);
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
    const tree = epicsTree(store, undefined, undefined, undefined, () => true);
    const top = tree.getChildren() as Array<{ kind?: string; children: Array<{ id: string }> }>;
    const noEpic = top[top.length - 1];
    const n1 = noEpic.children.find((c) => c.id === 'bw-n1')!;
    const item = tree.getTreeItem(n1 as never);
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.None);
    assert.deepStrictEqual(tree.getChildren(n1 as never), []);
  });

  test('Active Beads: a Working row a bead waits on expands to an Unblocks node naming that bead', async () => {
    const issues = [...syntheticIssues(), bead('bw-blocker', { status: 'in_progress', labels: ['dispatch-running'] }), bead('bw-blocked', { dependencies: blocks('bw-blocker') })];
    const store = new DispatchStore(
      { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => ['bw-blocker'], onDidChange: () => undefined },
      () => PREFS,
    );
    await store.refresh();
    const tree = activeBeadsTree(store, undefined, undefined, undefined, () => true);
    const groups = tree.getChildren() as Array<{ kind: string; group: string; children: Array<{ id: string }> }>;
    const working = groups.find((g) => g.kind === 'activeBeadsGroup' && g.group === 'working')!;
    const row = working.children.find((n) => n.id === 'bw-blocker')!;

    const item = tree.getTreeItem(row as never);
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);

    const depGroups = tree.getChildren(row as never) as Array<{ label: string }>;
    assert.strictEqual(depGroups.length, 1);
    assert.strictEqual(depGroups[0].label, 'Unblocks (1)');
    const children = tree.getChildren(depGroups[0] as never) as Array<{ id: string }>;
    assert.deepStrictEqual(children.map((c) => c.id), ['bw-blocked']);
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
    const needsYou = groups.find((g) => 'kind' in g && g.kind === 'needsYouGroup')!;
    const row = findById(tree.getChildren(needsYou), 'bw-merge')!;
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

  test('Active Beads: Verify now on a Failed row (Needs You) reads "Verifying…" the instant it is marked pending', async () => {
    const store = setupStore();
    await store.refresh();
    const pending = new PendingActions();
    const tree = activeBeadsTree(store, undefined, pending);
    pending.start('bw-fail', 'verify');
    const groups = tree.getChildren();
    const needsYou = groups.find((g) => 'kind' in g && g.kind === 'needsYouGroup')!;
    const row = findById(tree.getChildren(needsYou), 'bw-fail')!;
    assert.match(row.description, /^Verifying…/);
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

// bw-xcza: a context-menu handle is resolved back to its row by tree item id when the verb runs, so an id that encodes
// the row's state goes stale the moment the state (or the terminal flag) changes with the menu open.
suite('Active Beads tree: a row id never encodes its state (bw-xcza)', () => {
  const node = (id: string, contextValue: string) => ({ id, label: id, description: '', tooltip: '', contextValue });

  test('AC1: the same bead keeps one id across state, terminal and manual changes', async () => {
    const store = setupStore();
    await store.refresh();
    const tree = activeBeadsTree(store);
    const values = ['session.in-session', 'session.needs-input', 'session.in-session-terminal', 'session.yours', 'session.yours-manual'];
    const ids = new Set(values.map((v) => tree.getTreeItem(node('bw-x', v)).id));
    assert.deepStrictEqual([...ids], ['bead:bw-x']);
  });

  test("AC1: through the real tree, no row id carries a state word", async () => {
    const issues = syntheticIssues();
    const before = new Map<string, string>();
    const store = new DispatchStore(
      { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
      () => PREFS,
    );
    const tree = activeBeadsTree(store);
    await store.refresh();
    const rows = () => tree.getChildren().flatMap((g) => tree.getChildren(g)).map((c) => tree.getTreeItem(c));
    for (const r of rows()) {
      before.set(String(r.label).split(' ')[0], String(r.id));
    }
    for (const [id, treeId] of before) {
      assert.ok(!treeId.includes('session.') && !treeId.includes('needsyou.session'), `${id}: ${treeId}`);
    }
  });

  test('AC2: an ask row and the same bead\'s own row, and its dependency-group copy, get distinct ids', () => {
    const store = setupStore();
    const tree = activeBeadsTree(store);
    const own = tree.getTreeItem(node('bw-a', 'session.in-session')).id;
    const dep = tree.getTreeItem({ ...node('bw-a', 'bead'), inDependencyGroup: true as const }).id;
    const ask = tree.getTreeItem({ ...node('bw-a', 'needsyou.asking'), treeId: 'needsyou.asking:bw-a:t1', ask: { beadId: 'bw-a', toolUseId: 't1' } } as never).id;
    assert.strictEqual(new Set([own, dep, ask]).size, 3, [own, dep, ask].join(' | '));
  });

  test('AC4: the Epics tree id is the bare node id, never a contextValue', () => {
    const store = setupStore();
    const tree = epicsTree(store);
    const a = tree.getTreeItem(node('bw-b', 'session.in-session') as never).id;
    const b = tree.getTreeItem(node('bw-b', 'session.needs-input') as never).id;
    assert.strictEqual(a, 'bw-b');
    assert.strictEqual(b, 'bw-b');
  });
});
