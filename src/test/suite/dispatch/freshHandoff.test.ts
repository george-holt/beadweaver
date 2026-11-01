import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { isDispatchLabel } from '../../../dispatch/conventions';
import { verifyOwed } from '../../../dispatch/reconcile';
import { Reconciler } from '../../../dispatch/reconciler';
import { verifyFinishedSession } from '../../../dispatch/verifyWorkspace';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-eptd.6 (the epic's Simplification B): verify follows a fact, not a label transition. A bead whose `handoff_at`
 * postdates its last verify record's `at` (or that has no verify record) and that records a `git_worktree_path` is
 * verified whatever its dispatch-* label and whoever wrote the handoff -- one predicate, `verifyOwed`. Trigger case:
 * bw-vzhd.20, answered through Connect, wrote a done handoff while `dispatch-waiting`, and was never verified.
 */

const VERIFIED_AT = '2026-10-21T21:01:00.000Z';
const BEFORE = '2026-10-21T20:00:00.000Z';
const AFTER = '2026-10-21T21:03:07.000Z';
const done = { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]' };
const verifyRecord = (passed: boolean) => JSON.stringify({ passed, label: passed ? 'dispatch-needs-merge' : 'dispatch-waiting', checks: [], at: VERIFIED_AT });

function bead(labels: string[], meta: Record<string, unknown>, over: Partial<Issue> = {}): Issue {
  return {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works',
    labels,
    dependencies: [],
    metadata: { git_worktree_path: '/wt', ...done, ...meta },
    ...over,
  };
}

/** The six cases of AC2, each with what the predicate must say. */
const CASES: { name: string; issue: Issue; owed: boolean }[] = [
  { name: '(a) dispatch-running, no Beadweaver terminal', issue: bead(['dispatch-running'], { verify: verifyRecord(false), handoff_at: AFTER }), owed: true },
  { name: '(b) dispatch-waiting (the bw-vzhd.20 case)', issue: bead(['dispatch-waiting'], { waiting_reason: 'question', verify: verifyRecord(false), handoff_at: AFTER }), owed: true },
  { name: '(c) dispatch-needs-merge, a changed handoff', issue: bead(['dispatch-needs-merge'], { verify: verifyRecord(true), handoff_at: AFTER }), owed: true },
  { name: '(d) held', issue: bead(['dispatch-waiting', 'hold'], { verify: verifyRecord(false), handoff_at: AFTER }), owed: false },
  { name: '(e) closed', issue: bead(['dispatch-running'], { verify: verifyRecord(false), handoff_at: AFTER }, { status: 'closed' }), owed: false },
  { name: '(f) handoff_at older than the verify record', issue: bead(['dispatch-waiting'], { verify: verifyRecord(false), handoff_at: BEFORE }), owed: false },
];

suite('verifyOwed: the one fresh-handoff predicate (bw-eptd.6 AC2)', () => {
  for (const c of CASES) {
    test(`${c.name}: ${c.owed ? 'owed' : 'not owed'}`, () => {
      assert.strictEqual(verifyOwed(c.issue), c.owed);
    });
  }

  test('no verify record at all: a handoff is fresh', () => {
    assert.strictEqual(verifyOwed(bead(['dispatch-running'], { handoff_at: AFTER })), true);
  });

  test('no handoff_at: nothing to verify', () => {
    assert.strictEqual(verifyOwed(bead(['dispatch-running'], {})), false);
  });

  test('no git_worktree_path: nothing to verify in', () => {
    assert.strictEqual(verifyOwed(bead(['dispatch-waiting'], { handoff_at: AFTER, git_worktree_path: undefined })), false);
  });

  test('no dispatch-* label at all: not Beadweaver\'s bead to verify', () => {
    assert.strictEqual(verifyOwed(bead([], { handoff_at: AFTER })), false);
  });

  test('the merge queue\'s and the wait queue\'s own states are never owed a verify', () => {
    for (const label of ['dispatch-merging', 'dispatch-parked', 'dispatch-queued', 'dispatch-cleanup-pending']) {
      assert.strictEqual(verifyOwed(bead([label], { handoff_at: AFTER })), false, label);
    }
  });

  test('dispatch-verifying is owed: a verify was started and never recorded its result (the host died mid-verify)', () => {
    assert.strictEqual(verifyOwed(bead(['dispatch-verifying'], { verify: verifyRecord(false), handoff_at: BEFORE })), true);
  });
});

/** A store and a reconciler wired to the real `verifyFinishedSession`, with a passing verify workspace. */
function harness(issue: Issue, live = false) {
  const backend = new FakeIssueBackend();
  backend.seed(issue);
  const verified: string[] = [];
  const passingWs = { changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '9 passing' }) };
  const now = Date.parse('2026-10-21T22:00:00.000Z');
  const reconciler = new Reconciler(
    {
      list: () => backend.list(),
      show: (id) => backend.show(id),
      live: () => new Set(live ? [issue.id] : []),
      isInFlight: () => false,
      endSession: async (id) => {
        verified.push(id);
        await verifyFinishedSession(id, backend, () => passingWs, ['npm test']);
      },
      setStatus: async (id, status) => backend.setStatus(id, status as Issue['status']),
      appendNotes: async () => undefined,
      relabel: async (id, r) => backend.relabel(id, r.to, r.from),
      log: () => undefined,
      now: () => now,
      graceMs: () => 0,
    },
    { setInterval: () => undefined, clearInterval: () => undefined },
  );
  return { backend, verified, reconciler };
}

suite('a fresh handoff is verified whatever the label: the reconciler drives it to dispatch-needs-merge (bw-eptd.6 AC2)', () => {
  for (const c of CASES) {
    test(`${c.name}: ${c.owed ? 'verified, reaches dispatch-needs-merge' : 'not verified'}`, async () => {
      // (a) runs with its session still live: a /bead session at its prompt in a terminal Beadweaver does not own.
      const { backend, verified, reconciler } = harness(structuredClone(c.issue), c.name.startsWith('(a)'));
      await reconciler.check();
      const after = await backend.show('bw-x');
      if (c.owed) {
        assert.deepStrictEqual(verified, ['bw-x']);
        assert.deepStrictEqual((after.labels ?? []).filter(isDispatchLabel), ['dispatch-needs-merge']);
        const record = JSON.parse(String(after.metadata?.verify)) as { passed: boolean; at: string };
        assert.strictEqual(record.passed, true);
        assert.ok(Date.parse(record.at) > Date.parse(VERIFIED_AT), `a new verify record: ${record.at}`);
      } else {
        assert.deepStrictEqual(verified, []);
        assert.deepStrictEqual(after.labels, c.issue.labels);
      }
    });
  }

  test('AC3 (bw-dzgy): once verified, the same bead is not verified again on later passes with no new handoff', async () => {
    const { backend, verified, reconciler } = harness(structuredClone(CASES[0].issue));
    await reconciler.check();
    await reconciler.check();
    await reconciler.check();
    assert.deepStrictEqual(verified, [CASES[0].issue.id], 'a bead with no new handoff was verified again');
    assert.deepStrictEqual(((await backend.show(CASES[0].issue.id)).labels ?? []).filter(isDispatchLabel), ['dispatch-needs-merge']);
  });
});
