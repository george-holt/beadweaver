import * as assert from 'assert';
import { BeadComment, Issue } from '../../../backend/types';
import { CapacityReading } from '../../../dispatch/capacity';
import { BridgeUserBackend } from '../../../dispatch/cityBridge';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { ClaudeSession } from '../../../dispatch/claudeSessions';
import { formatEvent } from '../../../dispatch/events';
import { InFlightGuard, Reconciler, ReconcilerPorts } from '../../../dispatch/reconciler';
import { PendingActions } from '../../../dispatch/pendingActions';
import { DispatchStore, EVENT_REFRESH_MS } from '../../../dispatch/store';
import { bead, LIVE_SESSIONS, NOW, syntheticIssues } from './model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };

class FakeSource {
  issues: Issue[] | Error = syntheticIssues();
  gets: Array<() => void> = [];
  hold = false;
  private listeners: Array<() => void> = [];
  async get(): Promise<Issue[]> {
    if (this.hold) {
      await new Promise<void>((r) => this.gets.push(r));
    }
    if (this.issues instanceof Error) {
      throw this.issues;
    }
    return this.issues;
  }
  onDidChange(cb: () => void) {
    this.listeners.push(cb);
    return { dispose: () => (this.listeners = this.listeners.filter((l) => l !== cb)) };
  }
  fire() {
    this.listeners.forEach((l) => l());
  }
}

class FakeSessions {
  live = [...LIVE_SESSIONS];
  private listeners: Array<() => void> = [];
  liveSessions() {
    return this.live;
  }
  onDidChange(cb: () => void) {
    this.listeners.push(cb);
  }
  fire() {
    this.listeners.forEach((l) => l());
  }
}

class FakeClaude {
  list: ClaudeSession[] = [];
  private listeners: Array<() => void> = [];
  sessions() {
    return this.list;
  }
  onDidChange(cb: () => void) {
    this.listeners.push(cb);
  }
  fire() {
    this.listeners.forEach((l) => l());
  }
}

function make(
  over: {
    prefs?: () => DispatchPrefs;
    cityStatus?: () => Promise<Issue[]> | undefined;
    cityReachable?: () => Promise<boolean> | undefined;
    cityUser?: BridgeUserBackend;
    verifyInFlight?: () => ReadonlySet<string>;
  } = {},
) {
  const source = new FakeSource();
  const sessions = new FakeSessions();
  const claude = new FakeClaude();
  const store = new DispatchStore(
    source,
    sessions,
    over.prefs ?? (() => PREFS),
    () => NOW,
    claude,
    undefined,
    undefined,
    undefined,
    undefined,
    over.cityStatus,
    over.cityReachable,
    over.cityUser,
    over.verifyInFlight,
  );
  let changes = 0;
  store.onDidChange(() => changes++);
  return { source, sessions, claude, store, changes: () => changes };
}
const tick = () => new Promise((r) => setImmediate(r));

