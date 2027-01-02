import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { META_MERGED_COMMIT, META_PUSH_PENDING } from '../../../dispatch/conventions';
import { MergeBatch } from '../../../dispatch/mergeBatch';
import { QueueBackend } from '../../../dispatch/mergeQueue';
import { commandLimit, vscodeTestCacheDir } from '../../../dispatch/verifyWorkspace';
import { FakeRepo } from '../../fakes/fakeRepo';
import { memoryBackend, queuedBead as bead } from '../../fakes/memoryBackend';

/**
 * The batch merge queue's logic against an in-memory repository (bw-nnwt). The same behaviours used to run through a
 * scratch git repo, a bare origin and real `node` check commands (46.9 s, bw-qhru.5's baseline); FakeRepo's batch
 * side is held to git by the BatchGit contract (src/test/contracts), and one end-to-end run against real git stays in
 * src/test/integration/mergeBatch.test.ts.
 */
let repo: FakeRepo;

function batchFor(backend: QueueBackend, commands: string[] = []): MergeBatch {
  return new MergeBatch({ backend, git: repo.batchGit, workspaceFor: repo.workspaceFor, commands });
}

/** Counts every check-command run from here on; the commands keep their FakeRepo meaning (pass, absent:<file>). */
function countRuns(): () => number {
  let n = 0;
  const inner = repo.runner;
  repo.runner = (command, files, env) => {
    n += 1;
    return inner(command, files, env);
  };
  return () => n;
}

