import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { CleanupTerminalError } from '../../../dispatch/conventions';
import { deriveDispatch, DispatchPrefs } from '../../../dispatch/model/dispatch';
import { MergeQueue, MergeQueueDeps } from '../../../dispatch/mergeQueue';
import { Reconciler, ReconcilerPorts, ReconcilerTimers, ReconcileQueue } from '../../../dispatch/reconciler';
import { activeBeadsNeedsYouRows } from '../../../views/needsYouModel';
import { bead, NOW } from './model/fixture';

// bw-mjzh.5 (docs/design/main-authority.md 4.7): a store change schedules the next poll instead of running a pass;
// the origin-tip read (ls-remote) lives in the cleanup job, run when its backoff is due; a cleanup nothing can finish
// ends terminal and is handed to the human.

const MIN = 60_000;
const ROOT = path.join(__dirname, '..', '..', '..', '..');
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 9, gateLabels: [], staleAfterDays: 5 };

const pending = (over: Partial<Issue> = {}): Issue =>
  bead('bw-c', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { merged_commit: 'abc', git_worktree_path: 'C:/wt/bw-c' }, ...over });

/** A fake poll timer: the interval's callback is fired by the test, once per simulated poll. */
function fakeTimers() {
  let tick: (() => void) | undefined;
  const timers: ReconcilerTimers = {
    setInterval: (fn) => {
      tick = fn;
      return 1;
    },
    clearInterval: () => {
      tick = undefined;
    },
  };
  return { timers, fire: () => tick?.() };
}

function rig(beads: Issue[], queue: ReconcileQueue, timers?: ReconcilerTimers) {
  const t = { now: 1_000_000_000 };
  const logs: string[] = [];
  const lists = { n: 0 };
  const ports: ReconcilerPorts = {
    queue,
    list: async () => {
      lists.n++;
      return beads.map((b) => ({ ...b }));
    },
    show: async (id) => ({ ...(beads.find((b) => b.id === id) as Issue) }),
    live: (issues) => new Set(issues.filter((i) => (i.labels ?? []).includes('dispatch-running')).map((i) => i.id)),
    isInFlight: () => false,
    endSession: async () => undefined,
    setStatus: async () => undefined,
    appendNotes: async () => undefined,
    log: (l) => logs.push(l),
    now: () => t.now,
    graceMs: () => 120_000,
  };
  return { rec: new Reconciler(ports, timers), t, logs, lists };
}

const settle = async (rec: Reconciler): Promise<void> => {
  await (rec as unknown as { running?: Promise<void> }).running;
};

function stubQueue(over: Partial<ReconcileQueue> = {}): ReconcileQueue {
  return {
    busy: () => false,
    process: async () => [],
    cleanupFacts: async () => ({ mergedOnMain: true, worktreeDirty: false }),
    retryCleanup: async () => undefined,
    unlabeledCleanupFacts: async () => ({ hasLeftover: false, worktreeDirty: false }),
    markUnlabeledCleanupPending: async () => undefined,
    ...over,
  };
}

suite('reconciler: no network on change', () => {
  test('60 s of store changes every 5 s with live sessions spawn no fetch or ls-remote and run one pass per poll interval', async () => {
    const net: string[] = [];
    // Its worktree is dirty, so R3 only offers: nothing retries, and the facts it reads are local.
    const queue = stubQueue({
      cleanupFacts: async () => ({ mergedOnMain: true, worktreeDirty: true }),
      retryCleanup: async () => {
        net.push('ls-remote');
      },
    });
    const live = bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'], metadata: { git_worktree_path: 'C:/wt/bw-a' } });
    const { timers, fire } = fakeTimers();
    const { rec, lists } = rig([live, pending()], queue, timers);
    rec.start(MIN);

    for (let second = 0; second < 60; second += 5) {
      rec.schedule(); // what the store's change event does
    }
    assert.strictEqual(lists.n, 0, 'twelve changes in a minute ran no pass');
    assert.strictEqual(rec.isScheduled(), true);

    fire(); // the 60 s poll
    await settle(rec);
    assert.strictEqual(lists.n, 1, 'the poll ran exactly one pass');
    assert.strictEqual(rec.isScheduled(), false);

    for (let second = 0; second < 60; second += 5) {
      rec.schedule();
    }
    fire();
    await settle(rec);
    assert.strictEqual(lists.n, 2, 'one pass per poll interval');
    assert.deepStrictEqual(net, [], 'no fetch or ls-remote in either pass');
    rec.stop();
  });

  test('schedule() reports whether a pass was already scheduled, and never starts one', () => {
    const { rec, lists } = rig([], stubQueue());
    assert.strictEqual(rec.schedule(), false);
    assert.strictEqual(rec.schedule(), true);
    assert.strictEqual(lists.n, 0);
  });
});

