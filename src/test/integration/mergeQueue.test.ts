import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { META_MERGED_COMMIT } from '../../dispatch/conventions';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { MergeQueue, QueueBackend } from '../../dispatch/mergeQueue';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';

/** The scratch repo: `main` with a local bare `origin`; bead branches live in .beads/worktrees like the launcher's. */
let root: string;
let repo: string;
let origin: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function removeTree(dir: string): void {
  const clear = (d: string): void => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        clear(full);
      } else {
        fs.chmodSync(full, 0o666);
      }
    }
  };
  clear(dir);
  fs.rmSync(dir, { recursive: true, force: true });
}

function commitIn(cwd: string, file: string, content = file): string {
  fs.writeFileSync(path.join(cwd, file), content);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', `add ${file}`);
  return git(cwd, 'rev-parse', 'HEAD');
}

/** A bead branch with one commit, pushed, in its own worktree; returns the worktree path. */
function makeBead(id: string, file: string, content = file): string {
  const wt = path.join(repo, '.beads', 'worktrees', id);
  git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
  commitIn(wt, file, content);
  git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
  return wt;
}

function bead(id: string, wt: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: `Title of ${id}`,
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: '1. it works',
    labels: ['dispatch-merging'],
    dependencies: [],
    metadata: {
      outcome: 'done',
      summary: `Summary of ${id}`,
      ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]),
      git_branch: `bead/${id}`,
      git_worktree_path: wt,
    },
    ...over,
  };
}

/** An in-memory bd. */
function memoryBackend(issues: Issue[], calls: string[] = []): QueueBackend & { all: Map<string, Issue> } {
  const all = new Map(issues.map((i) => [i.id, structuredClone(i)]));
  const get = (id: string) => all.get(id) as Issue;
  return {
    all,
    async show(id) {
      return structuredClone(get(id));
    },
    async addLabel(id, l) {
      calls.push(`+${l} ${id}`);
      get(id).labels = [...(get(id).labels ?? []), l];
    },
    async removeLabel(id, l) {
      calls.push(`-${l} ${id}`);
      get(id).labels = (get(id).labels ?? []).filter((x) => x !== l);
    },
    async setMetadata(id, k, v) {
      calls.push(`meta ${k} ${id}`);
      get(id).metadata = { ...get(id).metadata, [k]: v };
    },
    async close(id, reason) {
      calls.push(`close ${id}`);
      get(id).status = 'closed';
      get(id).notes = reason;
    },
  };
}

const PASS = ['node -e "process.exit(0)"'];

function queueFor(backend: QueueBackend, commands: string[] = PASS): MergeQueue {
  return new MergeQueue({
    backend,
    git: gitQueueGit(repo),
    workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
    commands,
  });
}

