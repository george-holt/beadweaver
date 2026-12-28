import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, DispatchSnapshot, deriveDispatch } from '../../../dispatch/model/dispatch';
import { ALL_BOARD, BoardFilter, BoardView, BurnupPoint, LedgerView, NO_EPIC, ReadinessBucket, SwimlanesView, buildBoard, buildBurnup, buildLedger, buildOptions, buildSwimlanes, derivePlanning } from '../../../views/planningModel';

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

suite('derivePlanning: closed beads handed over in snapshot.closed (bw-gpfr)', () => {
  // A closed feature with an open child: the child reaches its epic only through a closed bead.
  const all = (): Issue[] => [...fixture(), bead('cf', { parent: 'ep-a', issueType: 'feature', status: 'closed' }), bead('cf.1', { parent: 'cf' })];
  const planningOf = (issues: Issue[], closed?: Issue[]) => {
    const snapshot: DispatchSnapshot = { issues, closed, liveSessions: new Set(), now: NOW };
    const { epics, noEpic } = derivePlanning(snapshot, deriveDispatch(snapshot, PREFS));
    return { epics, noEpic };
  };
  const open = () => all().filter((i) => i.status !== 'closed');
  const closed = () => all().filter((i) => i.status === 'closed');

  test('finished work shows in the done count, the percent and the burn-up’s closed line', () => {
    const { epics, noEpic } = planningOf(open(), closed());
    const a = epics.find((e) => e.id === 'ep-a')!;
    assert.deepStrictEqual({ done: a.done, total: a.total, percentDone: a.percentDone }, { done: 2, total: 9, percentDone: 22 });
    assert.strictEqual(a.burnup[a.burnup.length - 1].closed, 2);
    const b = epics.find((e) => e.id === 'ep-b')!;
    assert.deepStrictEqual({ closed: b.closed, done: b.done, total: b.total }, { closed: true, done: 2, total: 2 });
    assert.strictEqual(noEpic.done, 1);
  });

  test('the numbers are the same however the store was read, and no bead counts twice', () => {
    const joined = planningOf(all());
    assert.deepStrictEqual(planningOf(open(), closed()), joined);
    assert.deepStrictEqual(planningOf(all(), closed()), joined);
  });
});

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

  test('gated and deferred items still get one bucket', () => {
    const { planning } = derive([bead('d1', { labels: ['needs-design'] }), bead('d2', { status: 'deferred' })]);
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
      ['Working', 'Ready', 'Needs setup', 'Waiting on other beads', 'Later'],
    );
  });

  test('each open work item appears in exactly one column, the one the model assigns', () => {
    const { dispatch, planning, view } = board();
    assert.deepStrictEqual([...view.ids].sort(), dispatch.items.map((i) => i.id).sort());
    for (const item of dispatch.items) {
      assert.deepStrictEqual(columnOf(view, item.id), [planning.buckets.get(item.id)], item.id);
    }
  });

  test('a gated card says which gate fails; other cards carry no gate', () => {
    const { view } = board(ALL_BOARD, [...fixture(), bead('g1', { labels: ['needs-design'] })]);
    const card = (id: string) => view.columns.flatMap((c) => c.cards).find((c) => c.id === id)!;
    assert.match(card('af.1').gate ?? '', /^criteria: /);
    assert.match(card('g1').gate ?? '', /^label: .*needs-design/);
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

suite('buildSwimlanes: epic lanes by steps-to-ready (bw-1wr.4)', () => {
  // Epic X (P1): x1 in progress, x2 ready, x3 waits on x2, x4 waits on x3, x5 waits on x4.
  // Epic Y (P2): y1 waits on x2 (cross-epic), y2 waits on y1 (same epic), y3 waits on n1 (cross to No epic).
  // Epic Z (P3) has only closed work, so no lane. n1 ready, n2 waits on y2 (cross-epic), n3 waits on a closed bead (met).
  const issues = (over: { x?: number; y?: number } = {}): Issue[] => [
    bead('ep-x', { issueType: 'epic', title: 'Epic X', priority: over.x ?? 1 }),
    bead('ep-y', { issueType: 'epic', title: 'Epic Y', priority: over.y ?? 2 }),
    bead('ep-z', { issueType: 'epic', title: 'Epic Z', priority: 3 }),
    bead('x1', { parent: 'ep-x', status: 'in_progress' }),
    bead('x2', { parent: 'ep-x' }),
    bead('x3', { parent: 'ep-x', dependencies: blocks('x2') }),
    bead('x4', { parent: 'ep-x', dependencies: blocks('x3') }),
    bead('x5', { parent: 'ep-x', dependencies: blocks('x4') }),
    bead('y1', { parent: 'ep-y', dependencies: blocks('x2') }),
    bead('y2', { parent: 'ep-y', dependencies: blocks('y1') }),
    bead('y3', { parent: 'ep-y', dependencies: blocks('n1') }),
    bead('z1', { parent: 'ep-z', status: 'closed' }),
    bead('n1'),
    bead('n2', { dependencies: blocks('y2') }),
    bead('n3', { dependencies: blocks('z1') }),
  ];
  const lanes = (list = issues(), selectedId?: string) => {
    const { dispatch } = derive(list);
    return { dispatch, view: buildSwimlanes(dispatch.epics, dispatch.items, selectedId) };
  };
  const stepOf = (view: SwimlanesView, id: string) =>
    view.lanes.flatMap((l) => l.columns.flatMap((cards, step) => (cards.some((c) => c.id === id) ? [step] : [])));

  test('lanes follow the epic order (epic bd priority), No epic last; an epic with no open work has no lane', () => {
    const { dispatch, view } = lanes();
    assert.deepStrictEqual(view.lanes.map((l) => l.id), ['ep-x', 'ep-y', NO_EPIC]);
    assert.deepStrictEqual(view.lanes.map((l) => l.title), ['Epic X', 'Epic Y', 'No epic']);
    assert.deepStrictEqual(view.lanes.slice(0, 2).map((l) => l.id), dispatch.epics.filter((e) => e.open > 0).map((e) => e.id));
  });

  test('reordering the epics (their priority) reorders the lanes', () => {
    assert.deepStrictEqual(lanes(issues({ x: 3, y: 0 })).view.lanes.map((l) => l.id), ['ep-y', 'ep-x', NO_EPIC]);
  });

  test('the four columns: in flight, ready, 2, 3+', () => {
    assert.deepStrictEqual(lanes().view.columnLabels, ['Working', 'Ready', 'Waiting on other beads', 'Later']);
  });

  test('a bead sits in exactly one cell: its epic’s lane, the column of its readiness step (the dispatch tier)', () => {
    const { dispatch, view } = lanes();
    assert.deepStrictEqual([...view.ids].sort(), dispatch.items.map((i) => i.id).sort());
    for (const item of dispatch.items) {
      assert.deepStrictEqual(stepOf(view, item.id), [item.tier], item.id);
    }
    const expected: Record<string, number> = { x1: 0, x2: 1, x3: 2, x4: 3, x5: 3, y1: 2, y2: 3, y3: 2, n1: 1, n2: 3, n3: 1 };
    for (const [id, step] of Object.entries(expected)) {
      assert.deepStrictEqual(stepOf(view, id), [step], id);
    }
    assert.deepStrictEqual(view.lanes.find((l) => l.id === 'ep-y')!.columns.flat().map((c) => c.id).sort(), ['y1', 'y2', 'y3']);
  });

  test('every cross-epic unmet blocks edge is listed, blocker to waiter, and only those', () => {
    const { view } = lanes();
    assert.deepStrictEqual(view.edges, [
      { from: 'n1', to: 'y3' },
      { from: 'x2', to: 'y1' },
      { from: 'y2', to: 'n2' },
    ]);
  });

  test('a bead whose epic is not open rides in the No-epic lane, and its edges count as cross-epic from there', () => {
    const list = [...issues(), bead('ep-done', { issueType: 'epic', status: 'closed' }), bead('d1', { parent: 'ep-done', dependencies: blocks('n1') })];
    const { view } = lanes(list);
    assert.ok(view.lanes.find((l) => l.id === NO_EPIC)!.columns.flat().some((c) => c.id === 'd1'));
    assert.ok(!view.edges.some((e) => e.to === 'd1'), 'n1 → d1 stays inside the No-epic lane');
  });

  test('the selection is marked on its card, and dropped when it is not on the lanes', () => {
    const { view } = lanes(issues(), 'y1');
    assert.strictEqual(view.selected, 'y1');
    assert.deepStrictEqual(view.lanes.flatMap((l) => l.columns.flat()).filter((c) => c.selected).map((c) => c.id), ['y1']);
    assert.strictEqual(lanes(issues(), 'z1').view.selected, undefined);
  });
});

suite('buildLedger: the value ledger and idle-value gauge (bw-1wr.17)', () => {
  const rank = (value?: number, flywheel: number | undefined = value) => ({
    metadata: { ...(value !== undefined && { rank_value: value }), ...(flywheel !== undefined && { rank_flywheel: flywheel }) },
  });
  // r1 value 5, r2 value 2, r3 unjudged: all ready. w1 value 4 and w2 value 1 hold slots (dispatch-running). h1 waits on r1.
  const issues = (): Issue[] => [
    bead('r1', rank(5)),
    bead('r2', rank(2)),
    bead('r3'),
    bead('w1', { ...rank(4), status: 'in_progress', labels: ['dispatch-running'] }),
    bead('w2', { ...rank(1), status: 'in_progress', labels: ['dispatch-running'] }),
    bead('h1', { ...rank(5), dependencies: blocks('r1') }),
  ];
  const ledger = (list = issues(), cap = PREFS.cap) => {
    const { dispatch, planning } = derive(list);
    return buildLedger(planning, dispatch.items, cap);
  };
  const block = (view: LedgerView, id: string) => view.blocks.find((b) => b.id === id)!;

  test('ledger: block areas are proportional to value', () => {
    const view = ledger();
    assert.deepStrictEqual(view.blocks.map((b) => b.id).sort(), ['r1', 'r2', 'r3', 'w1', 'w2']);
    assert.strictEqual(block(view, 'r1').area / block(view, 'r2').area, 5 / 2);
    assert.strictEqual(block(view, 'w1').area / block(view, 'w2').area, 4);
    assert.strictEqual(block(view, 'r3').value, 3, 'an unjudged bead is sized at the score default');
    assert.ok(Math.abs(view.blocks.reduce((n, b) => n + b.area, 0) - 1) < 1e-9, 'areas are shares of the whole');
  });

  test('ledger: idle count is cap minus in-session; value waiting sums eligible beads not started', () => {
    const view = ledger();
    assert.strictEqual(view.inSession, 2);
    assert.strictEqual(view.idle, 1);
    assert.strictEqual(view.valueWaiting, 5 + 2 + 3, 'ready beads only: not the in-session ones, not the waiting h1');
    assert.strictEqual(view.line, '1 slot idle, 10 value waiting');
    assert.strictEqual(ledger(issues(), 5).idle, 3);
    assert.strictEqual(ledger(issues(), 5).line, '3 slots idle, 10 value waiting');
    assert.strictEqual(ledger(issues(), 1).idle, 0, 'never negative when over the cap');
  });

  test('ledger: unjudged beads are flagged so the tab hatches them', () => {
    const view = ledger();
    assert.deepStrictEqual(view.blocks.filter((b) => b.unjudged).map((b) => b.id), ['r3']);
    assert.strictEqual(view.unjudged, 1);
    assert.strictEqual(block(view, 'w1').inSession, true);
    assert.strictEqual(block(view, 'r1').inSession, false);
  });

  test('ledger: nothing eligible or running gives an empty strip', () => {
    const view = ledger([], 3);
    assert.deepStrictEqual(view.blocks, []);
    assert.strictEqual(view.line, '3 slots idle, 0 value waiting');
  });
});

suite('buildOptions: option cards with forgone value (bw-1wr.18)', () => {
  const rank = (value: number, stack?: string) => ({ metadata: { rank_value: value, rank_flywheel: value, ...(stack !== undefined && { stack_rank: stack }) } });
  // Ready: c1 value 2 (rank b), c2 value 5 (rank c), c3 value 4 (rank d), c4 value 1 (rank e). h1 waits on c2.
  const issues = (): Issue[] => [
    bead('c4', rank(1, 'e')),
    bead('c2', rank(5, 'c')),
    bead('c1', rank(2, 'b')),
    bead('c3', rank(4, 'd')),
    bead('h1', { ...rank(5, 'f'), dependencies: blocks('c2') }),
  ];
  const options = (n?: number, list = issues()) => {
    const { dispatch, planning } = derive(list);
    return buildOptions(planning, dispatch.items, n);
  };

  test('option cards follow stack-rank order, the top N only', () => {
    assert.deepStrictEqual(options().cards.map((c) => c.id), ['c1', 'c2', 'c3', 'c4']);
    assert.deepStrictEqual(options(2).cards.map((c) => c.id), ['c1', 'c2']);
    assert.ok(!options().cards.some((c) => c.id === 'h1'), 'a waiting bead is not eligible');
  });

  test('option cards: forgone value is the best alternative minus its own, floored at 0', () => {
    const by = Object.fromEntries(options().cards.map((c) => [c.id, c.forgone]));
    assert.deepStrictEqual(by, { c1: 3, c2: 0, c3: 1, c4: 4 });
  });

  test('option cards: forgone value counts only the alternatives shown', () => {
    assert.deepStrictEqual(options(1).cards.map((c) => c.forgone), [0], 'a lone card has no alternative');
    assert.deepStrictEqual(options(2).cards.map((c) => c.forgone), [3, 0], 'c3 and c4 are not shown, so they are not alternatives');
  });

  test('option cards carry value, OPENS count and the unjudged flag', () => {
    const c2 = options().cards.find((c) => c.id === 'c2')!;
    assert.strictEqual(c2.value, 5);
    assert.strictEqual(c2.opens, 1);
    assert.strictEqual(c2.unjudged, false);
    const bare = options(5, [bead('u1')]).cards[0];
    assert.strictEqual(bare.value, 3);
    assert.strictEqual(bare.unjudged, true);
  });

  test('option cards: nothing eligible gives no cards', () => {
    assert.deepStrictEqual(options(5, []).cards, []);
  });
});

suite('buildBurnup: an epic’s created and closed counts over time (bw-1wr.5)', () => {
  const series = (points: BurnupPoint[]) => points.map((p) => `${p.day} ${p.created}/${p.closed}`);

  test('one cumulative point per day from the first creation to now, closes on their closedAt day', () => {
    const points = buildBurnup(
      [
        bead('x1', { createdAt: '2026-10-01T09:00:00Z', status: 'closed', closedAt: '2026-10-03T12:00:00Z' }),
        bead('x2', { createdAt: '2026-10-02T23:59:00Z' }),
        bead('x3', { createdAt: '2026-10-02T01:00:00Z', status: 'closed', closedAt: '2026-10-02T02:00:00Z' }),
      ],
      NOW,
    );
    assert.deepStrictEqual(series(points), ['2026-10-01 1/0', '2026-10-02 3/1', '2026-10-03 3/2', '2026-10-04 3/2', '2026-10-05 3/2']);
  });

  test('created and closed never step down, and closed never exceeds created, for every epic in the fixture', () => {
    const { planning } = derive();
    for (const e of [...planning.epics, planning.noEpic]) {
      assert.ok(e.burnup.length > 0, `${e.title} has a burn-up`);
      e.burnup.forEach((p, k) => {
        const prev = e.burnup[k - 1];
        assert.ok(p.closed <= p.created, `${e.title} ${p.day}: closed ${p.closed} ≤ created ${p.created}`);
        if (prev) {
          assert.ok(p.created >= prev.created && p.closed >= prev.closed, `${e.title} ${p.day} is monotonic`);
          assert.ok(Date.parse(p.day) > Date.parse(prev.day), `${e.title} days ascend`);
        }
      });
    }
  });

  test('a close dated before its own creation counts on the creation day, so the series stays monotonic', () => {
    const points = buildBurnup([bead('x1', { createdAt: '2026-10-03T00:00:00Z', status: 'closed', closedAt: '2026-10-02T00:00:00Z' })], NOW);
    assert.deepStrictEqual(series(points), ['2026-10-03 1/1', '2026-10-04 1/1', '2026-10-05 1/1']);
  });

  test('the last point equals the epic’s current total and done, for every epic in the fixture', () => {
    const { planning } = derive();
    for (const e of [...planning.epics, planning.noEpic]) {
      const last = e.burnup[e.burnup.length - 1];
      assert.deepStrictEqual({ day: last.day, created: last.created, closed: last.closed }, { day: '2026-10-05', created: e.total, closed: e.done }, e.title);
    }
  });

  test('a bead with no usable date still counts, on the last day, so the last point still equals total and done', () => {
    const points = buildBurnup(
      [bead('x1', { createdAt: '2026-10-04T00:00:00Z' }), bead('x2', { createdAt: undefined, updatedAt: undefined, status: 'closed' }), bead('x3', { createdAt: 'garbage' })],
      NOW,
    );
    assert.deepStrictEqual(series(points), ['2026-10-04 1/0', '2026-10-05 3/1']);
  });

  test('a work item dated after now extends the series to that day; no work items, no points', () => {
    assert.deepStrictEqual(series(buildBurnup([bead('x1', { createdAt: '2026-10-06T00:00:00Z' })], NOW)), ['2026-10-06 1/0']);
    assert.deepStrictEqual(buildBurnup([], NOW), []);
  });

  test('reopened-bead rule: a reopened bead counts as created only; a re-closed one counts once, on its latest closedAt', () => {
    // bd reopen clears closed_at: a reopened bead is open with no closedAt, whatever it was before.
    const reopened = bead('x1', { createdAt: '2026-10-01T00:00:00Z', status: 'open', closedAt: undefined, updatedAt: '2026-10-03T00:00:00Z' });
    const reclosed = bead('x2', { createdAt: '2026-10-01T00:00:00Z', status: 'closed', closedAt: '2026-10-04T00:00:00Z', updatedAt: '2026-10-04T00:00:00Z' });
    // An open bead carrying a stale closedAt (not something bd writes) is still not closed.
    const staleOpen = bead('x3', { createdAt: '2026-10-01T00:00:00Z', status: 'in_progress', closedAt: '2026-10-02T00:00:00Z' });
    assert.deepStrictEqual(series(buildBurnup([reopened, reclosed, staleOpen], NOW)), [
      '2026-10-01 3/0',
      '2026-10-02 3/0',
      '2026-10-03 3/0',
      '2026-10-04 3/1',
      '2026-10-05 3/1',
    ]);
  });

  test('a closed bead without closedAt falls back to its updatedAt day', () => {
    const points = buildBurnup([bead('x1', { createdAt: '2026-10-01T00:00:00Z', status: 'closed', closedAt: undefined, updatedAt: '2026-10-02T10:00:00Z' })], NOW);
    assert.deepStrictEqual(series(points).slice(0, 2), ['2026-10-01 1/0', '2026-10-02 1/1']);
  });
});
