import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { InFlightGuard, Reconciler, ReconcilerPorts } from '../../../dispatch/reconciler';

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
    const { rec, t, calls } = rig([running()], { onEnd: (id, beads) => void (beads[0].labels = ['dispatch-needs-merge']) });
    await rec.check();
    t.now += GRACE - 1;
    await rec.check();
    assert.deepStrictEqual(calls, [], 'nothing within grace of the first sighting');
    t.now += 1;
    await rec.check();
    assert.strictEqual(calls[0], 'end bw-a');
    assert.match(calls[1], /^note bw-a Reconciler \d{4}-\d\d-\d\dT[\d:.]+Z: verify-lost-session - /);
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
    const { rec, t, calls, beads } = rig([running()]); // endSession leaves the bead running: a failed apply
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
    const { rec, t, calls } = rig([running()]);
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

  test('a successful R1 clears the label so nothing repeats', async () => {
    const { rec, t, calls } = rig([running()], { onEnd: (id, beads) => void (beads[0].labels = ['dispatch-needs-merge']) });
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

  test('R2 leaves an open bead holding only dispatch-human alone', async () => {
    const { rec, calls } = rig([running({ status: 'open', labels: ['dispatch-human'] })]);
    await rec.check();
    assert.deepStrictEqual(calls, []);
  });

  test('logs a bead\'s proposal only when (kind, mode, reason) changes, and every apply with its result', async () => {
    const { rec, t, logs } = rig([running()]);
    await rec.check();
    await rec.check();
    const within = logs.filter((l) => /bw-a/.test(l) && /within grace/.test(l));
    assert.strictEqual(within.length, 1, logs.join('\n'));
    t.now += GRACE;
    await rec.check();
    assert.ok(logs.some((l) => /bw-a/.test(l) && /verify-lost-session/.test(l) && /auto/.test(l)), logs.join('\n'));
    assert.ok(logs.some((l) => /apply/i.test(l) && /bw-a/.test(l)), 'the attempt is logged');
    assert.ok(logs.some((l) => /bw-a/.test(l) && /(not applied|still dispatch-running|failed)/i.test(l)), 'its result is logged');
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

    test('a dispatch-retrying bead is tracked the same way: a dead retry is offered past grace', async () => {
      const { rec, t } = rig([noHandoff({ labels: ['dispatch-retrying'] })]);
      await rec.check();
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
});
