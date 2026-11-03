import * as assert from 'assert';
import { PRIORITY_BOUND_MS, testSlotWaitView } from '../../../views/testSlotWaitView';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const script = require('../../../../scripts/test-slot.js') as { PRIORITY_BOUND_MS: Record<string, number> };

suite('test slot wait view (bw-unfy.7)', () => {
  test('AC3: a merge waiting under "sessions" priority says sessions go first and when the merge gets the next slot', () => {
    const since = new Date(2026, 10, 3, 9, 50, 0).getTime();
    assert.strictEqual(
      testSlotWaitView({ group: 'merging', priority: 'sessions', since }),
      'waiting for a test slot: sessions have priority, merges get the next slot by 10:05',
    );
  });

  test('the other cases name their reason', () => {
    const since = new Date(2026, 10, 3, 9, 50, 0).getTime();
    assert.strictEqual(testSlotWaitView({ group: 'sessions', priority: 'merging', since }), 'waiting for a test slot: merges have priority, sessions get the next slot by 09:55');
    assert.strictEqual(testSlotWaitView({ group: 'sessions', priority: 'sessions', since }), 'waiting for a test slot: sessions have priority');
    assert.strictEqual(testSlotWaitView({ group: 'merging', priority: 'balanced', since }), 'waiting for a test slot: first come, first served');
    assert.match(testSlotWaitView({ group: 'background', priority: 'balanced', since }), /background runs wait until nothing else is queued/);
  });

  test('the bounds match scripts/test-slot.js', () => {
    assert.deepStrictEqual(PRIORITY_BOUND_MS, script.PRIORITY_BOUND_MS);
  });
});
