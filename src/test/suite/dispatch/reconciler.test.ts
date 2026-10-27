import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SnapshotFileReader } from '../../../backend/snapshotFile';
import { Issue } from '../../../backend/types';
import { QueueOutcome } from '../../../dispatch/mergeQueue';
import { InFlightGuard, Reconciler, ReconcilerPorts, ReconcileQueue } from '../../../dispatch/reconciler';
import { SnapshotSource } from '../../../dispatch/snapshot';

const GRACE = 120_000;
const MIN = 60_000;

function running(over: Partial<Issue> = {}): Issue {
  return {
    id: 'bw-a',
    title: 'a',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    labels: ['dispatch-running'],
    dependencies: [],
    metadata: { outcome: 'done', git_worktree_path: 'C:/wt/bw-a' },
    ...over,
  };
}

/** bw-eptd.6: a bead whose handoff is newer than any verify record (it has none), so R1 owes it a verify. */
const HANDOFF_AT = '2026-10-01T00:00:00.000Z';
function handedOff(over: Partial<Issue> = {}): Issue {
  return running({ metadata: { outcome: 'done', git_worktree_path: 'C:/wt/bw-a', handoff_at: HANDOFF_AT }, ...over });
}

/** What a verify that passes leaves on the store: its result label and a verify record newer than the handoff. */
function verifiedOnEnd(_id: string, beads: Issue[]): void {
  beads[0].labels = ['dispatch-needs-merge'];
  beads[0].metadata = { ...beads[0].metadata, verify: JSON.stringify({ passed: true, at: '2026-10-02T00:00:00.000Z' }) };
}

/** A Reconciler over fakes. `beads` is the store: tests mutate it, `show` and `list` read it. */
function rig(beads: Issue[], opts: { live?: string[]; onEnd?: (id: string, beads: Issue[]) => void | Promise<void> } = {}) {
  const t = { now: 1_000_000_000 };
  const calls: string[] = [];
  const logs: string[] = [];
  const guard = new InFlightGuard((line) => logs.push(line));
  const ports: ReconcilerPorts = {
    list: async () => beads.map((b) => ({ ...b })),
    show: async (id) => {
      const b = beads.find((x) => x.id === id);
      if (!b) {
        throw new Error('no such bead');
      }
      return { ...b };
    },
    live: () => new Set(opts.live ?? []),
    isInFlight: (id) => guard.has(id),
    endSession: async (id) => {
      calls.push(`end ${id}`);
      await opts.onEnd?.(id, beads);
    },
    setStatus: async (id, status) => {
      calls.push(`status ${id} ${status}`);
      const b = beads.find((x) => x.id === id);
      if (b) {
        b.status = status;
      }
    },
    appendNotes: async (id, text) => {
      calls.push(`note ${id} ${text}`);
    },
    log: (line) => logs.push(line),
    now: () => t.now,
    graceMs: () => GRACE,
  };
  return { rec: new Reconciler(ports), t, calls, logs, guard, beads };
}

suite('InFlightGuard', () => {
  test('a second run for an id already in flight is dropped and logged; the first runs once', async () => {
    const logs: string[] = [];
    const g = new InFlightGuard((l) => logs.push(l));
    let release!: () => void;
    let runs = 0;
    const first = g.run('bw-a', () => {
      runs++;
      return new Promise<void>((r) => (release = r));
    });
    assert.strictEqual(g.has('bw-a'), true);
    const second = await g.run('bw-a', async () => {
      runs++;
    });
    assert.strictEqual(second, false);
    assert.strictEqual(runs, 1);
    assert.match(logs.join('\n'), /bw-a.*already in flight.*dropped/i);
    release();
    assert.strictEqual(await first, true);
    assert.strictEqual(g.has('bw-a'), false);
    assert.strictEqual(await g.run('bw-a', async () => {}), true);
  });

  test('different ids run side by side; a throwing run clears the id', async () => {
    const g = new InFlightGuard(() => {});
    let release!: () => void;
    const a = g.run('bw-a', () => new Promise<void>((r) => (release = r)));
    assert.strictEqual(await g.run('bw-b', async () => {}), true);
    release();
    await a;
    await assert.rejects(g.run('bw-c', async () => { throw new Error('boom'); }), /boom/);
    assert.strictEqual(g.has('bw-c'), false);
  });
});