suite('DispatchStore', () => {
  test('has no model until the first refresh; refresh derives one from the snapshot, live sessions and prefs, and fires', async () => {
    const { store, changes } = make();
    assert.strictEqual(store.model, undefined);
    await store.refresh();
    const m = store.model!;
    assert.strictEqual(m.items.find((i) => i.id === 'bw-run')?.state, 'in-session');
    assert.strictEqual(m.items.find((i) => i.id === 'bw-lost')?.state, 'session-lost');
    assert.strictEqual(m.ledger.cap, 3);
    assert.strictEqual(changes(), 1);
  });

  test('planning is derived alongside the dispatch model, from the same snapshot', async () => {
    const { store } = make();
    assert.strictEqual(store.planning, undefined);
    await store.refresh();
    const epic = store.planning!.epics.find((e) => e.id === 'bw-e1')!;
    assert.ok(epic, 'an epic from the snapshot is in the planning model');
    assert.strictEqual(epic.priority, 1);
  });

  test('a snapshot change re-derives; a session change re-derives', async () => {
    const { source, sessions, store, changes } = make();
    await store.refresh();
    source.issues = [...syntheticIssues(), bead('bw-new')];
    source.fire();
    await tick();
    assert.ok(store.model!.items.some((i) => i.id === 'bw-new'));
    sessions.live = [...sessions.live, 'bw-lost'];
    sessions.fire();
    await tick();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-lost')?.state, 'in-session');
    assert.strictEqual(changes(), 3);
  });

  test("Claude's session files add live and working beads to the terminal registry's, and a change in them re-derives", async () => {
    const { source, sessions, claude, store } = make();
    source.issues = syntheticIssues().map((i) => (i.id === 'bw-lost' ? { ...i, metadata: { claude_session_id: 's-lost' } } : i));
    sessions.live = [];
    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-lost')?.state, 'session-lost');
    claude.list = [{ pid: 1, sessionId: 's-lost', cwd: 'c:/elsewhere', status: 'busy' }];
    claude.fire();
    await tick();
    const lost = store.model!.items.find((i) => i.id === 'bw-lost')!;
    assert.strictEqual(lost.state, 'in-session');
    assert.strictEqual(lost.working, true);
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-run')?.state, 'session-lost', 'terminal-only liveness was dropped with the registry list');
  });

  test('bw-mzcx: a live session file running a bead’s dispatch_session marks it sessionShown, and its end clears it', async () => {
    const { source, claude, store } = make();
    source.issues = [bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { dispatch_session: 's-f' } })];
    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-f')?.sessionShown, false);
    claude.list = [{ pid: 1, sessionId: 's-f', cwd: 'c:/anywhere', status: 'idle' }];
    claude.fire();
    await tick();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-f')?.sessionShown, true);
    claude.list = [];
    claude.fire();
    await tick();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-f')?.sessionShown, false);
  });

  test('preferences are read at each derivation, so a settings change applies on the next refresh', async () => {
    let prefs = PREFS;
    const { store } = make({ prefs: () => prefs });
    await store.refresh();
    const epicQueue = store.model!.queue;
    prefs = { ...PREFS, rankMode: 'priority' };
    await store.refresh();
    assert.notDeepStrictEqual(store.model!.queue, epicQueue);
    assert.deepStrictEqual(store.model!.queue, store.model!.order.priority);
  });

  test('a failed read clears the model, keeps the error and fires; the next good read recovers', async () => {
    const { source, store, changes } = make();
    await store.refresh();
    source.issues = new Error('bd down');
    await store.refresh();
    assert.strictEqual(store.model, undefined);
    assert.match(String(store.error), /bd down/);
    assert.strictEqual(changes(), 2);
    source.issues = syntheticIssues();
    await store.refresh();
    assert.ok(store.model);
    assert.strictEqual(store.error, undefined);
  });

  test('a slow older read never overwrites a newer one: the newer refresh waits for the older and lands last (bw-caec)', async () => {
    const { source, store } = make();
    source.hold = true;
    source.issues = [bead('bw-old')];
    const first = store.refresh();
    source.issues = [bead('bw-newer')];
    const second = store.refresh();
    await tick();
    source.gets[0]();
    await first;
    await tick();
    source.gets[1]();
    await second;
    assert.deepStrictEqual(store.model!.items.map((i) => i.id), ['bw-newer']);
  });

  test('a burst of triggers runs at most two passes: the one running and one queued (bw-caec)', async () => {
    const { source, sessions, claude, store } = make();
    let reads = 0;
    const get = source.get.bind(source);
    source.get = async () => {
      reads++;
      return get();
    };
    source.hold = true;
    const all = [store.refresh('a'), store.refresh('b'), store.refresh('c')];
    source.fire();
    sessions.fire();
    claude.fire();
    await tick();
    assert.strictEqual(reads, 1, 'only the first pass has started');
    source.hold = false;
    source.gets[0]();
    await Promise.all(all);
    await tick();
    assert.strictEqual(reads, 2, 'the whole burst after the first costs one more pass');
    assert.ok(store.model);
  });

  test('a refresh asked for after the running pass began is not answered by that pass (bw-caec)', async () => {
    const { source, store } = make();
    source.hold = true;
    const first = store.refresh();
    await tick();
    const second = store.refresh();
    await tick();
    assert.strictEqual(source.gets.length, 1, 'the queued pass has not read yet: it starts after the running one lands');
    source.hold = false;
    source.gets[0]();
    await first;
    await second;
    assert.ok(store.model);
  });

  test('select shares one selected bead id and fires only when it changes', async () => {
    const { store, changes } = make();
    store.select('bw-r1');
    store.select('bw-r1');
    assert.strictEqual(store.selectedBeadId, 'bw-r1');
    assert.strictEqual(changes(), 1);
    store.select(undefined);
    assert.strictEqual(store.selectedBeadId, undefined);
    assert.strictEqual(changes(), 2);
  });

  test('epicBaselineMap captures each epic\'s priority the first time it is seen, and keeps it through later priority changes', async () => {
    const { source, store } = make();
    await store.refresh();
    assert.strictEqual(store.epicBaselineMap().get('bw-e1'), 1);
    assert.strictEqual(store.epicBaselineMap().get('bw-e2'), 0);
    source.issues = syntheticIssues().map((i) => (i.id === 'bw-e1' ? { ...i, priority: 4 } : i));
    await store.refresh();
    assert.strictEqual(store.model!.epics.find((e) => e.id === 'bw-e1')?.priority, 4, 'the model reflects the new priority');
    assert.strictEqual(store.epicBaselineMap().get('bw-e1'), 1, 'the baseline stays what it was first observed as');
  });

  test('epicBaselineMap adds a new epic the first time it appears, instead of missing it', async () => {
    const { source, store } = make();
    await store.refresh();
    source.issues = [...syntheticIssues(), bead('bw-enew', { issueType: 'epic', priority: 3 })];
    await store.refresh();
    assert.strictEqual(store.epicBaselineMap().get('bw-enew'), 3);
  });

  test('dispose stops listening to the source', async () => {
    const { source, store } = make();
    await store.refresh();
    store.dispose();
    source.issues = [bead('bw-gone')];
    source.fire();
    await tick();
    assert.ok(!store.model!.items.some((i) => i.id === 'bw-gone'));
  });
});