suite('MergeQueue (scratch repo + local bare origin)', function () {
  this.timeout(60000); // real git and a real check command per bead

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-queue-'));
    origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    commitIn(repo, 'root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    // the launcher's worktrees are untracked files of the main checkout
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
  });
  teardown(() => removeTree(root));

  test('a passing bead is squash-merged with the handoff summary, pushed, recorded, closed and cleaned up', async () => {
    const wt = makeBead('bw-a', 'a.txt');
    const backend = memoryBackend([bead('bw-a', wt)]);
    await queueFor(backend).process([...backend.all.values()]);

    const squash = git(repo, 'rev-parse', 'main');
    assert.strictEqual(git(repo, 'rev-list', '--count', 'HEAD'), '2', 'one new commit on main, however many the branch had');
    assert.strictEqual(git(repo, 'rev-list', '--parents', '-n1', squash).split(' ').length, 2, 'a squash commit has one parent');
    assert.match(git(repo, 'log', '-1', '--format=%B', squash), /Title of bw-a[\s\S]*Summary of bw-a/);
    assert.ok(fs.existsSync(path.join(repo, 'a.txt')), 'local main updated');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), squash, 'main pushed');
    const done = backend.all.get('bw-a') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');
    assert.deepStrictEqual(done.labels, []);
    assert.strictEqual(git(repo, 'branch', '--list', 'bead/bw-a'), '', 'local branch deleted');
    assert.strictEqual(git(origin, 'branch', '--list', 'bead/bw-a'), '', 'remote branch deleted');
    assert.ok(!fs.existsSync(wt), 'worktree removed');
  });

  test('bw-rdcs.19 AC5: a manual bead (no dispatch_sling or dispatch_session) that reached dispatch-needs-merge is squash-merged, recorded and closed the same way', async () => {
    const wt = makeBead('bw-man', 'man.txt');
    // dispatch-human on manual claims (bw-zywh.4): the bead never carries dispatch_sling or dispatch_session.
    const manual = bead('bw-man', wt, { metadata: { outcome: 'done', summary: 'Summary of bw-man', ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]), git_branch: 'bead/bw-man', git_worktree_path: wt, claude_session_id: 'c-1' } });
    assert.strictEqual(manual.metadata?.dispatch_sling, undefined);
    assert.strictEqual(manual.metadata?.dispatch_session, undefined);
    const backend = memoryBackend([manual]);
    await queueFor(backend).process([...backend.all.values()]);

    const squash = git(repo, 'rev-parse', 'main');
    const done = backend.all.get('bw-man') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');
    assert.deepStrictEqual(done.labels, []);
    assert.strictEqual(done.metadata?.dispatch_sling, undefined);
    assert.strictEqual(done.metadata?.dispatch_session, undefined);
  });

  test('a [review] criterion not in review_approval is stuck naming it, main unchanged; a covering approval squashes and closes (bw-puwb.1)', async () => {
    const wt = makeBead('bw-r', 'r.txt');
    const before = git(repo, 'rev-parse', 'main');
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
      assert.strictEqual(git(repo, 'rev-parse', 'main'), before);
      assert.strictEqual(git(origin, 'rev-parse', 'main'), before);
    }
    const approved = memoryBackend([bead('bw-r', wt, { acceptanceCriteria: criteria, metadata: { ...reviewed(wt), review_approval: JSON.stringify({ criteria: [2, 3], by: 'g', at: '2026-10-09T10:00:00.000Z' }) } })]);
    const out = await queueFor(approved).process([...approved.all.values()]);
    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual((approved.all.get('bw-r') as Issue).status, 'closed');
    assert.notStrictEqual(git(repo, 'rev-parse', 'main'), before);
  });

  const failing = ['node -e "process.exit(1)"'];

  test('a failing check leaves main and the branch untouched and the bead stuck with the reason', async () => {
    const wt = makeBead('bw-f', 'f.txt');
    const before = git(repo, 'rev-parse', 'main');
    const backend = memoryBackend([bead('bw-f', wt)]);
    const out = await queueFor(backend, failing).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.strictEqual(git(repo, 'rev-parse', 'main'), before);
    assert.strictEqual(git(origin, 'rev-parse', 'main'), before);
    const b = backend.all.get('bw-f') as Issue;
    assert.deepStrictEqual(b.labels, ['dispatch-failed']);
    assert.strictEqual(b.status, 'in_progress');
    assert.match(String(b.metadata?.failure_reason), /rerun/);
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], undefined);
    assert.ok(fs.existsSync(wt), 'worktree kept');
    assert.ok(git(origin, 'branch', '--list', 'bead/bw-f') !== '', 'remote branch kept');
  });

  test('the check reruns against current main: work that passed alone fails once main has moved', async () => {
    const wt = makeBead('bw-m', 'm.txt');
    commitIn(repo, 'poison.txt'); // lands on main after the bead branched
    git(repo, 'push', '-q', 'origin', 'main');
    const before = git(repo, 'rev-parse', 'main');
    const backend = memoryBackend([bead('bw-m', wt)]);
    const out = await queueFor(backend, ['node -e "process.exit(require(\'fs\').existsSync(\'poison.txt\')?1:0)"']).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.strictEqual(git(repo, 'rev-parse', 'main'), before);
  });

  test('a branch that conflicts with main is stuck, main untouched', async () => {
    const wt = makeBead('bw-c', 'root', 'branch edit');
    commitIn(repo, 'root', 'main edit');
    git(repo, 'push', '-q', 'origin', 'main');
    const before = git(repo, 'rev-parse', 'main');
    const backend = memoryBackend([bead('bw-c', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.match((out[0] as { reason: string }).reason, /conflict/);
    assert.strictEqual(git(origin, 'rev-parse', 'main'), before);
    assert.strictEqual(git(repo, 'rev-parse', 'main'), before);
  });

  test('a rejected push leaves local and remote main untouched and the bead stuck', async () => {
    const wt = makeBead('bw-p', 'p.txt');
    const hook = path.join(origin, 'hooks', 'pre-receive');
    fs.writeFileSync(hook, '#!/bin/sh\nwhile read old new ref; do [ "$ref" = refs/heads/main ] && exit 1; done\nexit 0\n', { mode: 0o755 });
    const before = git(repo, 'rev-parse', 'main');
    const backend = memoryBackend([bead('bw-p', wt)]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'stuck');
    assert.match((out[0] as { reason: string }).reason, /push/);
    assert.strictEqual(git(repo, 'rev-parse', 'main'), before);
    assert.strictEqual(git(origin, 'rev-parse', 'main'), before);
    assert.ok(!fs.existsSync(path.join(repo, 'p.txt')));
    assert.ok(fs.existsSync(wt));
  });

  test('beads are processed one at a time, oldest first, each checked on top of the one before', async () => {
    const wtA = makeBead('bw-1', 'one.txt');
    const wtB = makeBead('bw-2', 'two.txt');
    const events: string[] = [];
    const inner = memoryBackend([
      bead('bw-1', wtA, { updatedAt: '2026-10-07T10:00:00Z' }),
      bead('bw-2', wtB, { updatedAt: '2026-10-07T09:00:00Z' }),
    ]);
    const backend: QueueBackend = {
      ...inner,
      show: async (id) => {
        events.push(`start ${id}`);
        return inner.show(id);
      },
      close: async (id, r) => {
        events.push(`closed ${id}`);
        return inner.close(id, r);
      },
    };
    // bw-2's check needs one.txt, which only bw-1's squash puts on main: it passes only if bw-1 landed first.
    const q = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: [process.platform === 'win32' ? 'node -e "process.exit(0)"' : 'true'],
    });
    const out = await q.process([...inner.all.values()]);

    assert.deepStrictEqual(events, ['start bw-2', 'closed bw-2', 'start bw-1', 'closed bw-1']); // bw-2 is older although listed second
    assert.deepStrictEqual(out.map((o) => `${o.kind} ${o.id}`), ['merged bw-2', 'merged bw-1']);
    const squash2 = git(repo, 'rev-parse', 'main');
    assert.strictEqual(git(repo, 'rev-parse', `${squash2}^`), (inner.all.get('bw-2') as Issue).metadata?.[META_MERGED_COMMIT], 'bw-1 landed on top of bw-2');
    assert.strictEqual(git(repo, 'rev-list', '--count', 'HEAD'), '3');
  });

  test('a cleanup failure after the merge labels the closed bead cleanup-pending, merged_commit kept', async () => {
    const wt = makeBead('bw-k', 'k.txt');
    const backend = memoryBackend([bead('bw-k', wt)]);
    const real = gitQueueGit(repo);
    const q = new MergeQueue({
      backend,
      git: { ...real, removeBranch: async () => { throw new Error('branch is locked'); } },
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: PASS,
    });
    const out = await q.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'cleanup-pending');
    const b = backend.all.get('bw-k') as Issue;
    assert.strictEqual(b.status, 'closed');
    assert.deepStrictEqual(b.labels, ['dispatch-cleanup-pending']);
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], git(repo, 'rev-parse', 'main'));
  });

  test('a bead whose recorded commit is already on main is closed without a second squash', async () => {
    const wt = makeBead('bw-r', 'r.txt');
    const landed = await gitQueueGit(repo).land('bead/bw-r', 'manual landing');
    assert.ok(landed.ok);
    const before = git(repo, 'rev-parse', 'main');
    const seed = bead('bw-r', wt);
    const backend = memoryBackend([{ ...seed, metadata: { ...seed.metadata, [META_MERGED_COMMIT]: before } }]);
    const out = await queueFor(backend).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual(git(repo, 'rev-parse', 'main'), before);
    assert.strictEqual((backend.all.get('bw-r') as Issue).status, 'closed');
  });

  test('a trailing pass queued with a snapshot read before the first pass finished never re-reports an already-merged bead (bw-hfhc)', async () => {
    const wt = makeBead('bw-a', 'a.txt');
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
    const wt = makeBead('bw-n', 'n.txt');
    const backend = memoryBackend([bead('bw-n', wt, { labels: ['dispatch-needs-merge'] })]);
    const out = await queueFor(backend).process([...backend.all.values()]);
    assert.deepStrictEqual(out, []);
  });

  suite('retryCleanup (bw-rzuv.4)', () => {
    /** A bead merged by the queue whose cleanup failed once: closed, cleanup-pending, merged_commit on main. */
    async function pendingBead(id: string) {
      const wt = makeBead(id, `${id}.txt`);
      const backend = memoryBackend([bead(id, wt)]);
      const real = gitQueueGit(repo);
      let fail = true;
      const q = new MergeQueue({
        backend,
        git: { ...real, removeWorktree: async (d) => (fail ? Promise.reject(new Error('locked')) : real.removeWorktree(d)) },
        workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
        commands: PASS,
      });
      const out = await q.process([...backend.all.values()]);
      assert.strictEqual(out[0].kind, 'cleanup-pending');
      fail = false;
      return { q, backend, wt, id };
    }

    test('removes the worktree and branch through the queue cleanup and drops the label', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-p');
      await q.retryCleanup(id);
      assert.strictEqual(fs.existsSync(wt), false);
      assert.strictEqual(git(repo, 'branch', '--list', `bead/${id}`), '');
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, []);
    });

    test('cleanupFacts: merged and clean, then dirty after an untracked file appears', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-d');
      const issue = backend.all.get(id) as Issue;
      assert.deepStrictEqual(await q.cleanupFacts(issue), { mergedOnMain: true, worktreeDirty: false });
      fs.writeFileSync(path.join(wt, 'scratch.txt'), 'x');
      assert.deepStrictEqual(await q.cleanupFacts(issue), { mergedOnMain: true, worktreeDirty: true });
    });

    test('refuses a dirty worktree and leaves the label', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-e');
      fs.writeFileSync(path.join(wt, 'scratch.txt'), 'x');
      await assert.rejects(q.retryCleanup(id), /uncommitted or untracked/);
      assert.ok(fs.existsSync(wt));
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
      git(repo, 'worktree', 'remove', '--force', wt);
      await q.retryCleanup(id);
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, []);
    });

    test('an orphaned folder (git forgot the worktree, a lock kept the files) reads clean in a dirty main checkout and is removed (bw-ezvg)', async () => {
      const { q, backend, wt, id } = await pendingBead('bw-h');
      // what a locked file leaves behind on Windows: the .git link gone, the worktree pruned, the rest still on disk
      fs.rmSync(path.join(wt, '.git'));
      git(repo, 'worktree', 'prune');
      fs.writeFileSync(path.join(repo, 'stray.txt'), 'untracked in the main checkout');
      assert.ok(fs.existsSync(path.join(wt, `${id}.txt`)));

      assert.deepStrictEqual(await q.cleanupFacts(backend.all.get(id) as Issue), { mergedOnMain: true, worktreeDirty: false });
      await q.retryCleanup(id);
      assert.strictEqual(fs.existsSync(wt), false);
      assert.strictEqual(git(repo, 'branch', '--list', `bead/${id}`), '');
      assert.deepStrictEqual((backend.all.get(id) as Issue).labels, []);
      assert.ok(fs.existsSync(path.join(repo, 'stray.txt')), 'the main checkout is untouched');
    });
  });
});
