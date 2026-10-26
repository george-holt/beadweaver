import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { META_BRANCH_COMMIT_COUNT, META_FAILURE_REASON, META_FIRST_COMMIT_AT, META_MERGED_COMMIT, META_PARKED_ON, META_WAITING_REASON } from '../../../dispatch/conventions';
import { BeadEvent } from '../../../dispatch/events';
import { MainBaselineGate } from '../../../dispatch/mainBaseline';
import { MergeQueue, MergeQueueDeps, QueueBackend, QueueGit } from '../../../dispatch/mergeQueue';
import type { IntegrationFailure, MergeFixOutcome } from '../../../dispatch/retry';
import { batchRunTag } from '../../../dispatch/mergeBatch';
import { VerifyWorkspace } from '../../../dispatch/verify';
import { runLogEnv } from '../../../dispatch/verifyWorkspace';
import { FakeRepo } from '../../fakes/fakeRepo';
import { memoryBackend, queuedBead as bead } from '../../fakes/memoryBackend';

/**
 * The merge queue's logic against an in-memory repository (bw-qhru.5). The same behaviours used to run through a
 * scratch git repo and a bare origin (47 s); FakeRepo is held to git by the QueueGit contract
 * (src/test/contracts), and one end-to-end run against real git stays in src/test/integration/mergeQueue.test.ts.
 */
let repo: FakeRepo;

const PASS = ['pass'];

function queueFor(backend: QueueBackend, commands: string[] = PASS, git: QueueGit = repo.git): MergeQueue {
  return new MergeQueue({ backend, git, workspaceFor: repo.workspaceFor, commands });
}