suite('DispatchStore: reconcile offers (bw-rzuv.3)', () => {
  test('the offer set is read fresh at each refresh and reaches the model as data', async () => {
    const source = new FakeSource();
    source.issues = [bead('bw-e', { status: 'in_progress', labels: ['dispatch-running'] })];
    let offers = new Set<string>();
    const store = new DispatchStore(source, new FakeSessions(), () => PREFS, () => NOW, undefined, undefined, undefined, () => offers);
    await store.refresh();
    assert.deepStrictEqual(store.model!.needsYou.map((n) => n.kind), ['session-lost']);
    offers = new Set(['bw-e']);
    await store.refresh();
    assert.deepStrictEqual(store.model!.needsYou.map((n) => n.kind), ['ended-no-handoff']);
  });
});

suite('DispatchStore: verify in flight (bw-nagq)', () => {
  test('the in-flight set is read fresh at each refresh: a not-live dispatch-running bead it names reads verifying, not session-lost', async () => {
    let inFlight = new Set<string>();
    const { source, store } = make({ verifyInFlight: () => inFlight });
    source.issues = [bead('bw-e', { status: 'in_progress', labels: ['dispatch-running'] })];
    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-e')?.state, 'session-lost');
    assert.deepStrictEqual(store.model!.needsYou.map((n) => n.kind), ['session-lost']);
    inFlight = new Set(['bw-e']);
    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-e')?.state, 'verifying');
    assert.deepStrictEqual(store.model!.needsYou, []);
  });

  /**
   * The actual bug (bw-nagq): a session ending fires SessionRegistry's own change event -- and so a store
   * refresh -- before the real label swap to dispatch-verifying lands on disk. This drives a session end
   * through the real InFlightGuard and Reconciler (not a stub of either), and reads the model through a
   * real DispatchStore wired to the same guard, exactly as extension.ts wires SessionEndChain.inFlightIds()
   * into it: the fix is this wiring, so the regression test has to exercise it, not deriveDispatch alone.
   */
  test('a session end driven through the real Reconciler never shows session-lost in the model while its verify is in flight', async () => {
    class FakeBackend {
      issues: Issue[];
      constructor(initial: Issue[]) {
        this.issues = initial;
      }
      async get(): Promise<Issue[]> {
        return this.issues;
      }
      async list(): Promise<Issue[]> {
        return this.issues;
      }
      async show(id: string): Promise<Issue> {
        const found = this.issues.find((i) => i.id === id);
        if (!found) {
          throw new Error(`no such bead: ${id}`);
        }
        return found;
      }
      onDidChange() {
        return { dispose: () => undefined };
      }
      setLabels(id: string, labels: string[]) {
        this.issues = this.issues.map((i) => (i.id === id ? { ...i, labels } : i));
      }
    }

    const backend = new FakeBackend([
      bead('bw-e', {
        status: 'in_progress',
        labels: ['dispatch-running'],
        metadata: {
          dispatch_started_at: new Date(NOW - 5 * 60_000).toISOString(),
          outcome: 'done',
          handoff_at: new Date(NOW - 1_000).toISOString(),
          git_worktree_path: 'c:/wt',
        },
      }),
    ]);
    const guard = new InFlightGuard(() => undefined);
    let started = false;
    let resolvePending: () => void = () => undefined;
    const pending = new Promise<void>((r) => (resolvePending = r));
    const ports: ReconcilerPorts = {
      list: () => backend.list(),
      show: (id) => backend.show(id),
      live: () => new Set<string>(),
      isInFlight: (id) => guard.has(id),
      endSession: (id) =>
        guard
          .run(id, async () => {
            started = true;
            await pending;
            backend.setLabels(id, ['dispatch-needs-merge']);
          })
          .then(() => undefined),
      setStatus: async () => undefined,
      appendNotes: async () => undefined,
      log: () => undefined,
      now: () => NOW,
      graceMs: () => 0,
    };
    const reconciler = new Reconciler(ports);
    const store = new DispatchStore(
      backend,
      new FakeSessions(),
      () => PREFS,
      () => NOW,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => guard.all(),
    );

    const checking = reconciler.check();
    for (let i = 0; i < 20 && !started; i++) {
      await tick();
    }
    assert.ok(started, 'the reconciler never reached the fake endSession');

    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-e')?.state, 'verifying', 'not live, but a verify is already in flight');
    assert.deepStrictEqual(store.model!.needsYou, [], 'no session-lost notification while the verify is in flight');

    resolvePending();
    await checking;
    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-e')?.state, 'awaiting-merge', 'the real label swap has now landed');
  });
});