suite('cleanup: terminal', () => {
  const REASON = "origin's bead/bw-c is at abc123abc123, and no local branch is left to compare it with, and it is not on main; neither copy was deleted";

  function terminalRig() {
    const beads = [pending()];
    const calls = { retry: 0 };
    const queue = stubQueue({
      retryCleanup: async () => {
        calls.retry++;
        throw new CleanupTerminalError(REASON);
      },
      markCleanupTerminal: async (id, reason) => {
        const b = beads.find((x) => x.id === id) as Issue;
        b.metadata = { ...b.metadata, cleanup_terminal: reason };
      },
    });
    return { beads, calls, ...rig(beads, queue) };
  }

  test('a closed cleanup-pending bead with no local branch and an uncontained origin tip gets cleanup_terminal on the first pass and is never retried', async () => {
    const { rec, t, beads, calls } = terminalRig();
    await rec.check();
    assert.strictEqual(calls.retry, 1);
    assert.strictEqual(beads[0].metadata?.cleanup_terminal, REASON);
    assert.ok((beads[0].labels ?? []).includes('dispatch-cleanup-pending'), 'the label stays');
    for (let i = 0; i < 4; i++) {
      t.now += 31 * MIN; // past any backoff
      await rec.check();
    }
    assert.strictEqual(calls.retry, 1, 'never retried');
    assert.ok(rec.offers().has('bw-c'), 'offered to the human, not applied');
  });

  test('Needs You lists it with Delete origin branch anyway and Forget it', async () => {
    const { rec, beads } = terminalRig();
    await rec.check();
    // no reconcileOffers: the recorded reason alone puts it under Needs You, before the next pass offers it
    const model = deriveDispatch({ issues: beads, liveSessions: new Set(), now: NOW }, PREFS);
    const row = activeBeadsNeedsYouRows(model).find((r) => r.id === 'bw-c');
    assert.ok(row, 'a Needs You row');
    assert.ok((row as { contextValue: string }).contextValue.startsWith('needsyou.cleanup-pending'));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const verbs = (manifest.contributes.menus['view/item/context'] as { command: string; when: string }[])
      .filter((m) => /needsyou\\\.cleanup-pending/.test(m.when))
      .map((m) => manifest.contributes.commands.find((c: { command: string }) => c.command === m.command).title);
    assert.deepStrictEqual(verbs.sort(), ['Beadweaver: Delete origin branch anyway', 'Beadweaver: Forget it']);
  });

  test('a failure that is not terminal still backs off and is retried', async () => {
    const beads = [pending()];
    let tries = 0;
    const { rec, t } = rig(
      beads,
      stubQueue({
        retryCleanup: async () => {
          tries++;
          throw new Error('locked file');
        },
      }),
    );
    await rec.check();
    await rec.check();
    assert.strictEqual(tries, 1, 'inside the backoff');
    t.now += MIN;
    await rec.check();
    assert.strictEqual(tries, 2);
    assert.strictEqual(beads[0].metadata?.cleanup_terminal, undefined);
  });
});