suite('Reconciler', () => {
  test('R1 waits out the grace from the first sighting (activation counts), then ends the session once and notes it', async () => {
    const { rec, t, calls } = rig([handedOff()], { onEnd: verifiedOnEnd });
    await rec.check();
    t.now += GRACE - 1;
    await rec.check();
    assert.deepStrictEqual(calls, [], 'nothing within grace of the first sighting');
    t.now += 1;
    await rec.check();
    assert.strictEqual(calls[0], 'end bw-a');
    assert.match(calls[1], /^note bw-a Reconciler \d{4}-\d\d-\d\dT[\d:.]+Z: verify-handoff - /);
  });

  test('a live session is never touched, and going live resets the clock', async () => {
    const live = new Set<string>();
    const { rec, t, calls } = rig([running()]);
    // liveness comes from the port: swap it for a mutable set
    (rec as unknown as { ports: ReconcilerPorts }).ports.live = () => live;
    await rec.check();
    t.now += 10 * MIN;
    live.add('bw-a');
    await rec.check();
    live.delete('bw-a');
    await rec.check(); // not live again: clock restarts here
    t.now += GRACE - 1;
    await rec.check();
    assert.deepStrictEqual(calls, []);
  });

  test('re-reads the bead before applying: one that was verified meanwhile is left alone', async () => {
    const beads = [running()];
    const { rec, t, calls } = rig(beads);
    await rec.check();
    t.now += GRACE;
    // the list the pass sees is stale: by the time it applies, show() says the bead moved on
    const ports = (rec as unknown as { ports: ReconcilerPorts }).ports;
    const stale = await ports.list();
    ports.list = async () => stale;
    beads[0].labels = ['dispatch-needs-merge'];
    await rec.check();
    assert.deepStrictEqual(calls, []);
  });

  test('a verify already in flight is not started again', async () => {
    const { rec, t, calls, guard } = rig([running()]);
    await rec.check();
    t.now += GRACE;
    let release!: () => void;
    const held = guard.run('bw-a', () => new Promise<void>((r) => (release = r)));
    await rec.check();
    assert.deepStrictEqual(calls, []);
    release();
    await held;
  });

  test('a failed apply backs off 1 min, doubling; a change to the bead resets it', async () => {
    const { rec, t, calls, beads } = rig([handedOff()]); // endSession leaves the bead still owed a verify: a failed apply
    await rec.check();
    t.now += GRACE;
    await rec.check(); // attempt 1
    assert.strictEqual(calls.filter((c) => c === 'end bw-a').length, 1);
    t.now += MIN - 1;
    await rec.check();
    assert.strictEqual(calls.filter((c) => c === 'end bw-a').length, 1, 'inside the 1 min backoff');
    t.now += 1;
    await rec.check(); // attempt 2
    assert.strictEqual(calls.filter((c) => c === 'end bw-a').length, 2);
    t.now += 2 * MIN - 1;
    await rec.check();
    assert.strictEqual(calls.filter((c) => c === 'end bw-a').length, 2, 'inside the doubled 2 min backoff');
    beads[0].metadata = { ...beads[0].metadata, summary: 'changed' }; // metadata change resets
    await rec.check(); // attempt 3, immediately
    assert.strictEqual(calls.filter((c) => c === 'end bw-a').length, 3);
  });

  test('backoff caps at 30 minutes', async () => {
    const { rec, t, calls } = rig([handedOff()]);
    await rec.check();
    t.now += GRACE;
    for (let i = 0; i < 12; i++) {
      await rec.check();
      t.now += 30 * MIN;
    }
    // 12 failures at 30 min spacing: capped delays mean it still tries each time after the 6th
    const n = calls.filter((c) => c === 'end bw-a').length;
    assert.ok(n >= 7, `expected the cap to let attempts through, got ${n}`);
  });

  test('a successful R1 records a verify newer than the handoff, so nothing repeats', async () => {
    const { rec, t, calls } = rig([handedOff()], { onEnd: verifiedOnEnd });
    await rec.check();
    t.now += GRACE;
    await rec.check();
    t.now += 10 * MIN;
    await rec.check();
    assert.strictEqual(calls.filter((c) => c === 'end bw-a').length, 1);
  });

  test('R2: an open bead carrying a held label is set in_progress at once (no grace) and noted', async () => {
    const { rec, calls } = rig([running({ status: 'open', labels: ['dispatch-needs-merge'] })]);
    await rec.check();
    assert.strictEqual(calls[0], 'status bw-a in_progress');
    assert.match(calls[1], /^note bw-a Reconciler .*status-matches-label/);
  });

  test('logs a bead\'s proposal only when (kind, mode, reason) changes, and every apply with its result', async () => {
    const { rec, t, logs } = rig([handedOff()]);
    await rec.check();
    await rec.check();
    const within = logs.filter((l) => /bw-a/.test(l) && /within grace/.test(l));
    assert.strictEqual(within.length, 1, logs.join('\n'));
    t.now += GRACE;
    await rec.check();
    assert.ok(logs.some((l) => /bw-a/.test(l) && /verify-handoff/.test(l) && /auto/.test(l)), logs.join('\n'));
    assert.ok(logs.some((l) => /apply/i.test(l) && /bw-a/.test(l)), 'the attempt is logged');
    assert.ok(logs.some((l) => /bw-a/.test(l) && /(not applied|still owed|failed)/i.test(l)), 'its result is logged');
  });

  test('one pass at a time with one trailing pass', async () => {
    const beads = [running()];
    const { rec } = rig(beads);
    let active = 0;
    let maxActive = 0;
    let lists = 0;
    const ports = (rec as unknown as { ports: ReconcilerPorts }).ports;
    const list = ports.list;
    ports.list = async () => {
      lists++;
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return list();
    };
    await Promise.all([rec.check(), rec.check(), rec.check(), rec.check()]);
    assert.strictEqual(maxActive, 1);
    assert.strictEqual(lists, 2, 'the running pass plus exactly one trailing pass');
  });

  test('a pass that throws is logged and the next pass still runs (nothing escapes unlogged)', async () => {
    const { rec, logs } = rig([running()]);
    const ports = (rec as unknown as { ports: ReconcilerPorts }).ports;
    let boom = true;
    const live = ports.live;
    ports.live = (issues) => {
      if (boom) {
        throw new Error('live blew up');
      }
      return live(issues);
    };
    await rec.check(); // must not reject
    assert.ok(logs.some((l) => /pass failed/i.test(l) && /live blew up/.test(l)), logs.join(String.fromCharCode(10)));
    boom = false;
    await rec.check();
    assert.ok(logs.some((l) => /bw-a/.test(l) && /within grace/.test(l)), 'a later pass still reports');
  });

  test('the first pass says how many beads it read, once', async () => {
    const { rec, logs } = rig([running(), running({ id: 'bw-b' })]);
    await rec.check();
    await rec.check();
    const first = logs.filter((l) => /first pass/i.test(l));
    assert.strictEqual(first.length, 1, logs.join(String.fromCharCode(10)));
    assert.match(first[0], /2 beads/);
  });

  suite('offers (bw-rzuv.3)', () => {
    const noHandoff = (over: Partial<Issue> = {}) => running({ metadata: { git_worktree_path: 'C:/wt/bw-a' }, ...over });

    test('a running bead with no fresh handoff is offered once past grace, not applied, and not before', async () => {
      const { rec, t, calls } = rig([noHandoff()]);
      await rec.check();
      assert.deepStrictEqual([...rec.offers()], [], 'within grace of the first sighting');
      t.now += GRACE;
      await rec.check();
      assert.deepStrictEqual([...rec.offers().keys()], ['bw-a']);
      assert.deepStrictEqual(calls, [], 'an offer is never applied');
    });

    test('a dead bead still on dispatch-retrying is migrated to dispatch-running, then offered past grace the same way (bw-eptd.4)', async () => {
      const { rec, t, beads } = withRelabel([noHandoff({ labels: ['dispatch-retrying'] })]);
      await rec.check();
      assert.deepStrictEqual(beads[0].labels, ['dispatch-running']);
      t.now += GRACE;
      await rec.check();
      assert.deepStrictEqual([...rec.offers().keys()], ['bw-a']);
    });

    test('a live bead is not offered, and an offer goes away when the bead goes live or is verified', async () => {
      const live = new Set<string>();
      const { rec, t, beads } = rig([noHandoff()]);
      (rec as unknown as { ports: ReconcilerPorts }).ports.live = () => live;
      await rec.check();
      t.now += GRACE;
      await rec.check();
      assert.strictEqual(rec.offers().size, 1);
      live.add('bw-a');
      await rec.check();
      assert.strictEqual(rec.offers().size, 0, 'live');
      live.delete('bw-a');
      await rec.check();
      t.now += GRACE;
      await rec.check();
      assert.strictEqual(rec.offers().size, 1);
      beads[0].labels = ['dispatch-failed'];
      await rec.check();
      assert.strictEqual(rec.offers().size, 0, 'no longer running');
    });

    test('onOffersChanged fires when the set changes, and only then', async () => {
      const changes: string[][] = [];
      const { rec, t } = rig([noHandoff()]);
      (rec as unknown as { ports: ReconcilerPorts }).ports.onOffersChanged = () => changes.push([...rec.offers().keys()]);
      await rec.check();
      t.now += GRACE;
      await rec.check();
      await rec.check();
      assert.deepStrictEqual(changes, [['bw-a']]);
    });
  });

  suite('system-owned dead ends (bw-rzuv.4)', () => {
    const pending = (over: Partial<Issue> = {}): Issue =>
      running({ id: 'bw-c', status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { merged_commit: 'abc', git_worktree_path: 'C:/wt/bw-c' }, ...over });
    const merging = (): Issue => running({ id: 'bw-m', labels: ['dispatch-merging'] });

    function withQueue(beads: Issue[], q: Partial<ReconcileQueue> = {}) {
      const r = rig(beads);
      const qcalls: string[] = [];
      const queue: ReconcileQueue = {
        busy: () => false,
        process: async (issues) => {
          qcalls.push(`process ${issues.map((i) => i.id).join(',')}`);
          return [];
        },
        cleanupFacts: async () => ({ mergedOnMain: true, worktreeDirty: false }),
        retryCleanup: async (id) => {
          qcalls.push(`cleanup ${id}`);
          const b = beads.find((x) => x.id === id) as Issue;
          b.labels = (b.labels ?? []).filter((l) => l !== 'dispatch-cleanup-pending');
        },
        unlabeledCleanupFacts: async () => ({ hasLeftover: false, worktreeDirty: false }),
        markUnlabeledCleanupPending: async (id) => {
          qcalls.push(`mark-cleanup-pending ${id}`);
          const b = beads.find((x) => x.id === id) as Issue;
          // Mirrors MergeQueue.markUnlabeledCleanupPending (bw-ftbk): stamps merged_commit too, since
          // retryCleanup (R3) on the very next pass requires it, same as a cleanup-pending bead the
          // queue's own finish() labelled.
          b.metadata = { ...b.metadata, merged_commit: 'sq2' };
          b.labels = [...(b.labels ?? []), 'dispatch-cleanup-pending'];
        },
        ...q,
      };
      (r.rec as unknown as { ports: ReconcilerPorts }).ports.queue = queue;
      return { ...r, qcalls };
    }

    test('a cleanup-pending bead merged on main has its cleanup retried and the label dropped', async () => {
      const { rec, beads, qcalls, calls } = withQueue([pending()]);
      await rec.check();
      assert.deepStrictEqual(qcalls, ['cleanup bw-c']);
      assert.deepStrictEqual(beads[0].labels, []);
      assert.ok(calls.some((c) => c.startsWith('note bw-c') && c.includes('retry-cleanup')));
      await rec.check();
      assert.deepStrictEqual(qcalls, ['cleanup bw-c'], 'idempotent: nothing more once the label is gone');
    });

    test('a dirty worktree is skipped and the reason logged once', async () => {
      const { rec, qcalls, logs } = withQueue([pending()], { cleanupFacts: async () => ({ mergedOnMain: true, worktreeDirty: true }) });
      await rec.check();
      await rec.check();
      assert.deepStrictEqual(qcalls, []);
      assert.strictEqual(logs.filter((l) => /bw-c.*retry-cleanup.*skip.*uncommitted or untracked/.test(l)).length, 1);
    });

    test('nothing runs while a merge-queue pass is running', async () => {
      const { rec, qcalls } = withQueue([pending(), merging()], { busy: () => true });
      await rec.check();
      assert.deepStrictEqual(qcalls.filter((c) => c.startsWith('cleanup')), []);
    });

    test('a failed cleanup retry backs off and the label stays', async () => {
      const { rec, beads, logs } = withQueue([pending()], {
        retryCleanup: async () => {
          throw new Error('branch is locked');
        },
      });
      await rec.check();
      assert.deepStrictEqual(beads[0].labels, ['dispatch-cleanup-pending']);
      assert.match(logs.join('\n'), /bw-c: apply failed.*branch is locked/);
    });

    test('a retry-cleanup that never settles is timed out into backoff, and a later bead in the same pass is still reconciled (bw-ajmk)', async () => {
      const second = pending({ id: 'bw-d', metadata: { merged_commit: 'abc', git_worktree_path: 'C:/wt/bw-d' } });
      const { rec, beads, logs } = withQueue([pending(), second], {
        retryCleanup: async (id) => {
          if (id === 'bw-c') {
            return new Promise<void>(() => undefined); // a removal stuck on a locked file, never settles
          }
          const b = beads.find((x) => x.id === id) as Issue;
          b.labels = (b.labels ?? []).filter((l) => l !== 'dispatch-cleanup-pending');
        },
      });
      (rec as unknown as { ports: ReconcilerPorts }).ports.retryCleanupTimeoutMs = () => 10;

      await rec.check();

      assert.deepStrictEqual(beads.find((b) => b.id === 'bw-d')?.labels, [], 'bw-d, later in the pass, was still reconciled');
      assert.deepStrictEqual(beads.find((b) => b.id === 'bw-c')?.labels, ['dispatch-cleanup-pending'], 'bw-c is left for backoff, not stuck mid-apply');
      assert.match(logs.join('\n'), /bw-c: apply failed.*retry-cleanup did not finish/);
    });

    test('a dispatch-merging bead is handed to the queue on every check, with no snapshot change', async () => {
      const { rec, qcalls } = withQueue([merging()]);
      await rec.check();
      await rec.check();
      assert.deepStrictEqual(qcalls, ['process bw-m', 'process bw-m']);
    });

    test('the queue is not called when no bead is dispatch-merging', async () => {
      const { rec, qcalls } = withQueue([running()]);
      await rec.check();
      assert.deepStrictEqual(qcalls, []);
    });

    test('each queue outcome is logged once per change', async () => {
      const out: QueueOutcome[] = [{ kind: 'error', id: 'bw-m', message: 'bd exploded' }];
      const { rec, logs } = withQueue([merging()], { process: async () => out });
      await rec.check();
      await rec.check();
      assert.strictEqual(logs.filter((l) => l.includes('bw-m') && l.includes('bd exploded')).length, 1);
      out[0] = { kind: 'error', id: 'bw-m', message: 'something else' };
      await rec.check();
      assert.strictEqual(logs.filter((l) => l.includes('something else')).length, 1);
    });

    test('a throwing queue pass is logged and does not stop the reconcile pass', async () => {
      const { rec, logs, qcalls } = withQueue([merging(), pending()], {
        process: async () => {
          throw new Error('queue broke');
        },
      });
      await rec.check();
      assert.match(logs.join('\n'), /queue broke/);
      assert.deepStrictEqual(qcalls, ['cleanup bw-c']);
    });

    suite('R3b: closed, leftover, never labeled dispatch-cleanup-pending (bw-ftbk)', () => {
      const unlabeled = (over: Partial<Issue> = {}): Issue =>
        running({ id: 'bw-u', status: 'closed', labels: [], metadata: { git_worktree_path: 'C:/wt/bw-u', git_branch: 'bead/bw-u' }, ...over });

      test('eligible: marked for cleanup, and a later pass finishes it through the ordinary R3 path', async () => {
        const { rec, beads, qcalls } = withQueue([unlabeled()], {
          unlabeledCleanupFacts: async () => ({ hasLeftover: true, commit: 'sq2', worktreeDirty: false }),
        });
        await rec.check();
        assert.deepStrictEqual(qcalls, ['mark-cleanup-pending bw-u']);
        assert.deepStrictEqual(beads[0].labels, ['dispatch-cleanup-pending']);

        // The very next pass sees the label and goes through retryCleanup (R3) as normal.
        await rec.check();
        assert.deepStrictEqual(qcalls, ['mark-cleanup-pending bw-u', 'cleanup bw-u']);
        assert.deepStrictEqual(beads[0].labels, []);
      });

      test('a closed bead with no recorded workspace at all is never even asked about (the vast majority of closed beads)', async () => {
        const { rec, beads, qcalls } = withQueue([unlabeled({ metadata: {} })], {
          unlabeledCleanupFacts: async () => {
            throw new Error('should never be called: no recorded workspace');
          },
        });
        await rec.check();
        assert.deepStrictEqual(qcalls, []);
        assert.deepStrictEqual(beads[0].labels, []);
      });

      test('nothing left to clean up: left alone, no label added', async () => {
        const { rec, beads, qcalls } = withQueue([unlabeled()], {
          unlabeledCleanupFacts: async () => ({ hasLeftover: false, worktreeDirty: false }),
        });
        await rec.check();
        assert.deepStrictEqual(qcalls, []);
        assert.deepStrictEqual(beads[0].labels, []);
      });

      test('not provably merged: left alone, never guessed', async () => {
        const { rec, beads, qcalls } = withQueue([unlabeled()], {
          unlabeledCleanupFacts: async () => ({ hasLeftover: true, commit: undefined, worktreeDirty: false }),
        });
        await rec.check();
        assert.deepStrictEqual(qcalls, []);
        assert.deepStrictEqual(beads[0].labels, []);
      });

      test('a leftover worktree with real dirt: left alone until it is clean', async () => {
        const { rec, beads, qcalls } = withQueue([unlabeled()], {
          unlabeledCleanupFacts: async () => ({ hasLeftover: true, commit: 'sq2', worktreeDirty: true }),
        });
        await rec.check();
        assert.deepStrictEqual(qcalls, []);
        assert.deepStrictEqual(beads[0].labels, []);
      });

      test('a failed mark backs off, same as a failed retry-cleanup', async () => {
        const { rec, beads, logs } = withQueue([unlabeled()], {
          unlabeledCleanupFacts: async () => ({ hasLeftover: true, commit: 'sq2', worktreeDirty: false }),
          markUnlabeledCleanupPending: async () => {
            throw new Error('bd unavailable');
          },
        });
        await rec.check();
        assert.deepStrictEqual(beads[0].labels, []);
        assert.match(logs.join('\n'), /bw-u: apply failed.*bd unavailable/);
      });

      test('a list alternating with and without closed beads logs each closed bead\'s unchanged proposal once (bw-apqe)', async () => {
        const { rec, beads, logs } = withQueue([unlabeled(), running({ id: 'bw-r', labels: [] })]);
        let withClosed = true;
        (rec as unknown as { ports: ReconcilerPorts }).ports.list = async () => {
          const out = beads.filter((b) => withClosed || b.status !== 'closed').map((b) => ({ ...b }));
          withClosed = !withClosed;
          return out;
        };
        for (let n = 0; n < 5; n++) {
          await rec.check();
        }
        assert.strictEqual(logs.filter((l) => l.startsWith('bw-u: mark-cleanup-pending | skip')).length, 1, logs.join('\n'));
      });

      test('R3b acts the same whichever read path served the list: the snapshot file or the spawned bd list --all (bw-apqe)', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-apqe-'));
        try {
          const file = path.join(dir, 'issues.jsonl');
          const bead = unlabeled();
          fs.writeFileSync(
            file,
            JSON.stringify({ _type: 'issue', id: bead.id, title: bead.title, status: 'closed', priority: 1, issue_type: 'task', labels: [], metadata: bead.metadata, dependencies: [] }) + '\n',
          );
          for (const via of ['snapshot', 'fallback:missing'] as const) {
            const beads = [{ ...bead }];
            const reader = new SnapshotFileReader(via === 'snapshot' ? file : path.join(dir, 'absent.jsonl'), { list: async () => beads.map((b) => ({ ...b })), ready: async () => [] });
            const source = new SnapshotSource(() => reader);
            const { rec, qcalls } = withQueue(beads, {
              unlabeledCleanupFacts: async () => ({ hasLeftover: true, commit: 'sq2', worktreeDirty: false }),
            });
            // The port as extension.ts wires it.
            (rec as unknown as { ports: ReconcilerPorts }).ports.list = () => source.getAll();
            await rec.check();
            source.dispose();
            assert.strictEqual(reader.lastSource, via);
            assert.deepStrictEqual(qcalls, ['mark-cleanup-pending bw-u'], `read via ${via}`);
          }
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });
    });
  });
});

