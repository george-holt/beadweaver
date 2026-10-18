import * as assert from 'assert';
import { mergeConfirmText } from '../../../views/mergeReview';

suite('mergeConfirmText: the Merge... confirmation names the [review] count', () => {
  test('names the count when there are [review] criteria; unchanged without', () => {
    assert.match(mergeConfirmText('bw-m', 2), /Merging approves 2 \[review\] criteria/);
    assert.match(mergeConfirmText('bw-m', 1), /Merging approves 1 \[review\] criterion/);
    assert.strictEqual(
      mergeConfirmText('bw-m', 0),
      'Queue bw-m for the merge queue? It is re-checked on current main, squash-merged, pushed and closed.',
    );
  });
});
