import * as assert from 'assert';
import { DepViewState, INITIAL_DEP_VIEW_STATE, SEEK_MARGIN, ZOOM_MAX, ZOOM_MIN, depViewReducer, restoreDepViewState, seekTarget } from '../../../views/dependencyViewState';
import { centreForOpenedEpic } from '../../../views/centreView';

suite('dependency view state: seeking a group (bw-uczr.16)', () => {
  const content = { width: 5000, height: 4000 };
  const viewport = { width: 800, height: 600 };

  test('the scroll target puts the group at the top-left, below the header the canvas sits under', () => {
    const t = seekTarget({ x: 1200, y: 900 }, { x: 10, y: 80 }, content, viewport);
    assert.deepStrictEqual(t, { left: 10 + 1200 - SEEK_MARGIN, top: 80 + 900 - SEEK_MARGIN });
  });

  test('a group at the origin clamps to zero rather than scrolling negative', () => {
    assert.deepStrictEqual(seekTarget({ x: 0, y: 0 }, { x: 0, y: 0 }, content, viewport), { left: 0, top: 0 });
  });

  test('a group near the far edge clamps to the last scrollable position', () => {
    const t = seekTarget({ x: 4900, y: 3900 }, { x: 0, y: 50 }, content, viewport);
    assert.deepStrictEqual(t, { left: 5000 - 800, top: 4000 - 600 });
  });

  test('content smaller than the viewport never scrolls', () => {
    assert.deepStrictEqual(seekTarget({ x: 300, y: 200 }, { x: 0, y: 40 }, { width: 500, height: 400 }, viewport), { left: 0, top: 0 });
  });

  test('an epic opened from the sidebar stays in Dependencies when it is showing, and goes to Graph from any other view', () => {
    assert.strictEqual(centreForOpenedEpic('dependencies'), 'dependencies');
    for (const c of ['graph', 'focus', 'matrix', 'list'] as const) {
      assert.strictEqual(centreForOpenedEpic(c), 'graph');
    }
  });
});

suite('dependency view state: the beads level is the only level (bw-zcgp)', () => {
  test('a saved state from the epics level restores to the beads level, keeping what still applies', () => {
    const restored = restoreDepViewState({ level: 'epics', scale: 1.3, selected: 'bw-r1', focusedGroup: 'bw-e1' });
    assert.deepStrictEqual(restored, { scale: 1.3, selected: 'bw-r1', focusedGroup: 'bw-e1' });
    assert.ok(!('level' in restored), 'no level field is carried');
  });

  test('a saved state that is not an object, or has bad fields, restores to the initial one', () => {
    assert.deepStrictEqual(restoreDepViewState(undefined), INITIAL_DEP_VIEW_STATE);
    assert.deepStrictEqual(restoreDepViewState('epics'), INITIAL_DEP_VIEW_STATE);
    assert.strictEqual(restoreDepViewState({ scale: 'big' }).scale, 1);
    assert.strictEqual(restoreDepViewState({ scale: 99 }).scale, ZOOM_MAX);
  });

  test('Ctrl+wheel only scales: no tick, however large, changes anything but the scale', () => {
    const s0: DepViewState = { ...INITIAL_DEP_VIEW_STATE, selected: 'bw-r1', focusedGroup: 'bw-e1' };
    for (const deltaY of [-600, -10, 10, 600, -100000, 100000]) {
      const s1 = depViewReducer(s0, { type: 'wheel', deltaY });
      assert.deepStrictEqual({ ...s1, scale: 0 }, { ...s0, scale: 0 }, `deltaY ${deltaY} changed more than the scale`);
      assert.ok(s1.scale >= ZOOM_MIN && s1.scale <= ZOOM_MAX);
    }
    assert.ok(depViewReducer(s0, { type: 'wheel', deltaY: -10 }).scale > 1);
    assert.ok(depViewReducer(s0, { type: 'wheel', deltaY: 10 }).scale < 1);
  });

  test('opening a group records which group, files a seek request and keeps the selection', () => {
    const s0: DepViewState = { ...INITIAL_DEP_VIEW_STATE, selected: 'bw-r1' };
    const s1 = depViewReducer(s0, { type: 'openGroup', groupId: 'bw-e1' });
    assert.strictEqual(s1.focusedGroup, 'bw-e1');
    assert.strictEqual(s1.selected, 'bw-r1');
  });

  test('opening a group files a seek request, and opening the same group again raises it so it seeks again (bw-uczr.16)', () => {
    const s1 = depViewReducer(INITIAL_DEP_VIEW_STATE, { type: 'openGroup', groupId: 'bw-e1' });
    assert.deepStrictEqual(s1.seek, { group: 'bw-e1', n: 1 });
    const s2 = depViewReducer(s1, { type: 'openGroup', groupId: 'bw-e1' });
    assert.deepStrictEqual(s2.seek, { group: 'bw-e1', n: 2 });
  });

  test('zoom never files a seek request (bw-uczr.16)', () => {
    assert.strictEqual(depViewReducer(INITIAL_DEP_VIEW_STATE, { type: 'wheel', deltaY: -600 }).seek, undefined);
  });

  test('selecting a bead sets it; selecting the same bead again clears it', () => {
    let s: DepViewState = { ...INITIAL_DEP_VIEW_STATE };
    s = depViewReducer(s, { type: 'select', id: 'bw-r1' });
    assert.strictEqual(s.selected, 'bw-r1');
    s = depViewReducer(s, { type: 'select', id: 'bw-r1' });
    assert.strictEqual(s.selected, undefined);
  });

  test('selecting a different bead replaces the selection', () => {
    let s: DepViewState = { ...INITIAL_DEP_VIEW_STATE, selected: 'bw-r1' };
    s = depViewReducer(s, { type: 'select', id: 'bw-r2' });
    assert.strictEqual(s.selected, 'bw-r2');
  });
});