suite('Reconciler R1 verify-handoff on a cut-off verify (bw-rzuv.5, folded into bw-eptd.6)', () => {
  const verifying = () => running({ labels: ['dispatch-verifying'] });

  test('a verifying bead is verified again on the first pass, with no grace (bw-xncg.2); once', async () => {
    const { rec, calls } = rig([verifying()], { onEnd: verifiedOnEnd });
    await rec.check();
    assert.strictEqual(calls[0], 'end bw-a');
    assert.match(calls[1], /^note bw-a Reconciler .*verify-handoff - dispatch-verifying/);
    await rec.check();
    assert.strictEqual((calls as string[]).filter((c) => c.startsWith('end')).length, 1);
  });

  test('a verify in flight is skipped with the reason logged', async () => {
    const { rec, calls, logs, guard } = rig([verifying()]);
    let release!: () => void;
    const held = guard.run('bw-a', () => new Promise<void>((r) => (release = r)));
    await rec.check();
    release();
    await held;
    assert.deepStrictEqual(calls, []);
    assert.match(logs.join('\n'), /bw-a: verify-handoff \| skip \| verify in flight/);
  });

  test('an apply that leaves it still owed a verify counts as a failure and backs off', async () => {
    const { rec, calls, logs } = rig([verifying()]);
    await rec.check();
    assert.match(logs.join('\n'), /apply failed .*still owed/);
    await rec.check();
    assert.strictEqual(calls.filter((c) => c.startsWith('end')).length, 1);
  });
});

