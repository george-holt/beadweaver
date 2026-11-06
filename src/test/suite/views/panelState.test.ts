import * as assert from 'assert';
import { DEFAULT_DISPATCH_STATE, isDispatchTab, isPlanningTab, DEFAULT_PLANNING_STATE, restoreDispatchState, restorePlanningState } from '../../../views/panelState';

suite('panel state restore across a reload (bw-1wr.12)', () => {
  const known = { beadIds: ['bw-a', 'bw-b', 'bw-e'], epicIds: ['bw-e'] };

  test('a saved Dispatch state whose bead and epic still exist comes back whole', () => {
    const saved = { selectedBeadId: 'bw-a', focusEpicId: 'bw-e', tab: 'dependencies' };
    assert.deepStrictEqual(restoreDispatchState(saved, known), saved);
  });

  test('bw-rdad AC3: saved tab \'dispatch\' + a centre restores to that centre\'s tab; \'now\' to Now; anything else to the default', () => {
    for (const centre of ['graph', 'dependencies', 'focus', 'matrix', 'list']) {
      assert.strictEqual(restoreDispatchState({ tab: 'dispatch', centre }, known).tab, centre);
    }
    assert.strictEqual(restoreDispatchState({ tab: 'dispatch' }, known).tab, 'graph', 'no saved centre: Graph');
    assert.strictEqual(restoreDispatchState({ tab: 'dispatch', centre: 'bogus' }, known).tab, 'graph');
    assert.strictEqual(restoreDispatchState({ tab: 'now' }, known).tab, 'now');
    for (const tab of ['map', 'bogus', 7, undefined, null]) {
      assert.strictEqual(restoreDispatchState({ tab }, known).tab, 'now', String(tab));
    }
  });

  test('a selected bead or focused epic that no longer exists is dropped silently; the rest survives', () => {
    const restored = restoreDispatchState({ selectedBeadId: 'bw-gone', focusEpicId: 'bw-gone-epic', tab: 'matrix' }, known);
    assert.deepStrictEqual(restored, { tab: 'matrix' });
  });

  test('a focused id that is a bead but not an epic is dropped', () => {
    assert.strictEqual(restoreDispatchState({ focusEpicId: 'bw-a' }, known).focusEpicId, undefined);
  });

  test('nothing saved, or anything malformed, falls back to the defaults part by part', () => {
    for (const raw of [undefined, null, 'x', 42, []]) {
      assert.deepStrictEqual(restoreDispatchState(raw, known), DEFAULT_DISPATCH_STATE);
    }
    assert.deepStrictEqual(restoreDispatchState({ selectedBeadId: 7, focusEpicId: {}, tab: 'nope' }, known), DEFAULT_DISPATCH_STATE);
  });

  test("a tab of 'map' saved before the Epic map tab was removed (bw-fxgb) falls back to the default tab, without error, and keeps the rest", () => {
    assert.deepStrictEqual(restoreDispatchState({ tab: 'map', epicFilter: 'in-flight', selectedBeadId: 'bw-a' }, known), { selectedBeadId: 'bw-a', tab: DEFAULT_DISPATCH_STATE.tab });
    assert.strictEqual(isDispatchTab('map'), false);
  });

  test('a saved Planning state with a still-open goal-back target comes back whole', () => {
    const saved = { tab: 'goalback', includeClosed: true, sort: 'lastActivity', goalBackTarget: 'bw-b' };
    assert.deepStrictEqual(restorePlanningState(saved, { itemIds: ['bw-a', 'bw-b'] }), saved);
  });

  test('a goal-back target that no longer exists is dropped silently; tab and filters survive', () => {
    assert.deepStrictEqual(restorePlanningState({ tab: 'goalback', includeClosed: true, sort: 'percentDone', goalBackTarget: 'bw-gone' }, { itemIds: ['bw-a'] }), {
      tab: 'goalback',
      includeClosed: true,
      sort: 'percentDone',
    });
  });

  test("'ledger' is a Planning tab and is restored across reloads (bw-1wr.17)", () => {
    assert.strictEqual(isPlanningTab('ledger'), true);
    const saved = { tab: 'ledger', includeClosed: false, sort: 'priority' };
    assert.deepStrictEqual(restorePlanningState(saved, { itemIds: [] }), saved);
  });

  test("panelState: 'options' is a Planning tab and is restored across reloads (bw-1wr.18)", () => {
    assert.strictEqual(isPlanningTab('options'), true);
    const saved = { tab: 'options', includeClosed: false, sort: 'priority' };
    assert.deepStrictEqual(restorePlanningState(saved, { itemIds: [] }), saved);
  });

  test('malformed Planning state falls back to the defaults part by part', () => {
    for (const raw of [undefined, null, 'x', []]) {
      assert.deepStrictEqual(restorePlanningState(raw, { itemIds: [] }), DEFAULT_PLANNING_STATE);
    }
    assert.deepStrictEqual(restorePlanningState({ tab: 'swimlanes', includeClosed: 'yes', sort: 'size', goalBackTarget: 3, boardEpic: 4, boardType: false }, { itemIds: [] }), DEFAULT_PLANNING_STATE);
  });
});
