import * as assert from 'assert';
import { canLandFirst } from '../../../dispatch/conflictOrder';
import { LABEL_HOLD, LABEL_MERGING, LABEL_NEEDS_MERGE, LABEL_RUNNING, LABEL_WAITING, LEGACY_LABEL_FAILED, LEGACY_LABEL_NEEDS_INPUT, META_FAILURE_REASON, META_WAITING_REASON, WAITING_REASONS } from '../../../dispatch/conventions';
import { describeIntegrationFailure } from '../../../dispatch/retry';

/** bw-nbqb: which beads count as ones that could land ahead of a conflicting bead. */
suite('conflict order: peer selection (bw-nbqb)', () => {
  const bead = (labels: string[], reason?: string, status = 'in_progress') => ({
    id: 'bw-p',
    status,
    labels,
    metadata: reason === undefined ? {} : { [META_WAITING_REASON]: reason },
  });

  test('a bead ready to land, landing, or parked on a merge conflict is a peer', () => {
    assert.strictEqual(canLandFirst(bead([LABEL_NEEDS_MERGE])), true);
    assert.strictEqual(canLandFirst(bead([LABEL_MERGING])), true);
    assert.strictEqual(canLandFirst(bead([LABEL_WAITING], 'conflict')), true);
  });

  test('a bead waiting on a question or any other reason is not a peer', () => {
    for (const reason of WAITING_REASONS.filter((r) => r !== 'conflict')) {
      assert.strictEqual(canLandFirst(bead([LABEL_WAITING], reason)), false, reason);
    }
    assert.strictEqual(canLandFirst(bead([LABEL_WAITING])), false, 'no recorded reason');
    assert.strictEqual(canLandFirst(bead([LEGACY_LABEL_NEEDS_INPUT])), false);
    assert.strictEqual(canLandFirst(bead([LEGACY_LABEL_FAILED])), false);
  });

  test('a bead waiting as conflict because tests failed, or the merge was refused, is not a peer', () => {
    const stuck = (failure_reason: string) => ({ ...bead([LABEL_WAITING]), metadata: { [META_WAITING_REASON]: 'conflict', [META_FAILURE_REASON]: failure_reason } });
    const tests = describeIntegrationFailure({ kind: 'tests', tests: ['t1'], detail: '' });
    const conflict = describeIntegrationFailure({ kind: 'conflict', files: ['a.ts'] });

    assert.strictEqual(canLandFirst(stuck(`merge queue check failed: ${tests}; not sent to its session: budget`)), false);
    assert.strictEqual(canLandFirst(stuck('merge queue could not merge the ref into bw-p: it is not clean')), false);
    assert.strictEqual(canLandFirst(stuck(`merge queue check failed: ${conflict}`)), true);
  });

  test('a running, held or closed bead is not a peer', () => {
    assert.strictEqual(canLandFirst(bead([LABEL_RUNNING])), false);
    assert.strictEqual(canLandFirst(bead([LABEL_NEEDS_MERGE, LABEL_HOLD])), false);
    assert.strictEqual(canLandFirst(bead([LABEL_NEEDS_MERGE], undefined, 'closed')), false);
  });
});