suite('Reconciler R10 migrate-manual (bw-eptd.6)', () => {
  for (const label of ['dispatch-human', 'dispatch-submitted']) {
    test(`${label} becomes dispatch-running in one write, once, with a reconcile event`, async () => {
      const { rec, beads, writes, events } = withRelabel([running({ labels: [label], metadata: { git_worktree_path: 'C:/wt/bw-a' } })]);
      await rec.check();
      await rec.check();
      assert.deepStrictEqual(beads[0].labels, ['dispatch-running']);
      assert.deepStrictEqual(writes, [`relabel +dispatch-running -${label}`]);
      assert.deepStrictEqual(events, [{ id: 'bw-a', rule: 'migrate-manual' }]);
    });
  }

  test('a migrated dispatch-submitted bead, its handoff fresh, is then verified by R1', async () => {
    const { rec, t, beads, calls } = withRelabel([handedOff({ labels: ['dispatch-submitted'] })]);
    (rec as unknown as { ports: ReconcilerPorts }).ports.endSession = async (id) => {
      calls.push(`end ${id}`);
      verifiedOnEnd(id, beads);
    };
    await rec.check();
    assert.deepStrictEqual(beads[0].labels, ['dispatch-running']);
    t.now += GRACE;
    await rec.check();
    assert.deepStrictEqual(calls.filter((c) => c.startsWith('end')), ['end bw-a']);
    assert.deepStrictEqual(beads[0].labels, ['dispatch-needs-merge']);
  });
});

