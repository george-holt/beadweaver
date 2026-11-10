import * as assert from 'assert';
import { RowFocus } from '../../../views/rowFocus';

suite('RowFocus (bw-xcza)', () => {
  test('remembers the focused row only within the window, and a cleared selection forgets it', () => {
    let t = 1000;
    const f = new RowFocus(5000, () => t);
    assert.strictEqual(f.recent(), undefined);
    f.note('bw-a');
    t += 4000;
    assert.strictEqual(f.recent(), 'bw-a');
    t += 2000;
    assert.strictEqual(f.recent(), undefined);
    f.note('bw-b');
    f.note(undefined);
    assert.strictEqual(f.recent(), undefined);
  });

  // bw-ysaa AC2: an inline action or a right-click on the already selected row fires no selection change, so nothing
  // was noted for minutes; the visible tree's selection still names the row.
  test('with no selection change inside the window, focused() falls back to the visible tree selection', () => {
    let t = 1000;
    let selected: string | undefined = 'bw-sel';
    const f = new RowFocus(15_000, () => t, () => selected);
    t += 10 * 60_000;
    assert.strictEqual(f.recent(), undefined);
    assert.strictEqual(f.focused(), 'bw-sel');
    f.note('bw-new');
    assert.strictEqual(f.focused(), 'bw-new', 'a fresh selection change wins over the standing selection');
    selected = undefined;
    t += 20_000;
    assert.strictEqual(f.focused(), undefined, 'a hidden tree or empty selection leaves the picker');
  });
});
