import * as assert from 'assert';
import { Issue, IssueChanges } from '../../../backend/types';
import { isDispatchLabel } from '../../../dispatch/conventions';
import { retryFailedVerify } from '../../../dispatch/retry';
import { verifyFinishedSession } from '../../../dispatch/verifyWorkspace';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-yyag: a dispatch-* transition written as two bd writes (add the new label, then remove the old) left a window
 * in which a store-watch refresh read both, and Needs You showed a Label conflict (seen on bw-rcxh.5:
 * dispatch-failed + dispatch-submitted). This backend records every label write and, after each one, what a read
 * at that moment would see; `relabel` is one write, like `bd update --add-label --remove-label`.
 */
class RecordingBackend extends FakeIssueBackend {
  readonly writes: string[] = [];
  /** Every moment a read between writes would have seen two or more dispatch-* labels. */
  readonly conflicts: string[] = [];

  private settle(id: string, write: string): void {
    this.writes.push(write);
    const dispatch = (this.get(id).labels ?? []).filter(isDispatchLabel);
    if (dispatch.length > 1) {
      this.conflicts.push(`after ${write}: ${dispatch.join(' + ')}`);
    }
  }

  async addLabel(id: string, label: string): Promise<void> {
    await super.addLabel(id, label);
    this.settle(id, `add ${label}`);
  }

  async removeLabel(id: string, label: string): Promise<void> {
    await super.removeLabel(id, label);
    this.settle(id, `remove ${label}`);
  }

  /** bw-kmvu: a transition is one `bd update`; a read can only see it before or after, never between its parts. */
  async update(id: string, changes: IssueChanges): Promise<void> {
    const add = changes.addLabels ?? [];
    const remove = changes.removeLabels ?? [];
    for (const [key, value] of Object.entries(changes.metadata ?? {})) {
      await super.setMetadata(id, key, value);
    }
    for (const key of changes.unsetMetadata ?? []) {
      await super.unsetMetadata(id, key);
    }
    for (const l of add) {
      await super.addLabel(id, l);
    }
    for (const l of remove) {
      await super.removeLabel(id, l);
    }
    if (changes.status !== undefined) {
      await super.setStatus(id, changes.status);
    }
    if (add.length > 0 || remove.length > 0) {
      this.settle(id, `relabel +${add.join(' +')} -${remove.join(' -')}`);
    }
  }

  async relabel(id: string, add: string, remove: readonly string[]): Promise<void> {
    await super.addLabel(id, add);
    for (const l of remove) {
      if (l !== add) {
        await super.removeLabel(id, l);
      }
    }
    this.settle(id, `relabel +${add} -${remove.filter((l) => l !== add).join(' -')}`);
  }
}

const SESSION = '11111111-2222-4333-8444-555555555555';
const done = { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', dispatch_session: SESSION };

function seed(labels: string[], meta: Record<string, unknown> = done): RecordingBackend {
  const backend = new RecordingBackend();
  const issue: Issue = {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works',
    labels,
    dependencies: [],
    metadata: { git_worktree_path: '/wt', ...meta },
  };
  backend.seed(issue);
  return backend;
}

const ws = { changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '9 passing' }) };
const failingWs = { ...ws, run: async () => ({ exitCode: 1, output: '2 failing' }) };
const labelWrites = (b: RecordingBackend) => b.writes.filter((w) => !w.startsWith('meta'));
const dispatchOf = async (b: RecordingBackend) => ((await b.show('bw-x')).labels ?? []).filter(isDispatchLabel);

suite('label transition: one write per dispatch-* transition, never two dispatch-* labels on a read (bw-yyag)', () => {
  // bw-eptd.6: a fresh handoff is verified whatever the label (dispatch-submitted is gone); the swap is still one write each way.
  const freshHandoff = { ...done, handoff_at: '2026-10-21T21:03:07.000Z', verify: JSON.stringify({ passed: false, at: '2026-10-21T21:01:00.000Z' }) };

  test('waiting (a fresh handoff) -> verifying -> needs-merge is two relabels', async () => {
    const b = seed(['dispatch-waiting'], freshHandoff);
    await verifyFinishedSession('bw-x', b, () => ws, ['npm test']);
    assert.deepStrictEqual(b.conflicts, []);
    assert.deepStrictEqual(labelWrites(b), ['relabel +dispatch-verifying -dispatch-waiting', 'relabel +dispatch-needs-merge -dispatch-verifying']);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-needs-merge']);
  });

  test('needs-merge (a changed handoff) -> verifying -> waiting (checks fail) is two relabels', async () => {
    const b = seed(['dispatch-needs-merge'], freshHandoff);
    await verifyFinishedSession('bw-x', b, () => failingWs, ['npm test']);
    assert.deepStrictEqual(b.conflicts, []);
    assert.deepStrictEqual(labelWrites(b), ['relabel +dispatch-verifying -dispatch-needs-merge', 'relabel +dispatch-waiting -dispatch-verifying']);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-waiting']);
  });

  test('a waiting bead with no fresh handoff is not verified: no write', async () => {
    const b = seed(['dispatch-waiting'], { ...freshHandoff, handoff_at: '2026-10-21T20:00:00.000Z' });
    assert.strictEqual(await verifyFinishedSession('bw-x', b, () => ws, ['npm test']), undefined);
    assert.deepStrictEqual(labelWrites(b), []);
  });

  test('retrying -> verifying -> failed is two relabels', async () => {
    const b = seed(['dispatch-retrying']);
    await verifyFinishedSession('bw-x', b, () => failingWs, ['npm test']);
    assert.deepStrictEqual(b.conflicts, []);
    assert.deepStrictEqual(labelWrites(b), ['relabel +dispatch-verifying -dispatch-retrying', 'relabel +dispatch-waiting -dispatch-verifying']);
  });

  test('running -> verifying -> needs-merge is two relabels', async () => {
    const b = seed(['dispatch-running']);
    await verifyFinishedSession('bw-x', b, () => ws, ['npm test']);
    assert.deepStrictEqual(b.conflicts, []);
    assert.deepStrictEqual(labelWrites(b), ['relabel +dispatch-verifying -dispatch-running', 'relabel +dispatch-needs-merge -dispatch-verifying']);
  });

  test('failed -> running (a retry, bw-eptd.4) is one relabel, a stray second dispatch-* label removed in the same write', async () => {
    const b = seed(['dispatch-failed', 'dispatch-needs-merge']);
    const r = await retryFailedVerify('bw-x', { backend: b, message: async () => ({ sent: true }), openTerminal() {}, retries: () => 1, permissionFlags: () => '' });
    assert.strictEqual(r.retried, true);
    assert.deepStrictEqual(b.conflicts, []);
    assert.deepStrictEqual(labelWrites(b), ['relabel +dispatch-running -dispatch-failed -dispatch-needs-merge']);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-running']);
  });

  test('running -> waiting (the resumed session could not start) is one relabel', async () => {
    const b = seed(['dispatch-failed']);
    const r = await retryFailedVerify('bw-x', {
      backend: b,
      message: async () => ({ sent: false, reason: 'no-session', message: 'none' }),
      openTerminal() {
        throw new Error('no claude');
      },
      retries: () => 1,
      permissionFlags: () => '',
    });
    assert.strictEqual(r.retried, false);
    assert.deepStrictEqual(b.conflicts, []);
    assert.deepStrictEqual(labelWrites(b), ['relabel +dispatch-running -dispatch-failed', 'relabel +dispatch-waiting -dispatch-running']);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-waiting']);
  });
});