suite('Reconciler R6 un-park (bw-eptd.9 AC2)', () => {
  const parked = (over: Partial<Issue> = {}): Issue => running({ labels: ['dispatch-parked'], metadata: { parked_on: 'sha1' }, ...over });

  function withMainSha(beads: Issue[], mainSha: () => Promise<string>) {
    const r = rig(beads);
    const unparked: string[] = [];
    (r.rec as unknown as { ports: ReconcilerPorts }).ports.mainSha = mainSha;
    (r.rec as unknown as { ports: ReconcilerPorts }).ports.unpark = async (id) => {
      unparked.push(id);
      const b = beads.find((x) => x.id === id) as Issue;
      b.labels = ['dispatch-merging'];
    };
    return { ...r, unparked };
  }

  test('main moved on: the parked bead is handed to unpark and comes back dispatch-merging', async () => {
    const { rec, beads, unparked } = withMainSha([parked()], async () => 'sha2');
    await rec.check();
    assert.deepStrictEqual(unparked, ['bw-a']);
    assert.deepStrictEqual(beads[0].labels, ['dispatch-merging']);
  });

  test('main unchanged: unpark is never called', async () => {
    const { rec, unparked } = withMainSha([parked()], async () => 'sha1');
    await rec.check();
    assert.deepStrictEqual(unparked, []);
  });

  test('no mainSha port configured: a parked bead is left exactly as it is', async () => {
    const { rec, beads } = rig([parked()]);
    await rec.check();
    assert.deepStrictEqual(beads[0].labels, ['dispatch-parked']);
  });

  test("mainSha is fetched only when a dispatch-parked bead is actually present (no needless fetches every tick)", async () => {
    let calls = 0;
    const { rec } = withMainSha([running()], async () => {
      calls += 1;
      return 'sha2';
    });
    await rec.check();
    assert.strictEqual(calls, 0);
  });
});