suite('MergeBatch (in-memory repo, bw-bqxx)', () => {
  setup(() => {
    repo = new FakeRepo();
  });

  test('AC1: several queued beads are checked together — the command runs once, not once per bead, and main advances only on pass', async () => {
    const runs = countRuns();
    const worktrees = new Map(['bw-a', 'bw-b', 'bw-c'].map((id) => [id, repo.makeBead(id, `${id}.txt`).dir]));
    const backend = memoryBackend([...worktrees].map(([id, wt]) => bead(id, wt)));
    const before = repo.mainSha();

    const out = await batchFor(backend, ['pass']).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind).sort(), ['merged', 'merged', 'merged']);
    assert.strictEqual(runs(), 1, 'the build/test command ran once for the whole batch, not once per bead');
    assert.strictEqual(repo.mainCommitCount(), 4, 'root + one squash commit per bead');
    assert.notStrictEqual(repo.mainSha(), before);
    assert.strictEqual(repo.originMainSha(), repo.mainSha(), 'pushed');
    for (const [id, wt] of worktrees) {
      const b = backend.all.get(id) as Issue;
      assert.strictEqual(b.status, 'closed', `${id} closed`);
      assert.deepStrictEqual(b.labels, [], `${id} labels cleared`);
      assert.ok(typeof b.metadata?.[META_MERGED_COMMIT] === 'string' && b.metadata[META_MERGED_COMMIT] !== '', `${id} has a merged_commit`);
      assert.ok(!repo.folderExists(wt), `${id} worktree removed`);
      assert.strictEqual(repo.localBranchExists(`bead/${id}`), false, `${id} branch removed`);
      assert.ok(repo.mainFile(`${id}.txt`) !== undefined, `${id}.txt landed on main`);
    }
  });

  test('bw-nfrt AC3: the batch check gives each command the same limit verify does', async () => {
    const backend = memoryBackend([bead('bw-a', repo.makeBead('bw-a', 'a.txt').dir)]);
    const batch = new MergeBatch({ backend, git: repo.batchGit, workspaceFor: repo.workspaceFor, commands: ['pass', 'npm run test:kit', 'npm run test:integration'], commandTimeouts: { pass: 3, kit: 45 } });

    repo.runner = () => 0;
    await batch.process([...backend.all.values()]);

    assert.deepStrictEqual(repo.batchLimits, {
      pass: commandLimit('pass', { pass: 3 }).ms,
      'npm run test:kit': commandLimit('npm run test:kit', { kit: 45 }).ms,
      'npm run test:integration': commandLimit('npm run test:integration').ms,
    });
  });

  test('bw-rkyk AC3: a bead whose origin branch holds a commit its local branch never had is not batched; the others still land', async () => {
    const a = repo.makeBead('bw-a', 'a.txt');
    const b = repo.makeBead('bw-b', 'b.txt');
    const theirs = repo.pushToOriginBranch(a.branch, 'theirs.txt');
    const backend = memoryBackend([bead('bw-a', a.dir), bead('bw-b', b.dir)]);

    const out = await batchFor(backend, ['pass']).process([...backend.all.values()]);

    assert.deepStrictEqual(Object.fromEntries(out.map((o) => [o.id, o.kind])), { 'bw-a': 'stuck', 'bw-b': 'merged' });
    assert.strictEqual(repo.mainFile('a.txt'), undefined, 'bw-a not merged');
    assert.strictEqual(repo.originBranchTip(a.branch), theirs, 'their commit is still on origin');
  });

  test('bw-sxng: a batch check killed by its time limit blames no bead: it is not bisected, and each bead waits as timed out', async () => {
    const backend = memoryBackend(['bw-a', 'bw-b'].map((id) => bead(id, repo.makeBead(id, `${id}.txt`).dir)));
    let checks = 0;
    const git = {
      ...repo.batchGit,
      stage: async (base: string) => ({
        ...(await repo.batchGit.stage(base)),
        run: async (commands: readonly string[]) => {
          checks += 1;
          return commands.map((command) => ({ command, exitCode: -1, timedOut: true as const }));
        },
      }),
    };

    const out = await new MergeBatch({ backend, git, workspaceFor: repo.workspaceFor, commands: ['pass'] }).process([...backend.all.values()]);

    assert.strictEqual(checks, 1, 'no bisecting');
    assert.deepStrictEqual(out.map((o) => o.kind), ['stuck', 'stuck']);
    for (const b of backend.all.values()) {
      assert.strictEqual(b.metadata?.waiting_reason, 'timed-out');
      assert.match(String(b.metadata?.failure_reason), /timed out/);
    }
  });

  test('bw-ndws: the batch check command runs with BW_VSCODE_TEST_CACHE set to the same persistent cache gitVerifyWorkspace uses', async () => {
    const probe = repo.envProbe('BW_VSCODE_TEST_CACHE');
    const backend = memoryBackend([bead('bw-a', repo.makeBead('bw-a', 'a.txt').dir)]);

    const out = await batchFor(backend, [probe.command]).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged']);
    assert.strictEqual(probe.seen(), process.env.BW_VSCODE_TEST_CACHE ?? vscodeTestCacheDir());
  });

  test('bw-eawb: mergeQueue batch check commands run tagged source "queue" with every bead in the batch', async () => {
    const source = repo.envProbe('BW_RUN_SOURCE');
    const beads = repo.envProbe('BW_RUN_BEADS');
    const backend = memoryBackend([bead('bw-a', repo.makeBead('bw-a', 'a.txt').dir), bead('bw-b', repo.makeBead('bw-b', 'b.txt').dir)]);

    const out = await batchFor(backend, [source.command, beads.command]).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged']);
    assert.strictEqual(`${source.seen()} ${beads.seen()}`, 'queue bw-a,bw-b');
  });

  test('AC2: bisection isolates the one failing bead among several; the rest merge', async () => {
    const runs = countRuns();
    const ids = ['bw-a', 'bw-b', 'bw-c', 'bw-d', 'bw-e', 'bw-f', 'bw-g', 'bw-h']; // 8, so the batching payoff (2*log2(n)+1=7 checks) actually beats one-per-bead (8)
    const worktrees = new Map(ids.map((id) => [id, repo.makeBead(id, id === 'bw-d' ? 'bad.txt' : `${id}.txt`).dir]));
    const backend = memoryBackend(ids.map((id) => bead(id, worktrees.get(id) as string)));

    const out = await batchFor(backend, ['absent:bad.txt']).process([...backend.all.values()]);

    const byId = new Map(out.map((o) => [o.id, o]));
    assert.strictEqual(byId.get('bw-d')?.kind, 'stuck', 'the one bad bead is stuck, not merged');
    for (const id of ids.filter((x) => x !== 'bw-d')) {
      assert.strictEqual(byId.get(id)?.kind, 'merged', `${id} still merges despite bw-d failing`);
      assert.strictEqual((backend.all.get(id) as Issue).status, 'closed');
      assert.ok(repo.mainFile(`${id}.txt`) !== undefined, `${id}.txt landed on main`);
    }
    const bad = backend.all.get('bw-d') as Issue;
    assert.strictEqual(bad.status, 'in_progress', 'the bad bead stays open, not closed');
    assert.deepStrictEqual(bad.labels, ['dispatch-waiting']);
    assert.strictEqual(bad.metadata?.waiting_reason, 'checks-failed');
    assert.match(String(bad.metadata?.failure_reason), /batch check failed/);
    assert.ok(repo.folderExists(worktrees.get('bw-d') as string), 'the bad bead keeps its worktree');
    assert.ok(!repo.folderExists(worktrees.get('bw-a') as string), 'bw-a worktree removed');
    assert.strictEqual(repo.mainFile('bad.txt'), undefined, 'the bad bead did not land');
    assert.ok(runs() > 1 && runs() < ids.length, `bisection ran more than one but fewer than one-per-bead checks (${runs()})`);
  });

  test('a bead that fails its cheap per-bead checks is excluded before the batch runs, without blocking the others', async () => {
    const runs = countRuns();
    const backend = memoryBackend([
      bead('bw-a', repo.makeBead('bw-a', 'a.txt').dir),
      bead('bw-x', repo.makeBead('bw-x', 'x.txt').dir, { metadata: { outcome: 'blocked', summary: 'gave up' } }),
    ]);

    const out = await batchFor(backend, ['pass']).process([...backend.all.values()]);

    const byId = new Map(out.map((o) => [o.id, o]));
    assert.strictEqual(byId.get('bw-x')?.kind, 'stuck');
    assert.strictEqual(byId.get('bw-a')?.kind, 'merged');
    assert.strictEqual(runs(), 1, 'the batch still ran once for the surviving bead');
  });

  test('a bead whose squash conflicts with the rest of the batch is excluded; the non-conflicting beads still land', async () => {
    const backend = memoryBackend([
      bead('bw-a', repo.makeBead('bw-a', 'shared.txt', 'from a').dir),
      bead('bw-b', repo.makeBead('bw-b', 'shared.txt', 'from b').dir), // same file, different content: conflicts with bw-a in the batch
    ]);

    const out = await batchFor(backend, ['pass']).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind).sort(), ['merged', 'stuck']);
    const stuckOne = out.find((o) => o.kind === 'stuck');
    assert.match(String((stuckOne as { reason: string }).reason), /conflict/);
  });

  test('bw-vvke: a path-filtered command runs only when a bead in the batch touches its paths', async () => {
    const worktrees = [repo.makeBead('bw-a', 'docs/a.md').dir, repo.makeBead('bw-b', 'docs/b.md').dir];
    const backend = memoryBackend([bead('bw-a', worktrees[0]), bead('bw-b', worktrees[1])]);
    const runs = countRuns();
    const heavy = 'absent:docs/a.md'; // would fail on this batch if it ran
    const batch = new MergeBatch({ backend, git: repo.batchGit, workspaceFor: repo.workspaceFor, commands: ['pass', heavy], commandPaths: { [heavy]: ['kit/'] } });

    const out = await batch.process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged'], 'the kit-only command was skipped');
    assert.strictEqual(runs(), 1, 'only the unfiltered command ran');
  });

  test('bw-vvke: a path-filtered command does run when one bead in the batch touches its paths, and a failure bisects to it', async () => {
    const backend = memoryBackend([bead('bw-a', repo.makeBead('bw-a', 'a.txt').dir), bead('bw-k', repo.makeBead('bw-k', 'kit/bad.txt').dir)]);
    const gated = 'absent:kit/bad.txt';
    const batch = new MergeBatch({ backend, git: repo.batchGit, workspaceFor: repo.workspaceFor, commands: [gated], commandPaths: { [gated]: ['kit/'] } });

    const out = await batch.process([...backend.all.values()]);

    assert.deepStrictEqual(Object.fromEntries(out.map((o) => [o.id, o.kind])), { 'bw-a': 'merged', 'bw-k': 'stuck' });
  });

  test('beads without dispatch-merging are left alone', async () => {
    const backend = memoryBackend([bead('bw-n', repo.makeBead('bw-n', 'n.txt').dir, { labels: ['dispatch-needs-merge'] })]);
    const out = await batchFor(backend).process([...backend.all.values()]);
    assert.deepStrictEqual(out, []);
  });

  test('bw-dath AC1 (batch path): local main behind origin still lands, squashed onto origin\'s tip', async () => {
    const backend = memoryBackend([bead('bw-a', repo.makeBead('bw-a', 'a.txt').dir)]);
    const before = repo.mainSha();
    const ahead = repo.advanceOrigin('ahead.txt', 'ahead'); // origin moves on without local main

    const out = await batchFor(backend, ['pass']).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged']);
    assert.strictEqual(repo.parentOf(repo.mainSha()), ahead, 'squashed onto origin\'s tip, not the stale local main');
    assert.strictEqual(repo.originMainSha(), repo.mainSha(), 'pushed');
    assert.notStrictEqual(repo.mainSha(), before);
    assert.strictEqual(repo.mainFile('ahead.txt'), 'ahead', 'origin\'s own commit landed too');
    assert.ok(repo.mainFile('a.txt') !== undefined);
  });

  test('bw-mjzh.2: origin unreachable lands the batch on the ref with push_pending on every bead, worktrees kept, origin untouched', async () => {
    const wtA = repo.makeBead('bw-a', 'a.txt').dir;
    const wtB = repo.makeBead('bw-b', 'b.txt').dir;
    const originBefore = repo.originMainSha();
    repo.breakOrigin();
    const backend = memoryBackend([bead('bw-a', wtA), bead('bw-b', wtB)]);

    const out = await batchFor(backend, ['pass']).process([...backend.all.values()]);

    assert.deepStrictEqual(out.map((o) => o.kind), ['merged', 'merged']);
    for (const [id, wt] of [['bw-a', wtA], ['bw-b', wtB]]) {
      const b = backend.all.get(id) as Issue;
      assert.strictEqual(b.status, 'closed');
      assert.strictEqual(b.metadata?.[META_PUSH_PENDING], b.metadata?.[META_MERGED_COMMIT], `${id} is push_pending`);
      assert.ok(repo.folderExists(wt), `${id} worktree waits for the push`);
    }
    assert.notStrictEqual(repo.mainSha(), originBefore, 'the ref moved');
    assert.strictEqual(repo.originMainSha(), originBefore, 'origin untouched');
  });

  test('bw-mjzh.2: a dirty file in the main checkout that the squash touches is no obstacle and no warning: a land never touches that checkout', async () => {
    const backend = memoryBackend([bead('bw-a', repo.makeBead('bw-a', 'root', 'from bead').dir)]);
    repo.dirtyMainCheckout('root', 'local edit');

    const out = await batchFor(backend, ['pass']).process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    assert.strictEqual((out[0] as { warning?: string }).warning, undefined);
    const pushed = repo.originMainSha();
    assert.strictEqual(pushed, repo.mainSha(), 'the ref and origin agree');
    const b = backend.all.get('bw-a') as Issue;
    assert.strictEqual(b.status, 'closed');
    assert.strictEqual(b.metadata?.[META_MERGED_COMMIT], pushed);
    assert.strictEqual(repo.checkoutFile('root'), 'local edit', 'the uncommitted edit was not clobbered');
  });
});
