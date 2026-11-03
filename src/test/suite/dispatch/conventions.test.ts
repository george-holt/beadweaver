import * as assert from 'assert';
import {
  DISPATCH_LABELS,
  HANDOFF_KEYS,
  LABEL_CLEANUP_PENDING,
  LABEL_MERGING,
  LABEL_QUEUED,
  LABEL_RETRYING,
  META_FOOTPRINT,
  META_MERGED_COMMIT,
  META_RETRY_COUNT,
  META_SESSION_ID,
  META_SLING,
  customerValueOf,
  noSessionMessage,
} from '../../../dispatch/conventions';
import { SlingRecord, decodeSling, encodeSling, isDispatchLabel, isSystemLabel, userLabels, isPlanPool, poolFromWaitReason, poolHolderFromWaitReason, poolLabelName, waitReasonPool } from '../../../dispatch/conventions';

suite('system and user labels (bw-mxvu)', () => {
  test('dispatch-*, pool:*, hold and human-only are system labels', () => {
    for (const l of [...DISPATCH_LABELS, 'dispatch-something-new', 'pool:local-model', 'hold', 'human-only']) {
      assert.ok(isSystemLabel(l), l);
    }
  });

  test('every other label is a user label, including near misses', () => {
    for (const l of ['design-review', 'ui', 'user-facing', 'needs-merge', 'pool', 'holdover', 'drafty', 'my-dispatch-x', 'draft']) {
      assert.ok(!isSystemLabel(l), l);
    }
  });

  test('userLabels drops system labels, keeps order, and tolerates undefined', () => {
    assert.deepStrictEqual(userLabels(['design-review', 'dispatch-running', 'ui', 'hold']), ['design-review', 'ui']);
    assert.deepStrictEqual(userLabels(undefined), []);
  });
});

