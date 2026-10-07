import * as assert from 'assert';
import { describeFailure, TOAST_LIMIT } from '../../../views/failureToast';

suite('describeFailure (bw-rdcs.14 AC4)', () => {
  test('a short message is shown whole, with no need for a details view', () => {
    const d = describeFailure('Sling', 'bw-a', 'bd update --set-metadata did not confirm the change');
    assert.strictEqual(d.toast, 'Sling bw-a failed: bd update --set-metadata did not confirm the change');
    assert.strictEqual(d.hasMore, false);
  });

  test('a long message gets a short toast that says it is cut, and the full text is kept for the details view', () => {
    const message = `bd update bw-a --metadata @C:/Users/x/AppData/Local/Temp/bw-meta-1/metadata.json failed: ${'x'.repeat(500)} (rollback incomplete: label: nope)`;
    const d = describeFailure('Sling', 'bw-a', message);
    assert.ok(d.toast.length <= TOAST_LIMIT + 80, `toast is ${d.toast.length} long`);
    assert.ok(d.toast.endsWith('…'), 'the cut is visible');
    assert.strictEqual(d.hasMore, true);
    assert.ok(d.full.includes(message), 'the details hold the whole message, untruncated');
    assert.ok(d.full.startsWith('Sling bw-a failed'));
  });
});
