import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { META_MERGED_COMMIT } from '../../../dispatch/conventions';
import { MergeQueue, QueueBackend, QueueGit } from '../../../dispatch/mergeQueue';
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
      assert.deepStrictEqual(b.labels, ['dispatch-failed']);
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
    assert.deepStrictEqual(b.labels, ['dispatch-failed']);
    assert.strictEqual(b.status, 'in_progress');
    assert.match(String(b.metadata?.failure_reason), /rerun/);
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
});