suite('dispatch conventions', () => {
  test('v2 lifecycle labels and metadata keys (bw-dafz)', () => {
    assert.deepStrictEqual(
      [LABEL_QUEUED, LABEL_RETRYING, LABEL_MERGING, LABEL_CLEANUP_PENDING],
      ['dispatch-queued', 'dispatch-retrying', 'dispatch-merging', 'dispatch-cleanup-pending'],
    );
    assert.deepStrictEqual([META_SESSION_ID, META_RETRY_COUNT, META_MERGED_COMMIT], ['claude_session_id', 'dispatch_retry_count', 'merged_commit']);
  });

  test('constants match docs/design/conventions.md', () => {
    assert.strictEqual(META_FOOTPRINT, 'footprint');
    assert.deepStrictEqual(
      [...DISPATCH_LABELS].sort(),
      [
        'dispatch-cleanup-pending',
        'dispatch-merging',
        'dispatch-needs-merge',
        'dispatch-parked',
        'dispatch-pr-open',
        'dispatch-queued',
        'dispatch-retrying',
        'dispatch-running',
        'dispatch-verifying',
        'dispatch-waiting',
      ],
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

  test('pool wait reason: encode, decode, and the label name parser (bw-hjrn.4)', () => {
    assert.strictEqual(waitReasonPool('gpu'), 'pool:gpu');
    assert.strictEqual(poolFromWaitReason('pool:gpu'), 'gpu');
    assert.strictEqual(poolFromWaitReason('sessions'), undefined);
    assert.strictEqual(poolFromWaitReason('blocked'), undefined);
    assert.strictEqual(poolFromWaitReason(undefined), undefined);
    assert.strictEqual(poolLabelName('pool:local-model'), 'local-model');
    assert.strictEqual(poolLabelName('draft'), undefined);
  });

  test('a pool wait reason holds only the pool (bw-ayyu); a legacy `held by` value still reads (bw-sstr.2)', () => {
    const r = waitReasonPool('plan-jbnb-1');
    assert.strictEqual(r, 'pool:plan-jbnb-1');
    assert.strictEqual(poolFromWaitReason(r), 'plan-jbnb-1');
    assert.strictEqual(poolHolderFromWaitReason(r), undefined);
    const legacy = 'pool:plan-jbnb-1 held by bw-x (failed)';
    assert.strictEqual(poolFromWaitReason(legacy), 'plan-jbnb-1');
    assert.strictEqual(poolHolderFromWaitReason(legacy), 'bw-x (failed)');
    assert.strictEqual(poolHolderFromWaitReason('pool:gpu'), undefined);
    assert.strictEqual(poolHolderFromWaitReason('sessions'), undefined);
    assert.strictEqual(isPlanPool('plan-jbnb-1'), true);
    assert.strictEqual(isPlanPool('gpu'), false);
  });

  test('sling record: key name, and an encoding inside the adapter charset that round-trips', () => {
    assert.strictEqual(META_SLING, 'dispatch_sling');
    const charset = /^[A-Za-z0-9._:/@+-]+$/;
    const at = '2026-10-05T12:00:00.000Z';
    const cases: SlingRecord[] = [
      { at },
      { at, rank: 3 },
      { at, score: { priority: 2, age_days: 0.5, neg: -1.25, tiny: 1e-7, big: 1e21 } },
      { at, rank: 1, score: { a: 0 } },
    ];
    for (const rec of cases) {
      const text = encodeSling(rec);
      assert.match(text, charset);
      assert.deepStrictEqual(decodeSling(text), rec);
    }
  });

  test('encodeSling rejects what it cannot round-trip; decodeSling returns undefined for foreign text', () => {
    const at = '2026-10-05T12:00:00.000Z';
    assert.throws(() => encodeSling({ at, rank: 0 }));
    assert.throws(() => encodeSling({ at, rank: 1.5 }));
    assert.throws(() => encodeSling({ at, score: { 'bad name': 1 } }));
    assert.throws(() => encodeSling({ at, score: { x: NaN } }));
    assert.throws(() => encodeSling({ at: 'yesterday' }));
    assert.strictEqual(decodeSling('garbage'), undefined);
    assert.strictEqual(decodeSling(''), undefined);
    assert.strictEqual(decodeSling(undefined), undefined);
  });

  test('customerValueOf: reads the `Customer value:` label when it opens the description\'s first paragraph; undefined otherwise (bw-ermd)', () => {
    assert.strictEqual(
      customerValueOf('Customer value: a developer who runs agents, so they can see who work is for.\n\nMore detail here.'),
      'a developer who runs agents, so they can see who work is for.',
    );
    assert.strictEqual(customerValueOf('Customer value: none -- internal dispatcher mechanics, no end user touches it.'), 'none -- internal dispatcher mechanics, no end user touches it.');
    assert.strictEqual(customerValueOf('From a conversation: no label on this one.\n\nCustomer value: too late, not the first paragraph.'), undefined);
    assert.strictEqual(customerValueOf('Customer value:'), undefined);
    assert.strictEqual(customerValueOf(''), undefined);
    assert.strictEqual(customerValueOf(undefined), undefined);
  });

  test('noSessionMessage: a bead with no session at all is told to run /bead (no Take over, bw-eptd.6); a legacy-slung one to relaunch; any other bead gets the plain message (bw-rdcs.19 AC3)', () => {
    assert.match(noSessionMessage('bw-a', {}), /run \/bead bw-a to start a session/);
    assert.match(noSessionMessage('bw-a', { claude_session_id: 'c-1' }), /run \/bead bw-a to start a session/);
    assert.ok(!/take it over/.test(noSessionMessage('bw-a', {})));
    assert.match(noSessionMessage('bw-a', { dispatch_sling: '2026-10-06T05:44:00.000Z/r1' }), /started before session tracking.*Relaunch.*fresh session/);
    assert.ok(!/run \/bead/.test(noSessionMessage('bw-a', { dispatch_session: 'not-a-uuid' })));
  });
});
