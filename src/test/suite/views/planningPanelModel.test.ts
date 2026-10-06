import * as assert from 'assert';
import { EpicProgress, PlanningModel } from '../../../views/planningModel';
import { buildPlanningView } from '../../../views/planningPanelModel';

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
  ...over,
});

const model = (epics: EpicProgress[]): PlanningModel => ({
  epics,
  noEpic: { title: 'No epic', closed: false, done: 0, inProgress: 0, blocked: 0, ready: 0, total: 0, percentDone: 0 },
  buckets: new Map(),
});

suite('buildPlanningView', () => {
  test('the No-epic bucket never appears: only real epics are rows', () => {
    const view = buildPlanningView(model([epic()]), true, 'priority');
    assert.deepStrictEqual(view.epics.map((e) => e.id), ['bw-e1']);
  });

  test('Include closed off hides closed epics; on shows them', () => {
    const epics = [epic({ id: 'bw-open' }), epic({ id: 'bw-closed', closed: true })];
    assert.deepStrictEqual(buildPlanningView(model(epics), false, 'priority').epics.map((e) => e.id), ['bw-open']);
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'priority').epics.map((e) => e.id), ['bw-open', 'bw-closed'].sort());
  });

  test('sort by priority: most urgent (lowest number) first', () => {
    const epics = [epic({ id: 'bw-a', priority: 3 }), epic({ id: 'bw-b', priority: 0 }), epic({ id: 'bw-c', priority: 2 })];
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'priority').epics.map((e) => e.id), ['bw-b', 'bw-c', 'bw-a']);
  });

  test('sort by percent done: most complete first', () => {
    const epics = [epic({ id: 'bw-a', percentDone: 10 }), epic({ id: 'bw-b', percentDone: 90 }), epic({ id: 'bw-c', percentDone: 50 })];
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'percentDone').epics.map((e) => e.id), ['bw-b', 'bw-c', 'bw-a']);
  });

  test('sort by last activity: most recent first; an epic with none sorts last', () => {
    const epics = [
      epic({ id: 'bw-a', lastActivity: '2026-10-01T00:00:00Z' }),
      epic({ id: 'bw-b', lastActivity: '2026-10-05T00:00:00Z' }),
      epic({ id: 'bw-c' }),
    ];
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'lastActivity').epics.map((e) => e.id), ['bw-b', 'bw-a', 'bw-c']);
  });

  test('ties break by id, so the order is deterministic', () => {
    const epics = [epic({ id: 'bw-b', priority: 1 }), epic({ id: 'bw-a', priority: 1 })];
    assert.deepStrictEqual(buildPlanningView(model(epics), true, 'priority').epics.map((e) => e.id), ['bw-a', 'bw-b']);
  });

  test('ids lists exactly the rows shown, for the host to validate a click against', () => {
    const epics = [epic({ id: 'bw-open' }), epic({ id: 'bw-closed', closed: true })];
    assert.deepStrictEqual(buildPlanningView(model(epics), false, 'priority').ids, ['bw-open']);
  });

  test('echoes includeClosed and sort back, for the page to render its controls', () => {
    const view = buildPlanningView(model([epic()]), true, 'lastActivity');
    assert.strictEqual(view.includeClosed, true);
    assert.strictEqual(view.sort, 'lastActivity');
  });
});