/** bw-eptd.3: the relabel port, applied to the fake store the way extension.ts applies it to bd (reason, then one relabel write). */
function withRelabel(beads: Issue[], opts: { live?: string[]; waiting?: string[]; working?: string[] } = {}) {
  const r = rig(beads, { live: opts.live });
  const ports = (r.rec as unknown as { ports: ReconcilerPorts }).ports;
  const writes: string[] = [];
  const events: { id: string; rule: string }[] = [];
  const status = { waiting: new Set(opts.waiting ?? []), working: new Set(opts.working ?? []) };
  ports.sessionStatus = () => status;
  ports.relabel = async (id, relabel) => {
    const b = beads.find((x) => x.id === id) as Issue;
    if (relabel.failureReason !== undefined) {
      writes.push(`meta failure_reason=${relabel.failureReason}`);
      b.metadata = { ...b.metadata, failure_reason: relabel.failureReason };
    }
    if (relabel.waitingReason !== undefined) {
      writes.push(`meta waiting_reason=${relabel.waitingReason}`);
      b.metadata = { ...b.metadata, waiting_reason: relabel.waitingReason };
    }
    writes.push(`relabel +${relabel.to} -${relabel.from.join(' -')}`);
    b.labels = [...(b.labels ?? []).filter((x) => !relabel.from.includes(x)), relabel.to];
  };
  ports.events = {
    record: async (id, event) => {
      if (event.kind === 'reconcile') {
        events.push({ id, rule: event.rule });
      }
    },
  };
  return { ...r, writes, events, status };
}

