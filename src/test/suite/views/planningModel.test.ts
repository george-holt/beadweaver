import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, DispatchSnapshot, deriveDispatch } from '../../../dispatch/model/dispatch';
import { ALL_BOARD, BoardFilter, BoardView, NO_EPIC, ReadinessBucket, buildBoard, derivePlanning } from '../../../views/planningModel';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-05T00:00:00Z');
const AC = 'It works.';

const bead = (id: string, over: Partial<Issue> = {}): Issue => ({
  id,
  title: id,
  status: 'open',
  priority: 2,
  issueType: 'task',
  acceptanceCriteria: AC,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  dependencies: [],
  ...over,
});
const blocks = (on: string) => [{ dependsOnId: on, type: 'blocks' }];

// Epic A (open): a1 closed, a2 in_progress, a3 ready, a4 waits on a2 (one step), a5 waits on a4 (further out),
// feature af with child af.1 (nested, gated: no criteria); af itself is ready.
// Epic B (closed): b1, b2 closed.  No epic: n1 ready, n2 closed.
const fixture = (): Issue[] => [
  bead('ep-a', { issueType: 'epic', title: 'Epic A' }),
  bead('a1', { parent: 'ep-a', status: 'closed', updatedAt: '2026-10-03T00:00:00Z' }),
  bead('a2', { parent: 'ep-a', status: 'in_progress', updatedAt: '2026-10-04T00:00:00Z' }),
  bead('a3', { parent: 'ep-a' }),
  bead('a4', { parent: 'ep-a', dependencies: blocks('a3') }),
  bead('a5', { parent: 'ep-a', dependencies: blocks('a4') }),
  bead('af', { parent: 'ep-a', issueType: 'feature' }),
  bead('af.1', { parent: 'af', acceptanceCriteria: undefined }),
  bead('ep-b', { issueType: 'epic', title: 'Epic B', status: 'closed' }),
  bead('b1', { parent: 'ep-b', status: 'closed' }),
  bead('b2', { parent: 'ep-b', status: 'closed', updatedAt: '2026-10-02T00:00:00Z' }),
  bead('n1'),
  bead('n2', { status: 'closed' }),
];

const derive = (issues = fixture()) => {
  const snapshot: DispatchSnapshot = { issues, liveSessions: new Set(), now: NOW };
  const dispatch = deriveDispatch(snapshot, PREFS);
  return { dispatch, planning: derivePlanning(snapshot, dispatch) };
};
const epic = (id: string) => derive().planning.epics.find((e) => e.id === id)!;

suite('derivePlanning: epic progress and readiness buckets', () => {
  test('each epic’s counts equal a hand count per status', () => {
    // a1 done; a2 in progress; a3, af ready; a4, a5 waiting + af.1 gated = blocked.
    const a = epic('ep-a');
    assert.deepStrictEqual(
      { done: a.done, inProgress: a.inProgress, ready: a.ready, blocked: a.blocked, total: a.total, closed: a.closed },
      { done: 1, inProgress: 1, ready: 2, blocked: 3, total: 7, closed: false },
    );
    assert.strictEqual(a.percentDone, Math.round((1 / 7) * 100));
    assert.strictEqual(a.lastActivity, '2026-10-04T00:00:00Z');
  });

  test('a closed epic appears, with done = total', () => {
    const b = epic('ep-b');
    assert.ok(b, 'closed epic is listed');
    assert.strictEqual(b.closed, true);
    assert.strictEqual(b.done, 2);
    assert.strictEqual(b.total, 2);
    assert.strictEqual(b.percentDone, 100);
  });

  test('each epic carries its own bd priority, open or closed', () => {
    const { planning } = derive([
      bead('ep-a', { issueType: 'epic', title: 'Epic A', priority: 1 }),
      bead('ep-b', { issueType: 'epic', title: 'Epic B', status: 'closed', priority: 3 }),
    ]);
    assert.strictEqual(planning.epics.find((e) => e.id === 'ep-a')!.priority, 1);
    assert.strictEqual(planning.epics.find((e) => e.id === 'ep-b')!.priority, 3);
  });

  test('a bead nested under a child feature counts once toward its epic', () => {
    const { planning } = derive();
    const all = [...planning.epics, planning.noEpic];
    assert.strictEqual(all.reduce((n, e) => n + e.total, 0), 11, 'every work item counted exactly once overall');
    assert.strictEqual(epic('ep-a').total, 7);
  });

  test('beads with no epic land in the No-epic bucket', () => {
    const n = derive().planning.noEpic;
    assert.strictEqual(n.id, undefined);
    assert.deepStrictEqual({ done: n.done, ready: n.ready, total: n.total }, { done: 1, ready: 1, total: 2 });
  });

  test('every open work item lands in exactly one bucket, agreeing with dispatch tier and state', () => {
    const { dispatch, planning } = derive();
    assert.deepStrictEqual([...planning.buckets.keys()].sort(), dispatch.items.map((i) => i.id).sort());
    const expected: Record<string, ReadinessBucket> = {
      a2: 'in-flight',
      a3: 'ready-now',
      af: 'ready-now',
      n1: 'ready-now',
      'af.1': 'ready-gated',
      a4: 'one-step',
      a5: 'further-out',
    };
    for (const item of dispatch.items) {
      const b = planning.buckets.get(item.id);
      assert.strictEqual(b, expected[item.id], item.id);
      if (b === 'in-flight') assert.strictEqual(item.tier, 0);
      if (b === 'ready-now') assert.strictEqual(item.state, 'ready');
      if (b === 'ready-gated') assert.strictEqual(item.state, 'gated');
      if (b === 'one-step') assert.ok(item.state === 'waiting' && item.tier === 2);
      if (b === 'further-out') assert.ok(item.state === 'waiting' && item.tier > 2);
    }
  });

  test('draft and deferred items still get one bucket', () => {
    const { planning } = derive([bead('d1', { labels: ['draft'] }), bead('d2', { status: 'deferred' })]);
    assert.strictEqual(planning.buckets.get('d1'), 'ready-gated');
    assert.strictEqual(planning.buckets.get('d2'), 'further-out');
  });
});

