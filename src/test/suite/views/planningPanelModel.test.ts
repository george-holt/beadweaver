import * as assert from 'assert';
import { DispatchItem } from '../../../dispatch/model/dispatch';
import { ALL_BOARD, BoardView, EpicProgress, PlanningModel } from '../../../views/planningModel';
import { GoalBackView, buildGoalBackView, buildPlanningView } from '../../../views/planningPanelModel';

const noGoalBack: GoalBackView = { candidates: [], slots: 1 };
const noBoard: BoardView = { columns: [], filter: ALL_BOARD, epicOptions: [], typeOptions: [], ids: [] };

const item = (id: string, unmet: string[] = [], title = `T ${id}`): DispatchItem =>
  ({ id, title, unmet } as unknown as DispatchItem);

const epic = (over: Partial<EpicProgress> = {}): EpicProgress => ({
  id: 'bw-e1',
  title: 'Epic',
  closed: false,
  priority: 2,
  done: 0,
  inProgress: 0,
  blocked: 0,
  ready: 0,
  total: 0,
  percentDone: 0,
  burnup: [],
  ...over,
});

const model = (epics: EpicProgress[]): PlanningModel => ({
  epics,
  noEpic: { title: 'No epic', closed: false, done: 0, inProgress: 0, blocked: 0, ready: 0, total: 0, percentDone: 0, burnup: [] },
  buckets: new Map(),
});

suite('buildPlanningView', () => {
  test('the No-epic bucket never appears: only real epics are rows', () => {
    const view = buildPlanningView(model([epic()]), true, 'priority', noGoalBack, noBoard);
    assert.deepStrictEqual(view.epics.map((e) => e.id), ['bw-e1']);
  });

  test('Include closed off hides closed epics; on shows them', () => {
    const epics = [epic({ id: 'bw-open' }), epic({ id: 'bw-closed', closed: true })];
    assert.deepStrictEqual(buildPlanningView(model(epics), false, 'priority', noGoalBack, noBoard).epics.map((e) => e.id), ['bw-open']);
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'priority', noGoalBack, noBoard).epics.map((e) => e.id), ['bw-open', 'bw-closed'].sort());
  });

  test('sort by priority: most urgent (lowest number) first', () => {
    const epics = [epic({ id: 'bw-a', priority: 3 }), epic({ id: 'bw-b', priority: 0 }), epic({ id: 'bw-c', priority: 2 })];
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'priority', noGoalBack, noBoard).epics.map((e) => e.id), ['bw-b', 'bw-c', 'bw-a']);
  });

  test('sort by percent done: most complete first', () => {
    const epics = [epic({ id: 'bw-a', percentDone: 10 }), epic({ id: 'bw-b', percentDone: 90 }), epic({ id: 'bw-c', percentDone: 50 })];
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'percentDone', noGoalBack, noBoard).epics.map((e) => e.id), ['bw-b', 'bw-c', 'bw-a']);
  });

  test('sort by last activity: most recent first; an epic with none sorts last', () => {
    const epics = [
      epic({ id: 'bw-a', lastActivity: '2026-10-01T00:00:00Z' }),
      epic({ id: 'bw-b', lastActivity: '2026-10-05T00:00:00Z' }),
      epic({ id: 'bw-c' }),
    ];
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'lastActivity', noGoalBack, noBoard).epics.map((e) => e.id), ['bw-b', 'bw-a', 'bw-c']);
  });

  test('ties break by id, so the order is deterministic', () => {
    const epics = [epic({ id: 'bw-b', priority: 1 }), epic({ id: 'bw-a', priority: 1 })];
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'priority', noGoalBack, noBoard).epics.map((e) => e.id), ['bw-a', 'bw-b']);
  });

  // bw-tjpj: each key has two directions; reversing flips the key's order only, never the id tie-break.
  const rows = [
    epic({ id: 'bw-a', priority: 3, percentDone: 10, lastActivity: '2026-10-05T00:00:00Z' }),
    epic({ id: 'bw-b', priority: 0, percentDone: 90 }),
    epic({ id: 'bw-d', priority: 2, percentDone: 50, lastActivity: '2026-10-01T00:00:00Z' }),
    epic({ id: 'bw-c', priority: 2, percentDone: 50, lastActivity: '2026-10-01T00:00:00Z' }),
  ];
  for (const [key, initial, order, reversedOrder] of [
    ['priority', 'asc', ['bw-b', 'bw-c', 'bw-d', 'bw-a'], ['bw-a', 'bw-c', 'bw-d', 'bw-b']],
    ['percentDone', 'desc', ['bw-b', 'bw-c', 'bw-d', 'bw-a'], ['bw-a', 'bw-c', 'bw-d', 'bw-b']],
    ['lastActivity', 'desc', ['bw-a', 'bw-c', 'bw-d', 'bw-b'], ['bw-b', 'bw-c', 'bw-d', 'bw-a']],
  ] as const) {
    test(`sort by ${key}: ${initial} by default, the other way reversed, ties in id order both ways`, () => {
      const build = (reversed?: boolean) => buildPlanningView(model(rows), true, key, noGoalBack, noBoard, undefined, undefined, undefined, reversed);
      assert.deepStrictEqual(build().epics.map((e) => e.id), order);
      assert.strictEqual(build().sortDirection, initial);
      assert.deepStrictEqual(build(true).epics.map((e) => e.id), reversedOrder);
      assert.strictEqual(build(true).sortDirection, initial === 'asc' ? 'desc' : 'asc');
    });
  }

  test('ids lists exactly the rows shown, for the host to validate a click against', () => {
    const epics = [epic({ id: 'bw-open' }), epic({ id: 'bw-closed', closed: true })];
    assert.deepStrictEqual(buildPlanningView(model(epics), false, 'priority', noGoalBack, noBoard).ids, ['bw-open']);
  });

  test('echoes includeClosed and sort back, for the page to render its controls', () => {
    const view = buildPlanningView(model([epic()]), true, 'lastActivity', noGoalBack, noBoard);
    assert.strictEqual(view.includeClosed, true);
    assert.strictEqual(view.sort, 'lastActivity');
  });
});

suite('buildGoalBackView', () => {
  test('candidates list every item, sorted by id, whether or not a target is picked', () => {
    const items = [item('bw-b'), item('bw-a')];
    const view = buildGoalBackView(items, undefined, 3);
    assert.deepStrictEqual(view.candidates.map((c) => c.id), ['bw-a', 'bw-b']);
    assert.strictEqual(view.selected, undefined);
  });

  test('picking a target computes its route, waves and untouched count', () => {
    const items = [item('bw-a'), item('bw-b', ['bw-a']), item('bw-c', ['bw-b']), item('bw-x')];
    const view = buildGoalBackView(items, 'bw-c', 10);
    assert.strictEqual(view.selected?.target, 'bw-c');
    assert.deepStrictEqual(view.selected?.route, ['bw-a', 'bw-b']);
    assert.strictEqual(view.selected?.untouched, 1);
  });

  test('a target id that is not an open item (closed, or stale from a reload) has no selection', () => {
    const items = [item('bw-a')];
    const view = buildGoalBackView(items, 'bw-gone', 3);
    assert.strictEqual(view.selected, undefined);
  });

  test('slots is echoed back for the page to show the cap it is planning against', () => {
    const view = buildGoalBackView([item('bw-a')], undefined, 4);
    assert.strictEqual(view.slots, 4);
  });
});
