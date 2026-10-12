import * as assert from 'assert';
import { dropTargetPriority, epicHandleKeyTarget, PriorityGroup } from '../../../../dispatch/model/epicReorder';

const r = (top: number, bottom: number) => ({ top, bottom });

suite('dropTargetPriority (bw-reme.6)', () => {
  // P0: two rows at [0,40) and [40,80); P1: one row at [80,120); P2: empty, header only at [120,140).
  const groups: PriorityGroup[] = [
    { priority: 0, header: r(0, 10), rows: [r(10, 40), r(40, 80)] },
    { priority: 1, header: r(80, 90), rows: [r(90, 120)] },
    { priority: 2, header: r(120, 140), rows: [] },
  ];

  test('a point inside a row lands in that row\'s band', () => {
    assert.strictEqual(dropTargetPriority(20, groups), 0);
    assert.strictEqual(dropTargetPriority(100, groups), 1);
  });

  test('a point in an empty band (header only) lands in that band', () => {
    assert.strictEqual(dropTargetPriority(130, groups), 2);
  });

  test('above every band clamps to the first band', () => {
    assert.strictEqual(dropTargetPriority(-50, groups), 0);
  });

  test('below every band clamps to the last band', () => {
    assert.strictEqual(dropTargetPriority(5000, groups), 2);
  });

  test('groups need not be given in priority order', () => {
    const shuffled = [groups[2], groups[0], groups[1]];
    assert.strictEqual(dropTargetPriority(20, shuffled), 0);
    assert.strictEqual(dropTargetPriority(130, shuffled), 2);
  });

  test('throws with no groups at all', () => {
    assert.throws(() => dropTargetPriority(0, []));
  });
});

suite('epicHandleKeyTarget (bw-reme.6)', () => {
  test('Alt+Up moves to the band above; Alt+Down to the band below', () => {
    assert.strictEqual(epicHandleKeyTarget('ArrowUp', true, 2), 1);
    assert.strictEqual(epicHandleKeyTarget('ArrowDown', true, 2), 3);
  });

  test('does nothing past P0 (Alt+Up) or P4 (Alt+Down)', () => {
    assert.strictEqual(epicHandleKeyTarget('ArrowUp', true, 0), undefined);
    assert.strictEqual(epicHandleKeyTarget('ArrowDown', true, 4), undefined);
  });

  test('without Alt held, nothing (plain arrow keys are not reorder keys)', () => {
    assert.strictEqual(epicHandleKeyTarget('ArrowUp', false, 2), undefined);
    assert.strictEqual(epicHandleKeyTarget('ArrowDown', false, 2), undefined);
  });

  test('any other key is ignored, Alt held or not', () => {
    assert.strictEqual(epicHandleKeyTarget('ArrowLeft', true, 2), undefined);
    assert.strictEqual(epicHandleKeyTarget('Enter', true, 2), undefined);
  });
});
