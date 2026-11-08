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
});
