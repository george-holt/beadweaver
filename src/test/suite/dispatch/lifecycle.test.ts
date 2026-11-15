import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import {
  LABEL_CLEANUP_PENDING,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_PARKED,
  LABEL_PR_OPEN,
  LABEL_QUEUED,
  LABEL_REVIEW,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_WAITING,
  META_MERGED_COMMIT,
  META_WAITING_REASON,
} from '../../../dispatch/conventions';
import { DispatchState, IllegalTransitionError, isLegalTransition, markCleanupPending, markWaiting, transition } from '../../../dispatch/lifecycle';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/** FakeIssueBackend that logs each top-level write: a `relabel` is one entry, however the fake applies it. */
class CountingBackend extends FakeIssueBackend {
  readonly writes: string[] = [];
  private depth = 0;
  private log(entry: string): void {
    if (this.depth === 0) {
      this.writes.push(entry);
    }
  }
  async addLabel(id: string, label: string): Promise<void> {
    this.log(`addLabel ${label}`);
    await super.addLabel(id, label);
  }
  async removeLabel(id: string, label: string): Promise<void> {
    this.log(`removeLabel ${label}`);
    await super.removeLabel(id, label);
  }
  async relabel(id: string, add: string, remove: readonly string[]): Promise<void> {
    this.log(`relabel ${add} <- ${remove.join(',')}`);
    this.depth++;
    try {
      await super.relabel(id, add, remove);
    } finally {
      this.depth--;
    }
  }
  async setMetadata(id: string, key: string, value: string): Promise<void> {
    this.log(`setMetadata ${key}`);
    await super.setMetadata(id, key, value);
  }
}

const STATES: readonly DispatchState[] = [
  null,
  LABEL_QUEUED,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_NEEDS_MERGE,
  LABEL_WAITING,
  LABEL_MERGING,
  LABEL_PARKED,
  LABEL_PR_OPEN,
  LABEL_REVIEW,
  LABEL_CLEANUP_PENDING,
];

function bead(labels: string[]): Issue {
  return { id: 'bw-t', title: 't', status: 'in_progress', priority: 2, issueType: 'task', labels, dependencies: [] };
}

suite('dispatch lifecycle transitions (bw-bbjt)', () => {
  const legal = STATES.flatMap((from) => STATES.filter((to) => from !== to && isLegalTransition(from, to)).map((to) => [from, to] as const));

  test('the table has legal transitions to check', () => {
    assert.ok(legal.length > 20, `only ${legal.length} legal transitions`);
  });

  for (const [from, to] of legal) {
    test(`legal ${from ?? 'none'} -> ${to ?? 'none'}: metadata first, then exactly one label write, ending with only the new label`, async () => {
      const backend = new CountingBackend();
      backend.seed(bead(from === null ? [] : [from]));
      await transition(backend, 'bw-t', { from, to, metadata: { note: 'x' } });

      assert.strictEqual(backend.writes[0], 'setMetadata note', 'metadata is written before the label');
      const labelWrites = backend.writes.slice(1);
      assert.strictEqual(labelWrites.length, 1, `one label write, got ${JSON.stringify(labelWrites)}`);
      const expected = to === null ? [`removeLabel ${from}`] : [`relabel ${to} <- ${from ?? ''}`];
      assert.deepStrictEqual(labelWrites, expected);
      assert.deepStrictEqual((await backend.show('bw-t')).labels, to === null ? [] : [to]);
    });
  }

  test('a legal transition from several current labels is still one relabel write', async () => {
    const backend = new CountingBackend();
    backend.seed(bead([LABEL_RUNNING, LABEL_VERIFYING]));
    await transition(backend, 'bw-t', { from: [LABEL_RUNNING, LABEL_VERIFYING], to: LABEL_WAITING });
    assert.deepStrictEqual(backend.writes, [`relabel ${LABEL_WAITING} <- ${LABEL_RUNNING},${LABEL_VERIFYING}`]);
    assert.deepStrictEqual((await backend.show('bw-t')).labels, [LABEL_WAITING]);
  });

  const illegal = STATES.flatMap((from) => STATES.filter((to) => from !== to && !isLegalTransition(from, to)).map((to) => [from, to] as const));

  test('the table rejects some transitions', () => {
    assert.ok(illegal.length > 20, `only ${illegal.length} illegal transitions`);
  });

  for (const [from, to] of illegal) {
    test(`illegal ${from ?? 'none'} -> ${to ?? 'none'} throws and writes nothing`, async () => {
      const backend = new CountingBackend();
      backend.seed(bead(from === null ? [] : [from]));
      await assert.rejects(transition(backend, 'bw-t', { from, to, metadata: { note: 'x' } }), IllegalTransitionError);
      assert.deepStrictEqual(backend.writes, [], 'no write of any kind');
      assert.deepStrictEqual((await backend.show('bw-t')).labels, from === null ? [] : [from]);
      assert.strictEqual((await backend.show('bw-t')).metadata, undefined);
    });
  }

  test('one illegal source among several rejects the whole transition', async () => {
    const backend = new CountingBackend();
    backend.seed(bead([LABEL_RUNNING, LABEL_CLEANUP_PENDING]));
    await assert.rejects(transition(backend, 'bw-t', { from: [LABEL_RUNNING, LABEL_CLEANUP_PENDING], to: LABEL_WAITING }), IllegalTransitionError);
    assert.deepStrictEqual(backend.writes, []);
  });

  test('markWaiting writes waiting_reason, then the label in one relabel', async () => {
    const backend = new CountingBackend();
    backend.seed(bead([LABEL_MERGING]));
    await markWaiting(backend, 'bw-t', 'conflict', [LABEL_MERGING], { failure_reason: 'why' });
    assert.deepStrictEqual(backend.writes, ['setMetadata failure_reason', `setMetadata ${META_WAITING_REASON}`, `relabel ${LABEL_WAITING} <- ${LABEL_MERGING}`]);
  });

  test('markCleanupPending stamps merged_commit only when it differs, then adds the label', async () => {
    const backend = new CountingBackend();
    backend.seed(bead([]));
    await markCleanupPending(backend, 'bw-t', 'abc', undefined);
    assert.deepStrictEqual(backend.writes, [`setMetadata ${META_MERGED_COMMIT}`, `relabel ${LABEL_CLEANUP_PENDING} <- `]);
    backend.writes.length = 0;
    await markCleanupPending(backend, 'bw-t', 'abc', 'abc');
    assert.deepStrictEqual(backend.writes, [`relabel ${LABEL_CLEANUP_PENDING} <- `]);
  });
});