suite('cleanup: branch-existence pre-filter is O(1) git spawns per pass (bw-zfmf)', () => {
  const N = 40;
  /** N long-closed beads (workspace recorded, no label); `kept` of them still have their branch. */
  const closedBeads = (): Issue[] =>
    Array.from({ length: N }, (_, k) => bead(`bw-z${k}`, { status: 'closed', labels: [], metadata: { git_branch: `bead/bw-z${k}` } }));

  function stubbed(kept: Set<string>, withSnapshot: boolean) {
    const spawns = { branchExists: 0, listings: 0 };
    const git = {
      worktreeExists: async () => false,
      branchExists: async (b: string) => {
        spawns.branchExists++;
        return kept.has(b);
      },
      ...(withSnapshot
        ? {
            localBeadBranches: async () => {
              spawns.listings++;
              return new Set(kept);
            },
          }
        : {}),
      isOnMain: async () => false,
      branchMergedTip: async () => 'tip',
      worktreeDirty: async () => false,
    };
    const queue = new MergeQueue({ backend: {}, git } as unknown as MergeQueueDeps);
    return { spawns, queue };
  }

  async function factsOf(queue: MergeQueue, beads: Issue[]) {
    const seen = new Map<string, boolean>();
    const wrapped = stubQueue({
      unlabeledCleanupFacts: async (i, branches) => {
        const f = await queue.unlabeledCleanupFacts(i, branches);
        seen.set(i.id, f.hasLeftover);
        return f;
      },
      localBeadBranches: () => queue.localBeadBranches(),
    });
    const { rec } = rig(beads, wrapped);
    await rec.check();
    return seen;
  }

  test('one pass over N closed beads lists the branches once and runs no per-bead branchExists', async () => {
    const kept = new Set(['bead/bw-z3', 'bead/bw-z17']);
    const { spawns, queue } = stubbed(kept, true);
    const seen = await factsOf(queue, closedBeads());
    assert.strictEqual(seen.size, N);
    // One listing for the pass; the only per-bead calls are the act-time freshness re-checks of the beads that really
    // have a leftover (2 here), so the count tracks leftovers, never the N closed beads.
    assert.deepStrictEqual(spawns, { branchExists: kept.size, listings: 1 });
    assert.deepStrictEqual([...seen].filter(([, v]) => v).map(([id]) => id).sort(), ['bw-z17', 'bw-z3']);
  });

  test('the per-bead answers match the old one-branchExists-per-bead path', async () => {
    const kept = new Set(['bead/bw-z3', 'bead/bw-z17']);
    const snap = await factsOf(stubbed(kept, true).queue, closedBeads());
    const old = stubbed(kept, false);
    const legacy = await factsOf(old.queue, closedBeads());
    assert.deepStrictEqual([...snap], [...legacy]);
    assert.strictEqual(old.spawns.branchExists, N + kept.size, 'without a snapshot it asks per bead (the pass, then each actionable bead\'s freshness re-check)');
  });
});

suite('cleanup: ls-remote when due', () => {
  /** A real MergeQueue over a git stub that counts the origin reads (`originBranch` is the ls-remote). */
  function queueOverStub(beads: Issue[]) {
    const reads: string[] = [];
    const git = {
      isOnMain: async () => true,
      worktreeDirty: async () => false,
      worktreeExists: async () => true,
      branchExists: async () => true,
      branchMergedTip: async () => 'abc',
      removeWorktree: async () => undefined,
      removeVerifyLogs: async () => undefined,
      removeBranch: async () => {
        reads.push('ls-remote'); // removeBranch is what reads origin's tip
        throw new Error('index.lock');
      },
      originBranch: async () => {
        reads.push('ls-remote');
        return { kind: 'absent' as const };
      },
    };
    const backend = {
      show: async (id: string) => ({ ...(beads.find((b) => b.id === id) as Issue) }),
      removeLabel: async () => undefined,
      addLabel: async () => undefined,
      relabel: async () => undefined,
      setMetadata: async () => undefined,
      close: async () => undefined,
    };
    return { reads, queue: new MergeQueue({ backend, git } as unknown as MergeQueueDeps) };
  }

  test('cleanupFacts never reads the origin tip', async () => {
    const beads = [pending()];
    const { reads, queue } = queueOverStub(beads);
    await queue.cleanupFacts(beads[0]);
    await queue.unlabeledCleanupFacts({ ...beads[0], labels: [] });
    assert.deepStrictEqual(reads, []);
  });

  test('the origin tip is read only inside a cleanup job the backoff says is due', async () => {
    const beads = [pending()];
    const { reads, queue } = queueOverStub(beads);
    const { rec, t } = rig(beads, queue);
    await rec.check();
    assert.strictEqual(reads.length, 1, 'the first job reads it once');
    for (let s = 0; s < 5; s++) {
      t.now += 10_000; // store changes and passes inside the 60 s backoff
      await rec.check();
    }
    assert.strictEqual(reads.length, 1, 'passes with the backoff not due read no origin tip');
    t.now += MIN;
    await rec.check();
    assert.strictEqual(reads.length, 2, 'due: the job runs and reads it again');
  });
});
