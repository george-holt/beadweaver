import * as assert from 'assert';
import { CENTRE_MIN, EPIC_COLUMN_DEFAULT, EPIC_COLUMN_MIN, clampEpicColumnWidth, restoreEpicColumnWidth } from '../../../views/epicColumn';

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
