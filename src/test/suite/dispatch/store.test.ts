import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { CapacityReading } from '../../../dispatch/capacity';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { ClaudeSession } from '../../../dispatch/claudeSessions';
import { DispatchStore } from '../../../dispatch/store';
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

function make(over: { prefs?: () => DispatchPrefs } = {}) {
  const source = new FakeSource();
  const sessions = new FakeSessions();
  const claude = new FakeClaude();
  const store = new DispatchStore(source, sessions, over.prefs ?? (() => PREFS), () => NOW, claude);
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

  test('a slow older read never overwrites a newer one', async () => {
    const { source, store } = make();
    source.hold = true;
    source.issues = [bead('bw-old')];
    const first = store.refresh();
    source.issues = [bead('bw-newer')];
    const second = store.refresh();
    source.gets[1]();
    await second;
    source.gets[0]();
    await first;
    assert.deepStrictEqual(store.model!.items.map((i) => i.id), ['bw-newer']);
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

  test('focusEpic shares one focused epic id and fires only when it changes', async () => {
    const { store, changes } = make();
    store.focusEpic('bw-e1');
    store.focusEpic('bw-e1');
    assert.strictEqual(store.focusEpicId, 'bw-e1');
    assert.strictEqual(changes(), 1);
    store.focusEpic(undefined);
    assert.strictEqual(store.focusEpicId, undefined);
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