suite('DispatchStore: capacity (bw-hjrn.1)', () => {
  test('the CapacityStore\'s latest reading is read fresh at each refresh and reaches the model as data', async () => {
    const source = new FakeSource();
    let capacity: CapacityReading | undefined;
    const store = new DispatchStore(source, new FakeSessions(), () => PREFS, () => NOW, undefined, undefined, undefined, undefined, () => capacity);
    await store.refresh();
    assert.strictEqual(store.model!.capacity, undefined);
    capacity = { window: { utilization: 4, resetsAt: 'x' }, week: { utilization: 50, resetsAt: 'y' }, observedAt: 'z', sessionId: 'p' };
    await store.refresh();
    assert.deepStrictEqual(store.model!.capacity, capacity);
  });
});

suite('DispatchStore: Gas City feed (bw-hs8.14 AC1)', () => {
  test('a configured city\'s issues and readAt reach the snapshot, joined onto the matching user bead', async () => {
    const cityIssue: Issue = {
      id: 'ci-1',
      title: 'City work order',
      status: 'in_progress',
      priority: 2,
      issueType: 'task',
      assignee: 's-worker-1',
      dependencies: [],
      metadata: { bw_origin: 'bw-r1', 'gc.work_outcome': 'shipped' },
    };
    const { source, store } = make({ cityStatus: () => Promise.resolve([cityIssue]) });
    source.issues = [bead('bw-r1')];
    await store.refresh();
    assert.deepStrictEqual(store.model!.items.find((i) => i.id === 'bw-r1')?.city, {
      facts: { sessionId: 's-worker-1', activity: 'in_progress', claimedAt: undefined, outcome: 'shipped' },
    });
  });

  test('a Lite-only setup (no city port given) is unchanged: no item ever carries a city field', async () => {
    const { store } = make();
    await store.refresh();
    assert.ok(store.model!.items.every((i) => i.city === undefined));
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-run')?.state, 'in-session');
  });

  test('the supervisor probe resolves false: a held gasCity-backend bead shows runner-offline', async () => {
    const { source, store } = make({ cityReachable: () => Promise.resolve(false) });
    source.issues = [bead('bw-city', { status: 'in_progress', metadata: { dispatch_backend: 'gasCity', 'gc.routed_to': 'worker' } })];
    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-city')?.state, 'runner-offline');
  });

  test('a rejecting probe counts as unreachable, same as a resolved false', async () => {
    const { source, store } = make({ cityReachable: () => Promise.reject(new Error('ECONNREFUSED')) });
    source.issues = [bead('bw-city', { status: 'in_progress', metadata: { dispatch_backend: 'gasCity', 'gc.routed_to': 'worker' } })];
    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-city')?.state, 'runner-offline');
  });

  test('the supervisor probe resolves true: the same held bead is not marked offline', async () => {
    const { source, store } = make({ cityReachable: () => Promise.resolve(true) });
    source.issues = [bead('bw-city', { status: 'in_progress', metadata: { dispatch_backend: 'gasCity', 'gc.routed_to': 'worker' } })];
    await store.refresh();
    assert.notStrictEqual(store.model!.items.find((i) => i.id === 'bw-city')?.state, 'runner-offline');
  });

  test('no city port given at all: unreachableBackends stays unset, same as resolves-true', async () => {
    const { source, store } = make();
    source.issues = [bead('bw-city', { status: 'in_progress', metadata: { dispatch_backend: 'gasCity', 'gc.routed_to': 'worker' } })];
    await store.refresh();
    assert.notStrictEqual(store.model!.items.find((i) => i.id === 'bw-city')?.state, 'runner-offline');
  });

  test('a rejecting city read is caught here: the Lite part of the refresh still succeeds', async () => {
    const { store } = make({ cityStatus: () => Promise.reject(new Error('wsl.exe failed')) });
    await store.refresh();
    assert.ok(store.model, 'the Lite model was still derived');
    assert.strictEqual(store.error, undefined);
  });
});