suite('MergeQueue (in-memory repo)', () => {
  setup(() => {
    repo = new FakeRepo();
  });

  test('a held dispatch-merging bead is skipped: never landed, never touched (bw-eptd.5)', async () => {
    const { dir: wt } = repo.makeBead('bw-held', 'held.txt');
    const before = repo.mainSha();
    const held = bead('bw-held', wt, { labels: ['dispatch-merging', 'hold'] });
    const backend = memoryBackend([held]);
    const outcomes = await queueFor(backend).process([...backend.all.values()]);
    assert.deepStrictEqual(outcomes, []);
    assert.strictEqual(repo.mainSha(), before, 'main untouched');
    const after = backend.all.get('bw-held') as Issue;
    assert.deepStrictEqual(after.labels, ['dispatch-merging', 'hold'], 'bead untouched');
    assert.strictEqual(after.status, 'in_progress');
  });

  test('a passing bead is squash-merged with the handoff summary, pushed, recorded, closed and cleaned up', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    await queueFor(backend).process([...backend.all.values()]);

    const squash = repo.mainSha();
    assert.strictEqual(repo.mainCommitCount(), 2, 'one new commit on main, however many the branch had');
    assert.strictEqual(repo.parentCount(squash), 1, 'a squash commit has one parent');
    assert.match(repo.commitMessage(squash), /Title of bw-a[\s\S]*Summary of bw-a/);
    assert.ok(repo.checkoutFile('a.txt') !== undefined, 'local main updated');
    assert.strictEqual(repo.originMainSha(), squash, 'main pushed');
    const done = backend.all.get('bw-a') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');
    assert.deepStrictEqual(done.labels, []);
    assert.strictEqual(repo.localBranchExists('bead/bw-a'), false, 'local branch deleted');
    assert.strictEqual(repo.remoteBranchExists('bead/bw-a'), false, 'remote branch deleted');
    assert.ok(!repo.folderExists(wt), 'worktree removed');
  });

  test('origin\'s bead branch holding a commit the local branch never had stops the bead at Needs you, naming both tips; nothing merged or deleted (bw-rkyk AC3)', async () => {
    const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
    const theirs = repo.pushToOriginBranch(branch, 'theirs.txt');
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-a', wt)]);
    const [out] = await queueFor(backend).process([...backend.all.values()]);
    assert.strictEqual(out.kind, 'stuck');
    const after = backend.all.get('bw-a') as Issue;
    const reason = String(after.metadata?.[META_FAILURE_REASON]);
    assert.ok(reason.includes(theirs.slice(0, 12)) && reason.includes(repo.branchTip(branch).slice(0, 12)), reason);
    assert.match(reason, /never held/);
    assert.deepStrictEqual(after.labels, ['dispatch-waiting']);
    assert.strictEqual(repo.mainSha(), before, 'main untouched');
    assert.strictEqual(repo.originBranchTip(branch), theirs, 'their commit is still on origin');
    assert.ok(repo.localBranchExists(branch) && repo.folderExists(wt), 'branch and worktree kept');
  });

  test('a bead rebased locally after its last push lands, and origin\'s pre-rebase copy is deleted (bw-rkyk AC3)', async () => {
    const { dir: wt, branch } = repo.makeBead('bw-a', 'a.txt');
    repo.rewriteBranch(branch, 'rebased.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const [out] = await queueFor(backend).process([...backend.all.values()]);
    assert.strictEqual(out.kind, 'merged', JSON.stringify(out));
    assert.strictEqual(repo.remoteBranchExists(branch), false, 'origin copy deleted');
    assert.strictEqual(repo.localBranchExists(branch), false);
  });

  test('AC2 (bw-eptd.2): landing closes the bead\'s session, after the bead is closed and before its worktree is removed', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const seen: Array<{ id: string; status: string | undefined; worktree: boolean }> = [];
    const queue = new MergeQueue({
      backend,
      git: repo.git,
      workspaceFor: repo.workspaceFor,
      commands: PASS,
      closeSession: async (id) => void seen.push({ id, status: (backend.all.get(id) as Issue).status, worktree: repo.folderExists(wt) }),
    });
    const out = await queue.process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'merged');
    assert.deepStrictEqual(seen, [{ id: 'bw-a', status: 'closed', worktree: true }]);
    assert.ok(!repo.folderExists(wt), 'the worktree is still removed afterwards');
  });

  test('a session that cannot be closed never undoes the land (bw-eptd.2)', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, closeSession: async () => Promise.reject(new Error('no terminal')) });
    const out = await queue.process([...backend.all.values()]);
    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual((backend.all.get('bw-a') as Issue).status, 'closed');
  });

  test('bw-rdcs.19 AC5: a manual bead (no dispatch_sling or dispatch_session) that reached dispatch-needs-merge is squash-merged, recorded and closed the same way', async () => {
    const { dir: wt } = repo.makeBead('bw-man', 'man.txt');
    // dispatch-human on manual claims (bw-zywh.4): the bead never carries dispatch_sling or dispatch_session.
    const manual = bead('bw-man', wt, { metadata: { outcome: 'done', summary: 'Summary of bw-man', ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]), git_branch: 'bead/bw-man', git_worktree_path: wt, claude_session_id: 'c-1' } });
    assert.strictEqual(manual.metadata?.dispatch_sling, undefined);
    assert.strictEqual(manual.metadata?.dispatch_session, undefined);
    const backend = memoryBackend([manual]);
    await queueFor(backend).process([...backend.all.values()]);

    const squash = repo.mainSha();
    const done = backend.all.get('bw-man') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');
    assert.deepStrictEqual(done.labels, []);
    assert.strictEqual(done.metadata?.dispatch_sling, undefined);
    assert.strictEqual(done.metadata?.dispatch_session, undefined);
  });

  test('a [review] criterion not in review_approval is stuck naming it, main unchanged; a covering approval squashes and closes (bw-puwb.1)', async () => {
    const { dir: wt } = repo.makeBead('bw-r', 'r.txt');
    const before = repo.mainSha();
    const criteria = '1. it works\n2. [review] looks right\n3. [review] reads well';
    const reviewed = (dir: string) => ({
      ...bead('bw-r', dir).metadata,
      ac_evidence: JSON.stringify([1, 2, 3].map((n) => ({ criterion: n, met: true, evidence: 'ran it', ...(n > 1 ? { review: 'see r.txt' } : {}) }))),
    });
    const unapproved = memoryBackend([bead('bw-r', wt, { acceptanceCriteria: criteria, metadata: reviewed(wt) })]);
    const partial = memoryBackend([bead('bw-r', wt, { acceptanceCriteria: criteria, metadata: { ...reviewed(wt), review_approval: JSON.stringify({ criteria: [2], by: 'g', at: '2026-10-09T10:00:00.000Z' }) } })]);
    for (const backend of [unapproved, partial]) {
      const out = await queueFor(backend).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'stuck');
      const b = backend.all.get('bw-r') as Issue;
      assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
      assert.match(String(b.metadata?.failure_reason), /\[review\].*\b3\b/);
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(repo.originMainSha(), before);
    }
    const approved = memoryBackend([bead('bw-r', wt, { acceptanceCriteria: criteria, metadata: { ...reviewed(wt), review_approval: JSON.stringify({ criteria: [2, 3], by: 'g', at: '2026-10-09T10:00:00.000Z' }) } })]);
    const out = await queueFor(approved).process([...approved.all.values()]);
    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual((approved.all.get('bw-r') as Issue).status, 'closed');
    assert.notStrictEqual(repo.mainSha(), before);
  });

  test('bw-vwgq.2: stuck() records a state: failed event carrying the same reason stamped on failure_reason', async () => {
    const { dir: wt } = repo.makeBead('bw-rr', 'rr.txt');
    const criteria = '1. it works\n2. [review] looks right';
    const unapproved = memoryBackend([
      bead('bw-rr', wt, {
        acceptanceCriteria: criteria,
        metadata: { ...bead('bw-rr', wt).metadata, ac_evidence: JSON.stringify([1, 2].map((n) => ({ criterion: n, met: true, evidence: 'ran it', ...(n > 1 ? { review: 'see rr.txt' } : {}) }))) },
      }),
    ]);
    const recorded: Array<[string, BeadEvent]> = [];
    const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
    const queue = new MergeQueue({ backend: unapproved, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events });
    const out = await queue.process([...unapproved.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    const b = unapproved.all.get('bw-rr') as Issue;
    const reason = String(b.metadata?.failure_reason);
    assert.match(reason, /\[review\]/);
    assert.deepStrictEqual(recorded, [['bw-rr', { kind: 'state', to: 'failed', reason }]]);
  });

  const failing = ['fail'];

  test('a failing check leaves main and the branch untouched and the bead stuck with the reason', async () => {
    const { dir: wt } = repo.makeBead('bw-f', 'f.txt');
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-f', wt)]);
    const out = await queueFor(backend, failing).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.strictEqual(repo.mainSha(), before);
    assert.strictEqual(repo.originMainSha(), before);
    const b = backend.all.get('bw-f') as Issue;
    assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
    assert.strictEqual(b.status, 'in_progress');
    // bw-eptd.8: a sole rerun failure at the queue is a post-rebase test failure, named as such.
    assert.match(String(b.metadata?.failure_reason), /tests fail after rebasing onto main: `fail` exit 1/);
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], undefined);
    assert.ok(repo.folderExists(wt), 'worktree kept');
    assert.ok(repo.remoteBranchExists('bead/bw-f'), 'remote branch kept');
  });

  test('the check reruns against current main: work that passed alone fails once main has moved', async () => {
    const { dir: wt } = repo.makeBead('bw-m', 'm.txt');
    repo.commitMain('poison.txt'); // lands on main after the bead branched
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-m', wt)]);
    const out = await queueFor(backend, ['absent:poison.txt']).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.strictEqual(repo.mainSha(), before);
  });

  suite('bw-eptd.9: tests already failing on main park the bead until main changes', () => {
    /** `repo.workspaceFor`'s own workspace, with `failingTests()` stubbed to `names` -- the rerun check's own
     * signal (`CheckResult.failingTests`) a real `gitVerifyWorkspace` would read back from the shared test-run
     * log; here it is simply given, so the decision logic is tested independently of that log. */
    const withFailingTests =
      (names: string[]) =>
      (issue: Issue): VerifyWorkspace | undefined => {
        const ws = repo.workspaceFor(issue);
        return ws && { ...ws, failingTests: async () => names };
      };

    test('AC1: every failing test is also failing on main -- dispatch-parked with parked_on, a state event, no session messaged', async () => {
      const { dir: wt } = repo.makeBead('bw-p', 'p.txt');
      const mainSha = repo.mainSha();
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const mainBaseline: MainBaselineGate = { failingTestsOnMain: async (sha) => (sha === mainSha ? ['suite > flaky'] : []) };
      const backend = memoryBackend([bead('bw-p', wt)]);
      const out = await new MergeQueue({
        backend,
        git: repo.git,
        workspaceFor: withFailingTests(['suite > flaky']),
        commands: failing,
        mainBaseline,
        events,
      }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'parked');
      assert.strictEqual((out[0] as { mainSha: string }).mainSha, mainSha);
      const b = backend.all.get('bw-p') as Issue;
      assert.deepStrictEqual(b.labels, ['dispatch-parked']);
      assert.strictEqual(b.metadata?.[META_PARKED_ON], mainSha);
      assert.strictEqual(b.status, 'in_progress', 'nothing to merge yet: status stays in_progress');
      assert.deepStrictEqual(recorded.filter(([, e]) => e.kind === 'state'), [['bw-p', { kind: 'state', to: 'parked' }]]);
      assert.strictEqual(repo.mainSha(), mainSha, 'main untouched');
    });

    test("AC3: a failing test main's own baseline does not carry is not parked -- Stuck, same as before this existed", async () => {
      const { dir: wt } = repo.makeBead('bw-q', 'q.txt');
      const mainBaseline: MainBaselineGate = { failingTestsOnMain: async () => ['some other, unrelated test'] };
      const backend = memoryBackend([bead('bw-q', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: withFailingTests(['suite > flaky']), commands: failing, mainBaseline }).process([
        ...backend.all.values(),
      ]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.deepStrictEqual((backend.all.get('bw-q') as Issue).labels, ['dispatch-waiting']);
    });

    test('AC3: with no mainBaseline gate configured, parking is never attempted -- Stuck, same as before this existed', async () => {
      const { dir: wt } = repo.makeBead('bw-r', 'r.txt');
      const backend = memoryBackend([bead('bw-r', wt)]);
      const out = await queueFor(backend, failing).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
    });

    test('a non-rerun failure (acceptance) is never parked, even with a matching mainBaseline configured', async () => {
      const { dir: wt } = repo.makeBead('bw-s', 's.txt');
      const mainBaseline: MainBaselineGate = { failingTestsOnMain: async () => ['suite > flaky'] };
      const backend = memoryBackend([bead('bw-s', wt, { acceptanceCriteria: '1. it works\n2. also this' })]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, mainBaseline }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /criterion 2 has no ac_evidence/);
    });
  });

  suite('bw-eptd.4 AC4: the re-check skips exactly the checks overridden at Merge', () => {
    const override = (checks: string[], at = '2026-10-23T12:00:00.000Z') => JSON.stringify({ checks, reason: 'flaky on this machine', by: 'g', at });

    test('only an overridden check fails: the bead lands, and the skipped check is named on the record', async () => {
      const { dir: wt } = repo.makeBead('bw-o', 'o.txt');
      const backend = memoryBackend([bead('bw-o', wt, { metadata: { ...bead('bw-o', wt).metadata, verify_override: override(['rerun']) } })]);
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: failing, events }).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged');
      assert.strictEqual((backend.all.get('bw-o') as Issue).status, 'closed');
      const reverify = recorded.find(([, e]) => e.kind === 'step' && e.step === 're-verify' && e.edge === 'ended')?.[1] as { outcome?: string } | undefined;
      assert.strictEqual(reverify?.outcome, 'passed');
    });

    test('a check that was not overridden fails: stuck, main untouched, the reason names it', async () => {
      const { dir: wt } = repo.makeBead('bw-n', 'n.txt');
      const before = repo.mainSha();
      const backend = memoryBackend([
        bead('bw-n', wt, { acceptanceCriteria: '1. it works\n2. also this', metadata: { ...bead('bw-n', wt).metadata, verify_override: override(['rerun']) } }),
      ]);
      const out = await queueFor(backend, failing).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /acceptance: criterion 2 has no ac_evidence/);
      assert.doesNotMatch((out[0] as { reason: string }).reason, /rerun:/);
      assert.strictEqual(repo.mainSha(), before);
      assert.deepStrictEqual((backend.all.get('bw-n') as Issue).labels, ['dispatch-waiting']);
    });

    test('an override given before the current handoff does not apply: the failure is the session\'s again', async () => {
      const { dir: wt } = repo.makeBead('bw-s', 's.txt');
      const meta = { ...bead('bw-s', wt).metadata, verify_override: override(['rerun'], '2026-10-23T12:00:00.000Z'), handoff_at: '2026-10-23T13:00:00.000Z' };
      const backend = memoryBackend([bead('bw-s', wt, { metadata: meta })]);
      const out = await queueFor(backend, failing).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /tests fail after rebasing onto main/);
    });
  });

  test('a branch that conflicts with main is stuck, main untouched', async () => {
    const { dir: wt } = repo.makeBead('bw-c', 'root', 'branch edit');
    repo.commitMain('root', 'main edit');
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-c', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.match((out[0] as { reason: string }).reason, /conflict/);
    assert.strictEqual(repo.originMainSha(), before);
    assert.strictEqual(repo.mainSha(), before);
  });

  test('a rejected push leaves local and remote main untouched and the bead stuck', async () => {
    const { dir: wt } = repo.makeBead('bw-p', 'p.txt');
    repo.rejectPushesToMain();
    const before = repo.mainSha();
    const backend = memoryBackend([bead('bw-p', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.match((out[0] as { reason: string }).reason, /push/);
    assert.strictEqual(repo.mainSha(), before);
    assert.strictEqual(repo.originMainSha(), before);
    assert.strictEqual(repo.checkoutFile('p.txt'), undefined);
    assert.ok(repo.folderExists(wt));
  });

  test('beads are processed one at a time, oldest first, each checked on top of the one before', async () => {
    const wtA = repo.makeBead('bw-1', 'one.txt').dir;
    const wtB = repo.makeBead('bw-2', 'two.txt').dir;
    const events: string[] = [];
    const inner = memoryBackend([
      bead('bw-1', wtA, { updatedAt: '2026-10-07T10:00:00Z' }),
      bead('bw-2', wtB, { updatedAt: '2026-10-07T09:00:00Z' }),
    ]);
    // bw-auda.6: `inner` is now a class instance (FakeIssueBackend), so its methods are on the prototype, not its
    // own enumerable properties -- `{...inner, ...}` would drop addLabel/removeLabel/setMetadata. Forward each
    // QueueBackend method explicitly instead.
    const backend: QueueBackend = {
      addLabel: (id, l) => inner.addLabel(id, l),
      removeLabel: (id, l) => inner.removeLabel(id, l),
      relabel: (id, add, remove) => inner.relabel(id, add, remove),
      setMetadata: (id, k, v) => inner.setMetadata(id, k, v),
      show: async (id) => {
        events.push(`start ${id}`);
        return inner.show(id);
      },
      close: async (id, r) => {
        events.push(`closed ${id}`);
        return inner.close(id, r);
      },
    };
    const out = await queueFor(backend).process([...inner.all.values()]);

    assert.deepStrictEqual(events, ['start bw-2', 'closed bw-2', 'start bw-1', 'closed bw-1']); // bw-2 is older although listed second
    assert.deepStrictEqual(out.map((o) => `${o.kind} ${o.id}`), ['merged bw-2', 'merged bw-1']);
    const squash2 = repo.mainSha();
    assert.strictEqual(repo.parentOf(squash2), (inner.all.get('bw-2') as Issue).metadata?.[META_MERGED_COMMIT], 'bw-1 landed on top of bw-2');
    assert.strictEqual(repo.mainCommitCount(), 3);
  });

  test('bw-fgum: a passing merge removes the bead\'s verify-run logs along with its worktree and branch', async () => {
    const { dir: wt } = repo.makeBead('bw-v', 'v.txt');
    repo.makeVerifyLog('bw-v');
    const backend = memoryBackend([bead('bw-v', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(repo.verifyLogExists('bw-v'), false);
  });

  test('a cleanup failure after the merge labels the closed bead cleanup-pending, merged_commit kept', async () => {
    const { dir: wt } = repo.makeBead('bw-k', 'k.txt');
    const backend = memoryBackend([bead('bw-k', wt)]);
    const q = queueFor(backend, PASS, { ...repo.git, removeBranch: async () => { throw new Error('branch is locked'); } });
    const out = await q.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'cleanup-pending');
    const b = backend.all.get('bw-k') as Issue;
    assert.strictEqual(b.status, 'closed');
    assert.deepStrictEqual(b.labels, ['dispatch-cleanup-pending']);
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], repo.mainSha());
  });

  test('a bead whose recorded commit is already on main is closed without a second squash', async () => {
    const { dir: wt } = repo.makeBead('bw-r', 'r.txt');
    const landed = await repo.git.land('bead/bw-r', 'manual landing');
    assert.ok(landed.ok);
    const before = repo.mainSha();
    const seed = bead('bw-r', wt);
    const backend = memoryBackend([{ ...seed, metadata: { ...seed.metadata, [META_MERGED_COMMIT]: before } }]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(repo.mainSha(), before);
    assert.strictEqual((backend.all.get('bw-r') as Issue).status, 'closed');
  });

  test('bw-buqh: a crash between land() landing the squash and the merged_commit write is recovered -- a fresh pass finds the already-landed commit by its exact message and closes the bead without squashing twice', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    // The crash: `one()` would land with this exact message (Title of bw-a / Summary of bw-a, per `queuedBead`); here
    // it already landed and pushed to main, but the process died before `setMetadata(merged_commit, ...)` ran, so the
    // bead still has no merged_commit when the next pass reads it.
    const landed = await repo.git.land('bead/bw-a', 'Title of bw-a (bw-a)\n\nSummary of bw-a');
    assert.ok(landed.ok);
    const before = repo.mainSha();

    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(repo.mainSha(), before, 'no second squash: the crash-landed commit was reused, not re-landed');
    const done = backend.all.get('bw-a') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], (landed as { commit: string }).commit);
    assert.strictEqual(done.status, 'closed');
    assert.deepStrictEqual(done.labels, []);
  });

  test('bw-buqh: a land that adds nothing to main for an unrelated reason (not a crashed recovery) still reports stuck, since no commit matches the bead\'s own message', async () => {
    const { dir: wt } = repo.makeBead('bw-z', 'z.txt');
    repo.commitMain('z.txt'); // coincidentally identical content lands on main through some other commit
    const backend = memoryBackend([bead('bw-z', wt)]);

    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.match((out[0] as { reason: string }).reason, /adds nothing/);
    const b = backend.all.get('bw-z') as Issue;
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], undefined);
    assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
  });

  test('a trailing pass queued with a snapshot read before the first pass finished never re-reports an already-merged bead (bw-hfhc)', async () => {
    const { dir: wt } = repo.makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    const q = queueFor(backend);
    const first = [...backend.all.values()]; // still dispatch-merging, not closed
    const p1 = q.process(first);
    // A second caller reads the same stale snapshot and calls in while the first pass is still running.
    const p2 = q.process(first);
    assert.strictEqual(p2, p1, 'both calls resolve to the one run, trailing pass included');

    const out = await p1;
    assert.deepStrictEqual(out.map((o) => `${o.kind} ${o.id}`), ['merged bw-a'], 'no second, misleading "no longer queued" outcome for the bead that already merged');
  });

  test('bw-tugd: a close rejected after a successful land (e.g. still blocked) does not leave the bead silently dispatch-merging -- it is surfaced in Needs You with the close error, merged_commit kept', async () => {
    const { dir: wt } = repo.makeBead('bw-x', 'x.txt');
    const inner = memoryBackend([bead('bw-x', wt)]);
    const backend: QueueBackend = {
      addLabel: (id, l) => inner.addLabel(id, l),
      removeLabel: (id, l) => inner.removeLabel(id, l),
      relabel: (id, add, remove) => inner.relabel(id, add, remove),
      setMetadata: (id, k, v) => inner.setMetadata(id, k, v),
      show: (id) => inner.show(id),
      close: async () => { throw new Error('cannot close blocked issue: bw-x is blocked by [bw-y] (use --force to override)'); },
    };
    const out = await queueFor(backend).process([...inner.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck', 'not a bare error outcome');
    assert.match((out[0] as { reason: string }).reason, /blocked by \[bw-y\]/);
    const b = inner.all.get('bw-x') as Issue;
    assert.strictEqual(b.status, 'in_progress', 'the close failed, so the bead is not closed');
    assert.deepStrictEqual(b.labels, ['dispatch-waiting'], 'moved out of dispatch-merging into Needs You');
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], repo.mainSha(), 'the land already on main is not reverted');
    assert.match(String(b.metadata?.failure_reason), /blocked by \[bw-y\]/);
  });

  test('bw-bnak: a merged branch with three commits records first_commit_at (the earliest one\'s author time) and branch_commit_count 3', async () => {
    const { dir: wt, branch } = repo.makeBead('bw-s', 's1.txt');
    const first = repo.branchTip(branch);
    repo.commitBranch(branch, 's2.txt');
    repo.commitBranch(branch, 's3.txt');
    const backend = memoryBackend([bead('bw-s', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    const done = backend.all.get('bw-s') as Issue;
    assert.strictEqual(done.metadata?.[META_FIRST_COMMIT_AT], repo.commitAuthorTime(first));
    assert.strictEqual(done.metadata?.[META_BRANCH_COMMIT_COUNT], '3');
  });

  test('bw-bnak: a failure to compute first_commit_at/branch_commit_count is recorded as absent and never blocks the merge', async () => {
    const { dir: wt } = repo.makeBead('bw-t', 't.txt');
    const backend = memoryBackend([bead('bw-t', wt)]);
    const q = queueFor(backend, PASS, { ...repo.git, branchStats: async () => { throw new Error('boom'); } });
    const out = await q.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    const done = backend.all.get('bw-t') as Issue;
    assert.strictEqual(done.metadata?.[META_FIRST_COMMIT_AT], undefined);
    assert.strictEqual(done.metadata?.[META_BRANCH_COMMIT_COUNT], undefined);
  });

  test('beads without dispatch-merging are left alone', async () => {
    const { dir: wt } = repo.makeBead('bw-n', 'n.txt');
    const backend = memoryBackend([bead('bw-n', wt, { labels: ['dispatch-needs-merge'] })]);
    const out = await queueFor(backend).process([...backend.all.values()]);
    assert.deepStrictEqual(out, []);
  });

  suite('retryCleanup (bw-rzuv.4)', () => {
    /** A bead merged by the queue whose cleanup failed once: closed, cleanup-pending, merged_commit on main. */
    async function pendingBead(id: string) {
      const { dir: wt } = repo.makeBead(id, `${id}.txt`);
      const backend = memoryBackend([bead(id, wt)]);
      let fail = true;
      const q = queueFor(backend, PASS, { ...repo.git, removeWorktree: async (d) => (fail ? Promise.reject(new Error('locked')) : repo.git.removeWorktree(d)) });
      const out = await q.process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'cleanup-pending');
      fail = false;
      return { q, backend, wt, id };
    }

    test('removes the worktree, branch and verify-run logs through the queue cleanup and drops the label', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-p');
      repo.makeVerifyLog(id);
      await q.retryCleanup(id);
      assert.strictEqual(repo.folderExists(wt), false);
      assert.strictEqual(repo.localBranchExists(`bead/${id}`), false);
      assert.strictEqual(repo.verifyLogExists(id), false);
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, []);
    });

    test('cleanupFacts: merged and clean, then dirty after an untracked file appears', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-d');
      const issue = backend.all.get(id) as Issue;
      assert.deepStrictEqual(await q.cleanupFacts(issue), { mergedOnMain: true, worktreeDirty: false });
      repo.makeUntracked(wt, 'scratch.txt');
      assert.deepStrictEqual(await q.cleanupFacts(issue), { mergedOnMain: true, worktreeDirty: true });
    });

    test('refuses a dirty worktree and leaves the label', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-e');
      repo.makeUntracked(wt, 'scratch.txt');
      await assert.rejects(q.retryCleanup(id), /uncommitted or untracked/);
      assert.ok(repo.folderExists(wt));
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, ['dispatch-cleanup-pending']);
    });

    test('refuses while a pass is running', async () => {
      const { q, id } = await pendingBead('bw-f');
      (q as unknown as { running: Promise<unknown> }).running = new Promise(() => undefined);
      assert.strictEqual(q.busy(), true);
      await assert.rejects(q.retryCleanup(id), /merge queue/);
    });

    test('a worktree that is already gone still cleans up and drops the label', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-g');
      repo.dropWorktree(wt);
      await q.retryCleanup(id);
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, []);
    });

    test('an orphaned folder (git forgot the worktree, a lock kept the files) reads clean in a dirty main checkout and is removed (bw-ezvg)', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-h');
      // what a locked file leaves behind on Windows: the .git link gone, the worktree pruned, the rest still on disk
      repo.orphan(wt);
      repo.makeStray('stray.txt');
      assert.ok(repo.folderExists(wt));

      assert.deepStrictEqual(await q.cleanupFacts(backend.all.get(id) as Issue), { mergedOnMain: true, worktreeDirty: false });
      await q.retryCleanup(id);
      assert.strictEqual(repo.folderExists(wt), false);
      assert.strictEqual(repo.localBranchExists(`bead/${id}`), false);
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, []);
      assert.ok(repo.strayExists('stray.txt'), 'the main checkout is untouched');
    });
  });

  suite('unlabeledCleanupFacts / markUnlabeledCleanupPending (bw-ftbk)', () => {
    /** A bead closed OUTSIDE the queue entirely (a raw `bd close`, or any close action from before
     * bw-ftbk): never labeled dispatch-cleanup-pending, `over.metadata` decides what it recorded. */
    function closedOutsideQueue(id: string, wt: string, over: Partial<Issue> = {}) {
      return bead(id, wt, { status: 'closed', labels: [], ...over });
    }

    test('a squash-merged bead whose recorded merged_commit IS on main: eligible, and marking it adds the label', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-k', 'k.txt');
      const land = await repo.git.land(branch, 'Title of bw-k (bw-k)');
      assert.ok(land.ok);
      const backend = memoryBackend([closedOutsideQueue('bw-k', wt, { metadata: { git_branch: branch, git_worktree_path: wt, merged_commit: (land as { commit: string }).commit } })]);
      const q = queueFor(backend);

      const facts = await q.unlabeledCleanupFacts(backend.all.get('bw-k') as Issue);
      assert.deepStrictEqual(facts, { hasLeftover: true, commit: (land as { commit: string }).commit, worktreeDirty: false });

      await q.markUnlabeledCleanupPending('bw-k');
      assert.deepStrictEqual((backend.all.get('bw-k') as Issue).labels, ['dispatch-cleanup-pending']);
      assert.strictEqual((backend.all.get('bw-k') as Issue).metadata?.merged_commit, (land as { commit: string }).commit);
    });

    test('a fast-forward-merged bead: no merged_commit recorded, but its branch tip is on main -- still eligible', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-j', 'j.txt');
      repo.fastForwardMain(branch); // the one merge shape the queue's own squash-only `land` never produces
      const backend = memoryBackend([closedOutsideQueue('bw-j', wt, { metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);

      const facts = await q.unlabeledCleanupFacts(backend.all.get('bw-j') as Issue);
      assert.strictEqual(facts.hasLeftover, true);
      assert.strictEqual(facts.commit, repo.branchTip(branch));

      await q.markUnlabeledCleanupPending('bw-j');
      assert.deepStrictEqual((backend.all.get('bw-j') as Issue).labels, ['dispatch-cleanup-pending']);
      assert.strictEqual((backend.all.get('bw-j') as Issue).metadata?.merged_commit, repo.branchTip(branch));
    });

    test('a squash-merged bead with NEITHER merged_commit recorded NOR a branch tip on main: not eligible, never guessed (bw-reme.10-shaped)', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-r', 'r.txt');
      await repo.git.land(branch, 'Title of bw-r (bw-r)'); // squashed: the branch's own tip never becomes an ancestor
      const backend = memoryBackend([closedOutsideQueue('bw-r', wt, { metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);

      const facts = await q.unlabeledCleanupFacts(backend.all.get('bw-r') as Issue);
      assert.deepStrictEqual(facts, { hasLeftover: true, commit: undefined, worktreeDirty: false });

      await assert.rejects(q.markUnlabeledCleanupPending('bw-r'), /provably on main/);
      assert.deepStrictEqual((backend.all.get('bw-r') as Issue).labels, []);
    });

    test('a dirty leftover worktree: eligible (fast-forward-merged) but not markable until it is clean', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-d2', 'd2.txt');
      repo.fastForwardMain(branch); // provably merged, so the dirty check is what actually blocks it
      repo.makeUntracked(wt, 'scratch.txt');
      const backend = memoryBackend([closedOutsideQueue('bw-d2', wt, { metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);

      const facts = await q.unlabeledCleanupFacts(backend.all.get('bw-d2') as Issue);
      assert.strictEqual(facts.commit, repo.branchTip(branch));
      assert.strictEqual(facts.worktreeDirty, true);
      await assert.rejects(q.markUnlabeledCleanupPending('bw-d2'), /uncommitted or untracked/);
      assert.deepStrictEqual((backend.all.get('bw-d2') as Issue).labels, []);
    });

    test('worktree and branch both already gone: not a leftover, nothing to mark', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-g2', 'g2.txt');
      repo.dropWorktree(wt);
      await repo.git.removeBranch(branch);
      const backend = memoryBackend([closedOutsideQueue('bw-g2', wt, { metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);

      assert.deepStrictEqual(await q.unlabeledCleanupFacts(backend.all.get('bw-g2') as Issue), { hasLeftover: false, worktreeDirty: false });
      await q.markUnlabeledCleanupPending('bw-g2'); // no-op, must not throw
      assert.deepStrictEqual((backend.all.get('bw-g2') as Issue).labels, []);
    });

    test('a bead already dispatch-cleanup-pending, or no longer closed: markUnlabeledCleanupPending is a no-op', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-p2', 'p2.txt');
      const backend = memoryBackend([closedOutsideQueue('bw-p2', wt, { labels: ['dispatch-cleanup-pending'], metadata: { git_branch: branch, git_worktree_path: wt } })]);
      const q = queueFor(backend);
      await q.markUnlabeledCleanupPending('bw-p2');
      assert.deepStrictEqual((backend.all.get('bw-p2') as Issue).labels, ['dispatch-cleanup-pending'], 'untouched -- R3 owns it now, not this method');
    });
  });

  suite('bw-hvjk: land recovery (retry, rebase, auto-resolve)', () => {
    function queueWith(backend: QueueBackend, over: Partial<MergeQueueDeps> = {}): MergeQueue {
      return new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, ...over });
    }

    test('AC1: a push rejected because main moved is retried (re-fetch, re-squash, re-push), landing once it stops being rejected', async () => {
      const { dir: wt } = repo.makeBead('bw-r1', 'r1.txt');
      repo.rejectPushesToMain(2); // red, red, then green -- within the default cap of 3
      const backend = memoryBackend([bead('bw-r1', wt)]);
      const out = await queueWith(backend).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
    });

    test('AC1: still rejected once the cap is spent goes Stuck with the final reason, main untouched', async () => {
      const { dir: wt } = repo.makeBead('bw-r2', 'r2.txt');
      repo.rejectPushesToMain(); // forever
      const before = repo.mainSha();
      const backend = memoryBackend([bead('bw-r2', wt)]);
      const out = await queueWith(backend, { landRetries: () => 2 }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /push.*after 2 attempts/s);
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(repo.originMainSha(), before);
    });

    test('AC2: a squash conflict that a real rebase resolves cleanly lands via the queue, never Stuck, with the rebased tip verified', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-r3', 'root', 'branch edit');
      repo.commitMain('root', 'main edit'); // the squash would conflict
      repo.forceRebaseResolves(branch); // a real rebase would not (bw-hvjk test seam)
      const backend = memoryBackend([bead('bw-r3', wt)]);
      const out = await queueWith(backend).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
    });
  });

  suite('bw-jbnb.4: the merge queue reinstalls the kit when a landed change touches kit/', () => {
    test('reinstalls the kit: after landing a bead whose diff touches kit/, main\'s tip passes install.js --check', async () => {
      repo.installKitTooling();
      const { dir: wt } = repo.makeBead('bw-k', 'kit/hooks/new-guard.js', 'guard v2');
      const recorded: Array<[string, BeadEvent]> = [];
      const backend = memoryBackend([bead('bw-k', wt)]);
      const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events: { record: async (id, e) => void recorded.push([id, e]) } });
      const out = await queue.process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      const check = repo.kitCheck();
      assert.ok(check.ok, check.output);
      const done = backend.all.get('bw-k') as Issue;
      assert.strictEqual(repo.parentOf(repo.mainSha()), done.metadata?.[META_MERGED_COMMIT], 'merged_commit is the squash; the reinstall sits on top of it');
      assert.strictEqual(repo.originMainSha(), repo.mainSha(), 'both pushed');
      assert.strictEqual(done.status, 'closed');
      assert.deepStrictEqual(
        recorded.filter(([, e]) => e.kind === 'step' && e.step === 'reinstall-kit').map(([, e]) => e),
        [
          { kind: 'step', step: 'reinstall-kit', edge: 'started' },
          { kind: 'step', step: 'reinstall-kit', edge: 'ended', outcome: 'passed' },
        ],
      );
    });

    test('reinstalls the kit only for a kit/ change: landing a bead that does not touch kit/ runs no install', async () => {
      repo.installKitTooling();
      const before = repo.mainCommitCount();
      const { dir: wt } = repo.makeBead('bw-n', 'n.txt');
      const recorded: Array<[string, BeadEvent]> = [];
      const backend = memoryBackend([bead('bw-n', wt)]);
      const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events: { record: async (id, e) => void recorded.push([id, e]) } });
      const out = await queue.process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
      assert.strictEqual(repo.mainCommitCount(), before + 1, 'the squash alone');
      assert.strictEqual((backend.all.get('bw-n') as Issue).metadata?.[META_MERGED_COMMIT], repo.mainSha());
      assert.deepStrictEqual(recorded.filter(([, e]) => e.kind === 'step' && e.step === 'reinstall-kit'), []);
    });

    test('reinstalls the kit or nothing: a failing install sends the bead to Stuck with the install error as failure_reason, main unchanged', async () => {
      repo.installKitTooling();
      repo.breakKitInstall('install exploded: settings.json is not JSON');
      const { dir: wt } = repo.makeBead('bw-f', 'kit/hooks/new-guard.js', 'guard v2');
      const before = repo.mainSha();
      const backend = memoryBackend([bead('bw-f', wt)]);
      const out = await queueFor(backend).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck', JSON.stringify(out[0]));
      const b = backend.all.get('bw-f') as Issue;
      assert.match(String(b.metadata?.[META_FAILURE_REASON]), /^kit reinstall failed for bw-f, nothing was merged: .*install exploded: settings\.json is not JSON/s);
      assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
      assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], undefined);
      assert.strictEqual(repo.mainSha(), before, 'main unchanged');
      assert.strictEqual(repo.originMainSha(), before, 'origin unchanged');
      assert.ok(repo.folderExists(wt), 'worktree kept');
    });
  });

  suite('bw-eptd.8: a conflict or a post-rebase test failure goes to the bead\'s own session', () => {
    const sentTo = () => {
      const calls: Array<{ id: string; failure: IntegrationFailure }> = [];
      const fixInSession = async (issue: Issue, failure: IntegrationFailure): Promise<MergeFixOutcome> => {
        calls.push({ id: issue.id, failure });
        return { sent: true, attempt: 1, via: 'message' };
      };
      return { calls, fixInSession };
    };

    test('a squash conflict a plain rebase cannot clear is sent to the session once, the rebase left paused for it; main untouched, a conflict event recorded', async () => {
      const { dir: wt } = repo.makeBead('bw-r4', 'root', 'branch edit');
      repo.commitMain('root', 'main edit');
      const before = repo.mainSha();
      const { calls, fixInSession } = sentTo();
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-r4', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events, fixInSession }).process([...backend.all.values()]);

      assert.deepStrictEqual(out[0], { kind: 'sent-back', id: 'bw-r4', reason: 'rebase onto main conflicts in: root' });
      assert.deepStrictEqual(calls, [{ id: 'bw-r4', failure: { kind: 'conflict', files: ['root'] } }]);
      assert.strictEqual(await repo.git.rebaseInProgress(wt), true, 'left paused for the session to finish');
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(repo.originMainSha(), before);
      assert.deepStrictEqual(recorded.filter(([, e]) => e.kind !== 'step'), [['bw-r4', { kind: 'conflict', files: ['root'] }]], 'no failed state: it did not wait on the human');
    });

    test('a refused send (budget spent) aborts the rebase and waits on the human: conflict, failure_reason naming the files and why', async () => {
      const { dir: wt } = repo.makeBead('bw-r5', 'root', 'branch edit');
      repo.commitMain('root', 'main edit');
      const before = repo.mainSha();
      const backend = memoryBackend([bead('bw-r5', wt)]);
      const out = await new MergeQueue({
        backend,
        git: repo.git,
        workspaceFor: repo.workspaceFor,
        commands: PASS,
        fixInSession: async () => ({ sent: false, reason: 'budget-spent', message: 'bw-r5 has used 2 of 2 merge fixes (beadweaver.lite.mergeFixRetries)' }),
      }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      const b = backend.all.get('bw-r5') as Issue;
      assert.deepStrictEqual(b.labels, ['dispatch-waiting']);
      assert.strictEqual(b.metadata?.[META_WAITING_REASON], 'conflict');
      assert.match(String(b.metadata?.[META_FAILURE_REASON]), /conflicts in: root; not sent to its session: bw-r5 has used 2 of 2 merge fixes/);
      assert.strictEqual(await repo.git.rebaseInProgress(wt), false, 'aborted, worktree clean');
      assert.strictEqual(repo.mainSha(), before);
    });

    test('with no fixInSession configured a conflict waits on the human at once, the rebase aborted', async () => {
      const { dir: wt } = repo.makeBead('bw-r6', 'root', 'branch edit');
      repo.commitMain('root', 'main edit');
      const before = repo.mainSha();
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-r6', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(await repo.git.rebaseInProgress(wt), false);
      assert.strictEqual((backend.all.get('bw-r6') as Issue).metadata?.[META_WAITING_REASON], 'conflict');
      assert.deepStrictEqual(
        recorded.filter(([, e]) => e.kind !== 'step'),
        [
          ['bw-r6', { kind: 'conflict', files: ['root'] }],
          ['bw-r6', { kind: 'state', to: 'failed', reason: 'merge queue check failed: rebase onto main conflicts in: root' }],
        ],
      );
    });

    test('a pre-land test failure (sole failing check: rerun) is sent to the session as a test failure; main untouched', async () => {
      const { dir: wt } = repo.makeBead('bw-t1', 't1.txt');
      const before = repo.mainSha();
      const { calls, fixInSession } = sentTo();
      const backend = memoryBackend([bead('bw-t1', wt)]);
      const workspaceFor = (issue: Issue): VerifyWorkspace | undefined => {
        const ws = repo.workspaceFor(issue);
        return ws && { ...ws, failingTests: async () => ['suite > breaks on main'] };
      };
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor, commands: failing, fixInSession }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'sent-back', JSON.stringify(out[0]));
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].failure.kind, 'tests');
      assert.deepStrictEqual((calls[0].failure as { tests: string[] }).tests, ['suite > breaks on main']);
      assert.strictEqual(repo.mainSha(), before);
    });

    test('a pre-land failure that is not integration (acceptance) is never sent to the session', async () => {
      const { dir: wt } = repo.makeBead('bw-t2', 't2.txt');
      const { calls, fixInSession } = sentTo();
      const backend = memoryBackend([bead('bw-t2', wt, { acceptanceCriteria: '1. it works\n2. also this' })]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, fixInSession }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.deepStrictEqual(calls, []);
      assert.strictEqual((backend.all.get('bw-t2') as Issue).metadata?.[META_WAITING_REASON], 'checks-failed');
    });
  });

  suite('bw-vwgq.3: pre-land rebase conflict recovery', () => {
    test('AC3: a pre-land failure that is not a rebase conflict (acceptance) goes straight to Stuck without ever attempting a rebase', async () => {
      const { dir: wt } = repo.makeBead('bw-ac', 'ac.txt');
      const before = repo.mainSha();
      let rebaseCalls = 0;
      const git: QueueGit = {
        ...repo.git,
        rebaseOntoMain: async (branch, dir) => {
          rebaseCalls += 1;
          return repo.git.rebaseOntoMain(branch, dir);
        },
      };
      const seed = bead('bw-ac', wt);
      const backend = memoryBackend([
        { ...seed, acceptanceCriteria: '1. it works\n2. also this', metadata: { ...seed.metadata, ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]) } },
      ]);
      const out = await new MergeQueue({ backend, git, workspaceFor: repo.workspaceFor, commands: PASS }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'stuck');
      assert.match((out[0] as { reason: string }).reason, /criterion 2 has no ac_evidence/);
      assert.strictEqual(rebaseCalls, 0, 'a non-rebase failure never attempts a rebase');
      assert.strictEqual(repo.mainSha(), before);
      assert.strictEqual(repo.originMainSha(), before);
    });
  });

  suite('bw-ajwn.3: mergeQueue step events', () => {
    const steps = (recorded: Array<[string, BeadEvent]>) =>
      recorded.filter(([, e]) => e.kind === 'step').map(([, e]) => `${(e as { step: string }).step} ${(e as { edge: string }).edge}`);

    test('a fake landing emits re-verify, squash, push, close step events in order with durations', async () => {
      const { dir: wt } = repo.makeBead('bw-sq', 'sq.txt');
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-sq', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(steps(recorded), [
        're-verify started',
        're-verify ended',
        'squash started',
        'squash ended',
        'push started',
        'push ended',
        'close started',
        'close ended',
      ]);
      // Each pair's own 'ended' carries the outcome `timelineOf` (bw-ajwn.1) reads alongside the started/ended
      // timestamps `EventLog` stamps when it actually writes these -- durations are that model's job, already
      // covered by src/test/suite/timeline.test.ts; this only checks the right pairs are emitted, in order.
      assert.deepStrictEqual(
        recorded.filter(([, e]) => e.kind === 'step' && e.edge === 'ended').map(([, e]) => (e as { outcome?: string }).outcome),
        ['passed', 'passed', 'passed', 'passed'],
      );
    });

    test('a conflict path (squash conflict, rebase recovers) adds a rebase step between the failed squash and the retried landing', async () => {
      const { dir: wt, branch } = repo.makeBead('bw-sqc', 'root', 'branch edit');
      repo.commitMain('root', 'main edit'); // the squash would conflict
      repo.forceRebaseResolves(branch); // a real rebase would not (bw-hvjk test seam)
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-sqc', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(steps(recorded), [
        're-verify started',
        're-verify ended',
        'squash started', // attempt 1: conflicts
        'squash ended',
        'rebase started', // land recovery
        'rebase ended',
        're-verify started', // rebaseAndResolve's own reverify
        're-verify ended',
        'squash started', // attempt 2: on the rebased tip
        'squash ended',
        'push started',
        'push ended',
        'close started',
        'close ended',
      ]);
      const failedSquash = recorded.find(([, e]) => e.kind === 'step' && e.step === 'squash' && e.edge === 'ended' && e.outcome === 'failed');
      assert.ok(failedSquash, 'the first squash attempt is recorded as failed, carrying the conflict reason');
      assert.match(String((failedSquash![1] as { detail?: string }).detail), /conflict in root/);
    });

    test('a push race adds retry steps with attempt numbers', async () => {
      const { dir: wt } = repo.makeBead('bw-sqp', 'sqp.txt');
      repo.rejectPushesToMain(2); // red, red, then green -- within the default cap of 3
      const recorded: Array<[string, BeadEvent]> = [];
      const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
      const backend = memoryBackend([bead('bw-sqp', wt)]);
      const out = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: PASS, events }).process([...backend.all.values()]);

      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(steps(recorded), [
        're-verify started',
        're-verify ended',
        'squash started',
        'squash ended',
        'push started', // attempt 1: rejected
        'push ended',
        'squash started',
        'squash ended',
        'push started', // attempt 2: rejected
        'push ended',
        'squash started',
        'squash ended',
        'push started', // attempt 3: lands
        'push ended',
        'close started',
        'close ended',
      ]);
      const pushEnds = recorded.filter(([, e]) => e.kind === 'step' && e.step === 'push' && e.edge === 'ended');
      assert.deepStrictEqual(
        pushEnds.map(([, e]) => [(e as { outcome?: string }).outcome, (e as { detail?: string }).detail]),
        [
          ['failed', 'attempt 1 of 3'],
          ['failed', 'attempt 2 of 3'],
          ['passed', undefined],
        ],
      );
    });
  });

  suite('bw-eawb: mergeQueue run log tagging', () => {
    test('the queue asks for a workspace whose test runs are tagged source "queue" with the bead under test', async () => {
      const { dir: wt } = repo.makeBead('bw-tag', 'tag.txt');
      const tags: unknown[] = [];
      const backend = memoryBackend([bead('bw-tag', wt)]);
      const out = await new MergeQueue({
        backend,
        git: repo.git,
        workspaceFor: (issue, tag) => {
          tags.push(tag);
          return repo.workspaceFor(issue);
        },
        commands: PASS,
      }).process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'merged');
      assert.deepStrictEqual(tags, [{ source: 'queue', beads: ['bw-tag'] }]);
    });

    test('runLogEnv carries the tag to the runners as BW_RUN_SOURCE / BW_RUN_BEADS; no tag, no env', () => {
      assert.deepStrictEqual(runLogEnv({ source: 'queue', beads: ['bw-a'] }), { BW_RUN_SOURCE: 'queue', BW_RUN_BEADS: 'bw-a' });
      assert.deepStrictEqual(runLogEnv(undefined), {});
    });

    test('a mergeQueue batch check lists every bead in the batch, in batch order', () => {
      const tag = batchRunTag([{ id: 'bw-a' }, { id: 'bw-b' }, { id: 'bw-c' }]);
      assert.deepStrictEqual(tag, { source: 'queue', beads: ['bw-a', 'bw-b', 'bw-c'] });
      assert.deepStrictEqual(runLogEnv(tag), { BW_RUN_SOURCE: 'queue', BW_RUN_BEADS: 'bw-a,bw-b,bw-c' });
    });
  });
});