suite('buildBoard: the Board tab (bw-1wr.3)', () => {
  const board = (filter: BoardFilter = ALL_BOARD, issues = fixture()) => {
    const { dispatch, planning } = derive(issues);
    return { dispatch, planning, view: buildBoard(planning, dispatch.items, filter) };
  };
  const columnOf = (view: BoardView, id: string) => view.columns.filter((c) => c.cards.some((card) => card.id === id)).map((c) => c.bucket);

  test('the five columns, in order', () => {
    assert.deepStrictEqual(
      board().view.columns.map((c) => c.label),
      ['In flight', 'Ready now', 'Ready-gated', 'One step', 'Further out'],
    );
  });

  test('each open work item appears in exactly one column, the one the model assigns', () => {
    const { dispatch, planning, view } = board();
    assert.deepStrictEqual([...view.ids].sort(), dispatch.items.map((i) => i.id).sort());
    for (const item of dispatch.items) {
      assert.deepStrictEqual(columnOf(view, item.id), [planning.buckets.get(item.id)], item.id);
    }
  });

  test('a gated card says which gate fails; a draft says it is a draft; other cards carry no gate', () => {
    const { view } = board(ALL_BOARD, [...fixture(), bead('d1', { labels: ['draft'] }), bead('g1', { labels: ['needs-design'] })]);
    const card = (id: string) => view.columns.flatMap((c) => c.cards).find((c) => c.id === id)!;
    assert.match(card('af.1').gate ?? '', /^criteria: /);
    assert.match(card('g1').gate ?? '', /^label: .*needs-design/);
    assert.strictEqual(card('d1').gate, 'draft: awaiting approval');
    assert.strictEqual(card('a3').gate, undefined);
    assert.strictEqual(card('a4').waitingOn, 1);
  });

  test('the epic filter shows exactly that epic’s items; No epic exactly the epic-less ones', () => {
    const { dispatch, view } = board({ epic: 'ep-a', type: 'all' });
    assert.deepStrictEqual([...view.ids].sort(), dispatch.items.filter((i) => i.epicId === 'ep-a').map((i) => i.id).sort());
    assert.deepStrictEqual(board({ epic: NO_EPIC, type: 'all' }).view.ids, ['n1']);
  });

  test('the type filter shows exactly the items of that type', () => {
    const { view } = board({ epic: 'all', type: 'feature' });
    assert.deepStrictEqual(view.ids, ['af']);
    assert.deepStrictEqual(board({ epic: 'ep-a', type: 'task' }).view.ids.sort(), ['a2', 'a3', 'a4', 'a5', 'af.1']);
  });

  test('the options name only epics and types that have open work; a stale filter falls back to all', () => {
    const { view } = board({ epic: 'ep-b', type: 'bug' });
    assert.deepStrictEqual(view.epicOptions, [{ id: 'ep-a', title: 'Epic A' }, { id: NO_EPIC, title: 'No epic' }]);
    assert.deepStrictEqual(view.typeOptions, ['feature', 'task']);
    assert.deepStrictEqual(view.filter, ALL_BOARD);
    assert.strictEqual(view.ids.length, 7);
  });
});
