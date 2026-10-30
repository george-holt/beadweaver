import * as assert from 'assert';
import { usd } from '../../../views/money';

suite('money: usd (bw-hred)', () => {
  test('two fraction digits, rounded at display', () => {
    assert.strictEqual(usd(3.4692), '$3.47');
  });

  test('grouping separators come from Intl', () => {
    assert.strictEqual(usd(1234.5), '$1,234.50');
  });

  test('zero reads as zero', () => {
    assert.strictEqual(usd(0), '$0.00');
  });

  test('a non-zero amount under half a cent never reads as free', () => {
    assert.strictEqual(usd(0.004), '< $0.01');
    assert.strictEqual(usd(0.0001), '< $0.01');
    assert.strictEqual(usd(0.005), '$0.01', 'half a cent rounds up as usual');
  });

  test('a negative amount keeps its sign', () => {
    assert.strictEqual(usd(-2.5), '-$2.50');
  });
});