suite('Reconciler R8 session-waiting / session-busy (bw-eptd.3 AC2)', () => {
  test('a live session reported waiting moves dispatch-running -> dispatch-waiting (question), in one write', async () => {
    const { rec, beads, writes } = withRelabel([running()], { live: ['bw-a'], waiting: ['bw-a'] });
    await rec.check();
    assert.deepStrictEqual(beads[0].labels, ['dispatch-waiting']);
    assert.strictEqual(beads[0].metadata?.waiting_reason, 'question');
    assert.deepStrictEqual(writes, ['meta waiting_reason=question', 'relabel +dispatch-waiting -dispatch-running']);
  });

  test('its next busy report moves it back to dispatch-running, in one write', async () => {
    const { rec, beads, writes, status } = withRelabel([running()], { live: ['bw-a'], waiting: ['bw-a'] });
    await rec.check();
    writes.length = 0;
    status.waiting.clear();
    status.working.add('bw-a');
    await rec.check();
    assert.deepStrictEqual(beads[0].labels, ['dispatch-running']);
    assert.deepStrictEqual(writes, ['relabel +dispatch-running -dispatch-waiting']);
  });

  test('a busy or idle running session, and a waiting bead with no live session, are left alone', async () => {
    const busy = withRelabel([running()], { live: ['bw-a'], working: ['bw-a'] });
    await busy.rec.check();
    assert.deepStrictEqual(busy.beads[0].labels, ['dispatch-running']);
    const idle = withRelabel([running()], { live: ['bw-a'] });
    await idle.rec.check();
    assert.deepStrictEqual(idle.beads[0].labels, ['dispatch-running']);
    const gone = withRelabel([running({ labels: ['dispatch-waiting'], metadata: { waiting_reason: 'question' } })], { working: ['bw-a'] });
    await gone.rec.check();
    assert.deepStrictEqual(gone.beads[0].labels, ['dispatch-waiting']);
  });

  test('a failed check is not moved back to running by a busy session: only the question R8 itself set is', async () => {
    const { rec, beads, writes } = withRelabel([running({ labels: ['dispatch-waiting'], metadata: { waiting_reason: 'checks-failed' } })], { live: ['bw-a'], working: ['bw-a'] });
    await rec.check();
    assert.deepStrictEqual(beads[0].labels, ['dispatch-waiting']);
    assert.deepStrictEqual(writes, []);
  });
});

suite('Reconciler R7 migrate-waiting (bw-eptd.3 AC3)', () => {
  for (const [label, meta, reason] of [
    ['dispatch-needs-input', {}, 'question'],
    ['dispatch-failed', { verify: JSON.stringify({ blocked: true }) }, 'blocked'],
    ['dispatch-failed', { failure_reason: 'rerun failed' }, 'checks-failed'],
  ] as const) {
    test(`${label}${reason === 'blocked' ? ' (blocked handoff)' : ''} becomes dispatch-waiting (${reason}), once, with a reconcile event`, async () => {
      const { rec, beads, writes, events } = withRelabel([running({ labels: [label], metadata: { ...meta } })]);
      await rec.check();
      await rec.check();
      assert.deepStrictEqual(beads[0].labels, ['dispatch-waiting']);
      assert.strictEqual(beads[0].metadata?.waiting_reason, reason);
      assert.deepStrictEqual(writes, [`meta waiting_reason=${reason}`, `relabel +dispatch-waiting -${label}`], 'migrated exactly once');
      assert.deepStrictEqual(events, [{ id: 'bw-a', rule: 'migrate-waiting' }]);
    });
  }

  test('a held bead is not migrated until Release', async () => {
    const { rec, beads, writes } = withRelabel([running({ labels: ['dispatch-failed', 'hold'] })]);
    await rec.check();
    assert.deepStrictEqual(beads[0].labels, ['dispatch-failed', 'hold']);
    assert.deepStrictEqual(writes, []);
  });
});

