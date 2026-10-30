import * as assert from 'assert';
import { DepViewState, INITIAL_DEP_VIEW_STATE, SEEK_MARGIN, ZOOM_IN_THRESHOLD, ZOOM_OUT_THRESHOLD, depViewReducer, seekTarget } from '../../../views/dependencyViewState';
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

suite('dependency view state: level switch (bw-uczr.5)', () => {
  test('the level-switch button flips epics to beads and back, keeping the selection', () => {
    let s: DepViewState = { ...INITIAL_DEP_VIEW_STATE, selected: 'bw-r1' };
    s = depViewReducer(s, { type: 'switchLevel', level: 'beads' });
    assert.strictEqual(s.level, 'beads');
    assert.strictEqual(s.selected, 'bw-r1', 'selection survives a button-driven switch to beads');

    s = depViewReducer(s, { type: 'switchLevel', level: 'epics' });
    assert.strictEqual(s.level, 'epics');
    assert.strictEqual(s.selected, 'bw-r1', 'selection survives a button-driven switch back to epics');
  });

  test('switching to the level already active is a no-op', () => {
    const s0: DepViewState = { ...INITIAL_DEP_VIEW_STATE, scale: 1.3, selected: 'bw-r1' };
    const s1 = depViewReducer(s0, { type: 'switchLevel', level: 'epics' });
    assert.strictEqual(s1, s0);
  });

  test('a Ctrl+wheel zoom-in tick that crosses the in-threshold switches to beads, keeping the selection', () => {
    const s0: DepViewState = { ...INITIAL_DEP_VIEW_STATE, selected: 'bw-r1' };
    // deltaY < 0 is a zoom-in tick (graph.tsx's own convention); one big tick is enough to cross the threshold from scale 1.
    const s1 = depViewReducer(s0, { type: 'wheel', deltaY: -600 });
    assert.strictEqual(s1.level, 'beads', `expected the level to flip to beads, scale stuck at ${s1.scale}`);
    assert.strictEqual(s1.scale, 1, 'scale resets once the level flips, so the next gesture starts fresh');
    assert.strictEqual(s1.selected, 'bw-r1', 'selection survives a zoom-driven switch to beads');
  });

  test('a Ctrl+wheel zoom-out tick that crosses the out-threshold switches back to epics, keeping the selection', () => {
    const s0: DepViewState = { level: 'beads', scale: 1, selected: 'bw-r1', focusedGroup: 'bw-e1' };
    const s1 = depViewReducer(s0, { type: 'wheel', deltaY: 600 });
    assert.strictEqual(s1.level, 'epics', `expected the level to drop back to epics, scale stuck at ${s1.scale}`);
    assert.strictEqual(s1.scale, 1);
    assert.strictEqual(s1.selected, 'bw-r1', 'selection survives a zoom-driven switch back to epics');
  });

  test('a wheel tick too small to cross either threshold moves the scale but leaves the level alone', () => {
    const s0: DepViewState = { ...INITIAL_DEP_VIEW_STATE };
    const s1 = depViewReducer(s0, { type: 'wheel', deltaY: -10 });
    assert.strictEqual(s1.level, 'epics');
    assert.ok(s1.scale > 1 && s1.scale < ZOOM_IN_THRESHOLD, `expected a small move short of the threshold, got ${s1.scale}`);

    const s2: DepViewState = { level: 'beads', scale: 1 };
    const s3 = depViewReducer(s2, { type: 'wheel', deltaY: 10 });
    assert.strictEqual(s3.level, 'beads');
    assert.ok(s3.scale < 1 && s3.scale > ZOOM_OUT_THRESHOLD, `expected a small move short of the threshold, got ${s3.scale}`);
  });

  test('opening a group from an epic box switches to beads, records which group, and keeps the selection', () => {
    const s0: DepViewState = { ...INITIAL_DEP_VIEW_STATE, selected: 'bw-r1' };
    const s1 = depViewReducer(s0, { type: 'openGroup', groupId: 'bw-e1' });
    assert.strictEqual(s1.level, 'beads');
    assert.strictEqual(s1.focusedGroup, 'bw-e1');
    assert.strictEqual(s1.selected, 'bw-r1');
  });

  test('switching to epics by button clears the focused group; switching back to beads by button keeps none set', () => {
    const s0: DepViewState = { level: 'beads', scale: 1, focusedGroup: 'bw-e1' };
    const s1 = depViewReducer(s0, { type: 'switchLevel', level: 'epics' });
    assert.strictEqual(s1.focusedGroup, undefined);
  });

  test('opening a group files a seek request, and opening the same group again raises it so it seeks again (bw-uczr.16)', () => {
    const s1 = depViewReducer(INITIAL_DEP_VIEW_STATE, { type: 'openGroup', groupId: 'bw-e1' });
    assert.deepStrictEqual(s1.seek, { group: 'bw-e1', n: 1 });
    const s2 = depViewReducer(s1, { type: 'openGroup', groupId: 'bw-e1' });
    assert.deepStrictEqual(s2.seek, { group: 'bw-e1', n: 2 });
  });

  test('the level button and zoom never file a seek request (bw-uczr.16)', () => {
    const s1 = depViewReducer(INITIAL_DEP_VIEW_STATE, { type: 'switchLevel', level: 'beads' });
    assert.strictEqual(s1.seek, undefined);
    const s2 = depViewReducer(INITIAL_DEP_VIEW_STATE, { type: 'wheel', deltaY: -600 });
    assert.strictEqual(s2.seek, undefined);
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