suite('DispatchStore: Gas City return copy (bw-hs8.14 AC2)', () => {
  test('a closed city bead with gc.work_outcome=shipped triggers returnHandoff onto its user bead exactly once', async () => {
    let writes = 0;
    const cityIssue: Issue = {
      id: 'ci-1',
      title: 'City work order',
      status: 'closed',
      priority: 2,
      issueType: 'task',
      dependencies: [],
      metadata: { bw_origin: 'bw-r1', 'gc.work_outcome': 'shipped', outcome: 'done', summary: 'did the thing', handoff_at: '2026-10-15T00:00:00Z' },
    };
    const userBead = bead('bw-r1', { metadata: { gas_city_bead: 'ci-1' } });
    const cityUser: BridgeUserBackend = {
      show: async (id) => {
        assert.strictEqual(id, 'bw-r1');
        return userBead;
      },
      setMetadata: async (id, key, value) => {
        assert.strictEqual(id, 'bw-r1');
        writes++;
        userBead.metadata = { ...userBead.metadata, [key]: value };
      },
    };
    const { source, store } = make({ cityStatus: () => Promise.resolve([cityIssue]), cityUser });
    source.issues = [userBead];
    await store.refresh();
    const writesAfterFirstPass = writes;
    assert.ok(writesAfterFirstPass > 0, 'returnHandoff copied at least one handoff key');
    await store.refresh();
    assert.strictEqual(writes, writesAfterFirstPass, 'a second refresh over the same closed city bead does not copy again');
  });

  test('no match on the user side (no U points at this C): never written, never counted as handled', async () => {
    let writes = 0;
    const cityIssue: Issue = {
      id: 'ci-1',
      title: 'City work order',
      status: 'closed',
      priority: 2,
      issueType: 'task',
      dependencies: [],
      metadata: { bw_origin: 'bw-missing', 'gc.work_outcome': 'shipped', outcome: 'done' },
    };
    const cityUser: BridgeUserBackend = {
      show: async (id) => bead(id),
      setMetadata: async () => {
        writes++;
      },
    };
    const { source, store } = make({ cityStatus: () => Promise.resolve([cityIssue]), cityUser });
    source.issues = [bead('bw-r1')];
    await store.refresh();
    assert.strictEqual(writes, 0);
  });
});

