import * as assert from 'assert';
import {
  CENTRE_MIN,
  EPIC_COLLAPSE_SNAP,
  EPIC_COLUMN_DEFAULT,
  EPIC_COLUMN_MIN,
  EPIC_COLUMN_STEP,
  clampEpicColumnWidth,
  dragEpicColumn,
  epicColumnTracks,
  keyEpicColumn,
  restoreEpicColumnWidth,
} from '../../../views/epicColumn';

suite('epicColumn: drag to collapse, drag to reopen (bw-peny)', () => {
  const open = { collapsed: false, width: 400 };
  const shut = { collapsed: true, width: 400 };

  test('dragging left past the minimum by the snap threshold collapses, keeping the width', () => {
    const dx = EPIC_COLUMN_MIN - EPIC_COLLAPSE_SNAP - 400 - 1;
    assert.deepStrictEqual(dragEpicColumn(open, dx, 1600), { collapsed: true, width: 400 });
  });

  test('releasing short of the threshold clamps to the minimum width', () => {
    const exactly = EPIC_COLUMN_MIN - EPIC_COLLAPSE_SNAP - 400;
    assert.deepStrictEqual(dragEpicColumn(open, exactly, 1600), { collapsed: false, width: EPIC_COLUMN_MIN });
    assert.deepStrictEqual(dragEpicColumn(open, -200, 1600), { collapsed: false, width: EPIC_COLUMN_MIN });
  });

  test('an ordinary drag resizes, clamped to the pane', () => {
    assert.deepStrictEqual(dragEpicColumn(open, 50, 1600), { collapsed: false, width: 450 });
    assert.deepStrictEqual(dragEpicColumn(open, 5000, 1600), { collapsed: false, width: 1600 - CENTRE_MIN });
  });

  test('from collapsed, dragging right reopens at the minimum or wider; a short drag stays closed', () => {
    assert.deepStrictEqual(dragEpicColumn(shut, 10, 1600), shut);
    assert.deepStrictEqual(dragEpicColumn(shut, EPIC_COLUMN_MIN - EPIC_COLLAPSE_SNAP, 1600), { collapsed: false, width: EPIC_COLUMN_MIN });
    assert.deepStrictEqual(dragEpicColumn(shut, 500, 1600), { collapsed: false, width: 500 });
  });

  test('keyboard: Left at the minimum collapses, Right from collapsed expands to the kept width', () => {
    assert.deepStrictEqual(keyEpicColumn('ArrowLeft', { collapsed: false, width: EPIC_COLUMN_MIN }, 1600), { collapsed: true, width: EPIC_COLUMN_MIN });
    assert.deepStrictEqual(keyEpicColumn('ArrowLeft', open, 1600), { collapsed: false, width: 400 - EPIC_COLUMN_STEP });
    assert.deepStrictEqual(keyEpicColumn('ArrowRight', shut, 1600), { collapsed: false, width: 400 });
    assert.deepStrictEqual(keyEpicColumn('ArrowRight', open, 1600), { collapsed: false, width: 400 + EPIC_COLUMN_STEP });
    assert.deepStrictEqual(keyEpicColumn('ArrowLeft', shut, 1600), shut);
    assert.strictEqual(keyEpicColumn('Enter', open, 1600), undefined);
  });

  test('collapsed tracks keep the 1px splitter at the left edge', () => {
    assert.strictEqual(epicColumnTracks(true, 400), '1px minmax(0, 1fr)');
    assert.strictEqual(epicColumnTracks(false, 400), '400px 1px minmax(0, 1fr)');
  });
});

suite('epicColumn: the splitter width rules (bw-reme.2)', () => {
  test('the default is 400px', () => {
    assert.strictEqual(EPIC_COLUMN_DEFAULT, 400);
    assert.strictEqual(restoreEpicColumnWidth(undefined, 1600), 400);
  });

  test('clamped to the minimum for a too-narrow request, at several pane widths', () => {
    for (const paneWidth of [1100, 1400, 2000]) {
      assert.strictEqual(clampEpicColumnWidth(0, paneWidth), EPIC_COLUMN_MIN, `paneWidth ${paneWidth}`);
      assert.strictEqual(clampEpicColumnWidth(-50, paneWidth), EPIC_COLUMN_MIN, `paneWidth ${paneWidth}`);
      assert.strictEqual(clampEpicColumnWidth(100, paneWidth), EPIC_COLUMN_MIN, `paneWidth ${paneWidth}`);
    }
  });

  test('clamped to the maximum that leaves the centre its minimum, at several pane widths', () => {
    for (const paneWidth of [1100, 1400, 2000]) {
      const max = paneWidth - CENTRE_MIN;
      assert.strictEqual(clampEpicColumnWidth(9999, paneWidth), max, `paneWidth ${paneWidth}`);
    }
  });

  test('a pane too narrow for both minimums still returns at least the epic-row minimum', () => {
    assert.strictEqual(clampEpicColumnWidth(400, 600), EPIC_COLUMN_MIN);
    assert.strictEqual(clampEpicColumnWidth(0, 600), EPIC_COLUMN_MIN);
  });

  test('a saved width within range is restored, clamped to the pane', () => {
    assert.strictEqual(restoreEpicColumnWidth(500, 1600), 500);
    assert.strictEqual(restoreEpicColumnWidth(9999, 1600), 1600 - CENTRE_MIN);
  });

  test('an invalid saved value falls back to the default', () => {
    for (const saved of [undefined, null, 'wide', NaN, -1, 0, {}]) {
      assert.strictEqual(restoreEpicColumnWidth(saved, 1600), EPIC_COLUMN_DEFAULT, JSON.stringify(saved));
    }
  });
});