suite('Reconciler: Verifying starts at once or says why (bw-xncg.2)', () => {
  const START = 60_000;
  const verifying = (meta: Record<string, unknown> = {}) => running({ labels: ['dispatch-verifying'], metadata: { outcome: 'done', git_worktree_path: 'C:/wt/bw-a', handoff_at: HANDOFF_AT, ...meta } });
  const claim = (window: string, atMs: number) => JSON.stringify({ window, at: new Date(atMs).toISOString() });
  /** The rig, as window `me`, honouring claims for `START` ms. */
  function claimed(beads: Issue[]) {
    const r = rig(beads, { onEnd: verifiedOnEnd });
    const ports = (r.rec as unknown as { ports: ReconcilerPorts }).ports;
    ports.windowId = () => 'me';
    ports.verifyStartMs = () => START;
    return r;
  }

  test('verify starts at once: a dispatch-verifying bead with no verify in flight is verified on the first pass, grace 120s notwithstanding', async () => {
    const { rec, calls } = rig([verifying()], { onEnd: verifiedOnEnd });
    await rec.check();
    assert.strictEqual(calls[0], 'end bw-a', 'started on the very first pass, with no grace');
    assert.match(calls[1], /^note bw-a Reconciler .*verify-handoff - dispatch-verifying with no verify in flight/);
  });

  test('verify starts at once only for Verifying: a fresh handoff under another label still waits out the grace for the registry fast path', async () => {
    const { rec, t, calls } = rig([handedOff()], { onEnd: verifiedOnEnd });
    await rec.check();
    assert.deepStrictEqual(calls, []);
    t.now += GRACE;
    await rec.check();
    assert.strictEqual(calls[0], 'end bw-a');
  });

  test('verify starts at once, but not twice: one in flight in this window is left to finish', async () => {
    const { rec, calls, guard } = rig([verifying()]);
    let release!: () => void;
    const held = guard.run('bw-a', () => new Promise<void>((r) => (release = r)));
    await rec.check();
    release();
    await held;
    assert.deepStrictEqual(calls, []);
  });

  test('verify claim by another window within verifyStartSeconds: skipped, with the window named', async () => {
    const r = claimed([]);
    r.beads.push(verifying({ verify_claim: claim('other', r.t.now - (START - 1)) }));
    await r.rec.check();
    assert.deepStrictEqual(r.calls, []);
    assert.match(r.logs.join('\n'), /bw-a: verify-handoff \| skip \| verify claimed by window other 60s ago/);
  });

  test('verify claim older than verifyStartSeconds with no verify result since: taken over on the next pass', async () => {
    const r = claimed([]);
    r.beads.push(verifying({ verify_claim: claim('other', r.t.now - 1000) }));
    await r.rec.check();
    assert.deepStrictEqual(r.calls, [], 'still live');
    r.t.now += START;
    await r.rec.check();
    assert.strictEqual(r.calls[0], 'end bw-a');
    assert.match(r.calls[1], /taking over window other's stale verify claim/);
  });

  test('verify claim answered by a verify result since, or written by this window, holds nothing back', async () => {
    const answered = claimed([]);
    const at = answered.t.now - 1000;
    answered.beads.push(verifying({ verify_claim: claim('other', at), verify: JSON.stringify({ passed: false, at: new Date(at + 1).toISOString() }), handoff_at: new Date(at + 2).toISOString() }));
    await answered.rec.check();
    assert.strictEqual(answered.calls[0], 'end bw-a', 'answered claim');
    const mine = claimed([]);
    mine.beads.push(verifying({ verify_claim: claim('me', mine.t.now - 1000) }));
    await mine.rec.check();
    assert.strictEqual(mine.calls[0], 'end bw-a', "this window's own claim");
  });

  test('could not start: a dispatch-verifying bead with no git_worktree_path ends dispatch-waiting (checks-failed) with the reason, in one relabel, once', async () => {
    const { rec, beads, writes, events, calls } = withRelabel([running({ labels: ['dispatch-verifying'], metadata: { outcome: 'done', handoff_at: HANDOFF_AT } })]);
    await rec.check();
    await rec.check();
    assert.deepStrictEqual(beads[0].labels, ['dispatch-waiting'], 'never left in dispatch-verifying');
    assert.strictEqual(beads[0].metadata?.waiting_reason, 'checks-failed');
    assert.match(String(beads[0].metadata?.failure_reason), /^verification could not start: bw-a records no git_worktree_path/);
    assert.deepStrictEqual(writes.map((w) => w.replace(/=.*/, '')), ['meta failure_reason', 'meta waiting_reason', 'relabel +dispatch-waiting -dispatch-verifying']);
    assert.deepStrictEqual(events, [{ id: 'bw-a', rule: 'verify-cannot-start' }]);
    assert.ok(!calls.some((c) => c.startsWith('end')), 'no verify was attempted');
  });
});

suite('Reconciler R9 migrate-retrying (bw-eptd.4 AC3)', () => {
  for (const live of [true, false]) {
    test(`a bead still on dispatch-retrying becomes dispatch-running, once, with a reconcile event (${live ? 'live' : 'no live'} session)`, async () => {
      const { rec, beads, writes, events } = withRelabel([running({ labels: ['dispatch-retrying'] })], live ? { live: ['bw-a'] } : {});
      await rec.check();
      await rec.check();
      assert.deepStrictEqual(beads[0].labels, ['dispatch-running']);
      assert.deepStrictEqual(writes, ['relabel +dispatch-running -dispatch-retrying'], 'migrated exactly once');
      assert.deepStrictEqual(events, [{ id: 'bw-a', rule: 'migrate-retrying' }]);
    });
  }

  test('a held bead is not migrated until Release', async () => {
    const { rec, beads, writes } = withRelabel([running({ labels: ['dispatch-retrying', 'hold'] })]);
    await rec.check();
    assert.deepStrictEqual(beads[0].labels, ['dispatch-retrying', 'hold']);
    assert.deepStrictEqual(writes, []);
  });
});