suite('DispatchStore: phase/step events (bw-ajwn.6)', () => {
  const withComments = (source: FakeSource, comments: (id: string) => Promise<BeadComment[]>) =>
    new DispatchStore(
      source,
      new FakeSessions(),
      () => PREFS,
      () => NOW,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      comments,
    );

  test('comments are read only for beads carrying a live-event label, parsed into the model as currentPhase', async () => {
    const source = new FakeSource();
    source.issues = [
      bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'] }),
      // dispatch-needs-merge carries none of the live-event labels (RUNNING/RETRYING/VERIFYING/MERGING): never read.
      bead('bw-merge', { status: 'in_progress', labels: ['dispatch-needs-merge'] }),
    ];
    const reads: string[] = [];
    const comments = async (id: string): Promise<BeadComment[]> => {
      reads.push(id);
      return [{ text: formatEvent({ kind: 'phase', phase: 'green', ac: 3, behavior: 2 }, new Date(NOW).toISOString()) }];
    };
    const store = withComments(source, comments);
    await store.refresh();
    assert.deepStrictEqual(reads, ['bw-run']);
    assert.deepStrictEqual(store.model!.items.find((i) => i.id === 'bw-run')!.currentPhase, { kind: 'phase', label: 'green', ac: 3, behavior: 2 });
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-merge')!.currentPhase, undefined);
  });

  test('overlapping refreshes share one comments read per bead (bw-nave)', async () => {
    const source = new FakeSource();
    source.issues = [bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'] })];
    const reads: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const comments = async (id: string): Promise<BeadComment[]> => {
      reads.push(id);
      await gate;
      return [];
    };
    const store = withComments(source, comments);
    const a = store.refresh();
    const b = store.refresh();
    await new Promise((r) => setTimeout(r, 10));
    release();
    await Promise.all([a, b]);
    assert.deepStrictEqual(reads, ['bw-run'], 'two refreshes, one bd comments');
    source.issues = [bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'], commentCount: 1 })];
    await store.refresh();
    assert.strictEqual(reads.length, 2, 'a later refresh reads again once the comment count moved (bw-szyr.3)');
  });

  test('a failed comments read for one bead leaves its own events out, without breaking the refresh for the rest', async () => {
    const source = new FakeSource();
    source.issues = [bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'] })];
    const comments = async (): Promise<BeadComment[]> => {
      throw new Error('boom');
    };
    const store = withComments(source, comments);
    await store.refresh();
    assert.ok(store.model, "one bead's rejected comments read must not fail the whole refresh");
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-run')!.currentPhase, undefined);
  });

  /** A store whose timers are recorded, not run: `timers` holds each scheduled callback and its delay. */
  const withTimers = (source: FakeSource, comments: (id: string) => Promise<BeadComment[]>) => {
    const timers: { fn: () => void; ms: number; disposed: boolean }[] = [];
    const schedule = (fn: () => void, ms: number) => {
      const t = { fn, ms, disposed: false };
      timers.push(t);
      return { dispose: () => void (t.disposed = true) };
    };
    const store = new DispatchStore(source, new FakeSessions(), () => PREFS, () => NOW, undefined, undefined, schedule, undefined, undefined, undefined, undefined, undefined, undefined, undefined, comments);
    return { store, timers, pending: () => timers.filter((t) => !t.disposed && t.ms === EVENT_REFRESH_MS) };
  };

  test('bw-ajwn.9: while a bead carries a live-event label, the store re-reads its events on a timer, so a new phase reaches the card', async () => {
    const source = new FakeSource();
    source.issues = [bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'] })];
    let phase = 'scope';
    const comments = async (): Promise<BeadComment[]> => [{ text: formatEvent({ kind: 'phase', phase: phase as 'scope' }, new Date(NOW).toISOString()) }];
    const { store, pending } = withTimers(source, comments);
    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-run')!.currentPhase?.label, 'scope');
    assert.strictEqual(pending().length, 1, 'one event refresh scheduled, nothing else having changed');
    phase = 'red'; // the session reports a phase: a bead comment, which moves the bead's comment count (bw-szyr.3)
    source.issues = [bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'], commentCount: 1 })];
    pending()[0].fn();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-run')!.currentPhase?.label, 'red');
    assert.strictEqual(pending().length, 1, 'the earlier timer is replaced, never stacked');
  });

  test('bw-ajwn.9: with no bead carrying a live-event label, no event refresh is scheduled', async () => {
    const source = new FakeSource();
    source.issues = [bead('bw-merge', { status: 'in_progress', labels: ['dispatch-needs-merge'] })];
    const { store, pending } = withTimers(source, async () => []);
    await store.refresh();
    assert.strictEqual(pending().length, 0);
  });

  /** A store on a movable clock, so reads of a stale label can be counted over minutes of timer ticks. */
  const withClock = (source: FakeSource, comments: (id: string) => Promise<BeadComment[]>, sessions = new FakeSessions()) => {
    const clock = { t: NOW };
    const store = new DispatchStore(source, sessions, () => PREFS, () => clock.t, undefined, undefined, () => ({ dispose: () => undefined }), undefined, undefined, undefined, undefined, undefined, undefined, undefined, comments);
    return { store, clock };
  };

  test('bw-rxfv: a stale live-event label whose comments never change is not re-read every 5 s forever', async () => {
    const source = new FakeSource();
    source.issues = [bead('bw-stale', { status: 'in_progress', labels: ['dispatch-running'] })];
    let reads = 0;
    const comments = async (): Promise<BeadComment[]> => {
      reads++;
      return [{ text: formatEvent({ kind: 'phase', phase: 'scope' }, new Date(NOW).toISOString()) }];
    };
    const { store, clock } = withClock(source, comments);
    for (let s = 0; s < 120; s += 5) {
      clock.t = NOW + s * 1000;
      await store.refresh();
    }
    assert.ok(reads <= 2, `24 ticks over 120 s read bd comments ${reads} times`);
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-stale')!.currentPhase?.label, 'scope', 'the cached phase still shows');
  });

  test('bw-rxfv: a new phase comment on a backed-off bead reaches the card within the backoff cap, and resets the cadence', async () => {
    const source = new FakeSource();
    source.issues = [bead('bw-stale', { status: 'in_progress', labels: ['dispatch-running'] })];
    let phase = 'scope';
    const comments = async (): Promise<BeadComment[]> => [{ text: formatEvent({ kind: 'phase', phase: phase as 'scope' }, new Date(NOW).toISOString()) }];
    const { store, clock } = withClock(source, comments);
    for (let s = 0; s < 300; s += 5) {
      clock.t = NOW + s * 1000;
      await store.refresh();
    }
    phase = 'red';
    clock.t += 60000;
    await store.refresh();
    assert.strictEqual(store.model!.items.find((i) => i.id === 'bw-stale')!.currentPhase?.label, 'red');
  });

  test('bw-szyr.3: a bead with a live session is read when its comment count moves, not on every tick', async () => {
    const source = new FakeSource();
    const running = (commentCount: number) => bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'], commentCount });
    source.issues = [running(0)];
    const sessions = new FakeSessions();
    sessions.live = ['bw-run'];
    let reads = 0;
    const { store, clock } = withClock(source, async () => (reads++, []), sessions);
    for (let s = 0; s < 60; s += 5) {
      clock.t = NOW + s * 1000;
      if (s === 30) {
        source.issues = [running(1)]; // a phase report landed
      }
      await store.refresh();
    }
    assert.strictEqual(reads, 2, 'one read to start, one when the count moved; the other ten ticks cost nothing');
  });

  const running12 = (count: (i: number) => number) =>
    Array.from({ length: 12 }, (_, i) => bead(`bw-r${i}`, { status: 'in_progress', labels: ['dispatch-running'], commentCount: count(i) }));

  test('bd spawn budget (bw-szyr.3): 12 running beads and nothing changing read comments at most 12 times a minute over five minutes', async () => {
    const source = new FakeSource();
    source.issues = running12(() => 3);
    const sessions = new FakeSessions();
    sessions.live = source.issues.map((i) => i.id);
    let spawns = 0;
    const { store, clock } = withClock(source, async () => (spawns++, []), sessions);
    for (let s = 0; s < 300; s += 5) {
      clock.t = NOW + s * 1000;
      await store.refresh();
    }
    assert.ok(spawns <= 12 * 5, `${spawns} bd comments spawns in five minutes (today: 12 beads x 60 ticks = 720)`);
  });

  test('bd spawn budget (bw-szyr.3): one bead\'s new comment costs one read for that bead alone, on the next tick', async () => {
    const source = new FakeSource();
    source.issues = running12(() => 3);
    const read: string[] = [];
    const { store, clock } = withClock(source, async (id) => (read.push(id), []));
    await store.refresh();
    read.length = 0;
    source.issues = running12((i) => (i === 4 ? 4 : 3));
    clock.t = NOW + 5000;
    await store.refresh();
    assert.deepStrictEqual(read, ['bw-r4']);
  });

  /** A store on fake time: its scheduled callbacks run only when `advance` reaches them, and `claude` is the sessions it sees. */
  const onFakeTime = () => {
    const source = new FakeSource();
    source.issues = [bead('bw-ask', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: 'sess-1' }, commentCount: 0 })];
    const claude = new FakeClaude();
    claude.list = [{ pid: 1, sessionId: 'sess-1', cwd: 'Z:/nowhere', status: 'busy' }];
    const clock = { t: NOW };
    const timers: { at: number; fn: () => void; disposed: boolean }[] = [];
    const schedule = (fn: () => void, ms: number) => {
      const t = { at: clock.t + ms, fn, disposed: false };
      timers.push(t);
      return { dispose: () => void (t.disposed = true) };
    };
    const store = new DispatchStore(source, new FakeSessions(), () => PREFS, () => clock.t, claude, undefined, schedule, undefined, undefined, undefined, undefined, undefined, undefined, undefined, async () => []);
    const advance = async (ms: number) => {
      clock.t += ms;
      for (const t of timers.filter((x) => !x.disposed && x.at <= clock.t)) {
        t.disposed = true;
        t.fn();
      }
      await new Promise((r) => setTimeout(r, 10));
    };
    const asking = () => store.model?.needsYou.some((n) => n.id === 'bw-ask' && n.kind === 'session-waiting') ?? false;
    return { store, claude, advance, asking };
  };

  test('needs-you latency (bw-szyr.3): a session that stops on a question is in Needs You as soon as Claude reports it', async () => {
    const { store, claude, asking } = onFakeTime();
    await store.refresh();
    assert.strictEqual(asking(), false);
    claude.list = [{ pid: 1, sessionId: 'sess-1', cwd: 'Z:/nowhere', status: 'waiting' }];
    claude.fire();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(asking(), true, 'no timer needed: the session change itself re-derives');
  });

  test('needs-you latency (bw-szyr.3): a question whose session change was missed is still in Needs You within 5 s, on the event timer alone', async () => {
    const { store, claude, advance, asking } = onFakeTime();
    await store.refresh();
    claude.list = [{ pid: 1, sessionId: 'sess-1', cwd: 'Z:/nowhere', status: 'waiting' }]; // no change event
    await advance(4900);
    assert.strictEqual(asking(), false, 'nothing re-derived yet');
    await advance(200);
    assert.strictEqual(asking(), true, 'the 5 s timer re-derived without any comments read being due');
  });

  test('no comments reader at all: no item ever carries a currentPhase, same as before this bead', async () => {
    const { store } = make();
    await store.refresh();
    assert.ok(store.model!.items.every((i) => i.currentPhase === undefined));
  });
});

suite('DispatchStore: a Start that queues the bead (bw-wmuy)', () => {
  test('a pending Start on a bead the store now shows queued resolves, shows the bead once, and never adds dispatch-running beside dispatch-queued', async () => {
    const { source, store } = make();
    const pending = new PendingActions();
    store.attachPending(pending);
    source.issues = [bead('bw-q', { status: 'open', labels: [] })];
    await store.refresh();
    pending.start('bw-q', 'sling');
    // The Start queued the bead (waiting on a blocker): the store now reads dispatch-queued, never dispatch-running.
    source.issues = [bead('bw-q', { status: 'open', labels: ['dispatch-queued'] })];
    await store.refresh();
    const item = store.model!.items.find((i) => i.id === 'bw-q')!;
    assert.strictEqual(item.state, 'queued', 'shown as queued, not as a Start the overlay made look running');
    assert.notStrictEqual(item.starting, true);
    assert.strictEqual(store.observedState('bw-q', 'sling'), 'queued');
    pending.resolveAgainst((id, action) => store.observedState(id, action));
    assert.strictEqual(pending.has('bw-q'), false, 'the mark resolves: the Start did its work');
    assert.strictEqual(store.model!.items.filter((i) => i.id === 'bw-q').length, 1);
  });
});
