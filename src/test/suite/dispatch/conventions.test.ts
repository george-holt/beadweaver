import * as assert from 'assert';
import { DISPATCH_LABELS, HANDOFF_KEYS, LABEL_DRAFT, META_FOOTPRINT, isDispatchLabel } from '../../../dispatch/conventions';

suite('dispatch conventions', () => {
  test('constants match docs/design/conventions.md', () => {
    assert.strictEqual(LABEL_DRAFT, 'draft');
    assert.strictEqual(META_FOOTPRINT, 'footprint');
    assert.deepStrictEqual(
      [...DISPATCH_LABELS].sort(),
      ['dispatch-failed', 'dispatch-human', 'dispatch-needs-input', 'dispatch-needs-merge', 'dispatch-running'],
    );
    assert.deepStrictEqual(
      [...HANDOFF_KEYS].sort(),
      ['ac_evidence', 'handoff', 'outcome', 'question', 'summary', 'tests_touched'],
    );
  });

  test('isDispatchLabel matches any dispatch-* label, including unknown ones', () => {
    assert.strictEqual(isDispatchLabel('dispatch-running'), true);
    assert.strictEqual(isDispatchLabel('dispatch-future-state'), true);
    assert.strictEqual(isDispatchLabel('draft'), false);
    assert.strictEqual(isDispatchLabel('pool:gpu'), false);
  });
});
