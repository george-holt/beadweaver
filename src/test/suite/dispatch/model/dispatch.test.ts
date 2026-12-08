import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../../backend/types';
import { META_DISPATCH_BACKEND } from '../../../../backend/backendSelection';
import {
  ACTIVE_BEADS_NODE_LABEL,
  ACTIVE_BEADS_NODE_ORDER,
  ActiveBeadsNode,
  activeBeadsGroupsOf,
  activeBlockerOf,
  activeNodeOf,
  DEFAULT_RETRY_BUDGET,
  descriptionExcerpt,
  DispatchItem,
  DispatchModel,
  DispatchPrefs,
  DispatchSnapshot,
  deriveDispatch,
  HOLDABLE_STATES,
  SESSION_START_GRACE_MS,
  SESSION_STATES,
  SessionPresence,
  sessionPresenceOf,
  SidebarGroup,
  sidebarGroupOf,
  startGraceLeftMs,
  STATE_PRESENTATION,
  STATES,
  VISIBLE_GROUP_LABEL,
  waitingFor,
  VISIBLE_GROUP_ORDER,
  visibleGroupsOf,
  WAITING_REASON_PRESENTATION,
  WAITING_STATES,
  waitingOnYouReasonOf,
} from '../../../../dispatch/model/dispatch';
import { bead, blocks, DAY, LIVE_SESSIONS, NOW, syntheticIssues } from './fixture';

// Compiled to out/test/suite/dispatch/model; the fixture stays under src/ (tsc copies no JSON).
const FIXTURES = path.resolve(__dirname, '../../../../../src/test/fixtures');
const scenarioIssues = (): Issue[] => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'scenario-v3.issues.json'), 'utf8'));
interface ScenarioExpected {
  state: string;
  stalled: boolean;
  stale: boolean;
}
const scenarioExpected = (): Record<string, ScenarioExpected> => JSON.parse(fs.readFileSync(path.join(FIXTURES, 'scenario-v3.expected.json'), 'utf8'));

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: ['needs-design', 'needs-decision'], staleAfterDays: 5 };
const snap = (over: Partial<DispatchSnapshot> = {}): DispatchSnapshot => ({
  issues: syntheticIssues(),
  liveSessions: LIVE_SESSIONS,
  now: NOW,
  ...over,
});
const item = (m: DispatchModel, id: string): DispatchItem => {
  const found = m.items.find((i) => i.id === id);
  assert.ok(found, `no item ${id}`);
  return found;
};

suite('deriveDispatch', () => {
  const model = deriveDispatch(snap(), PREFS);

  test('work items are open task/bug/feature/chore/spike beads; epics, milestones and closed beads are not', () => {
    const ids = model.items.map((i) => i.id);
    for (const absent of ['bw-e1', 'bw-e2', 'bw-dec', 'bw-done']) {
      assert.ok(!ids.includes(absent), absent);
    }
    assert.strictEqual(ids.length, 21);
    assert.ok(ids.includes('bw-spk'), 'a spike is a work item');
  });

  test('closedItems carries every closed work item with its own blocks deps, for the bead graph\'s done tiles', () => {
    const issues = [...syntheticIssues(), bead('bw-shut2', { status: 'closed', parent: 'bw-e1', dependencies: blocks('bw-done') })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const ids = m.closedItems.map((c) => c.id);
    assert.deepStrictEqual(ids, ['bw-done', 'bw-shut2']);
    assert.deepStrictEqual(m.closedItems.find((c) => c.id === 'bw-shut2'), {
      id: 'bw-shut2', title: 'T bw-shut2', issueType: 'task', epicId: 'bw-e1', blocks: ['bw-done'],
    });
    assert.strictEqual(m.closedItems.find((c) => c.id === 'bw-done')?.blocks.length, 0);
  });

  test('§4.1: every lifecycle × session state', () => {
    const states = Object.fromEntries(model.items.map((i) => [i.id, i.state]));
    assert.deepStrictEqual(states, {
      'bw-c1': 'waiting', 'bw-c2': 'waiting', 'bw-def': 'deferred', 'bw-draft': 'gated',
      'bw-fail': 'failed', 'bw-gate': 'gated', 'bw-input': 'needs-input', 'bw-kid': 'ready',
      'bw-lost': 'session-lost', 'bw-merge': 'awaiting-merge', 'bw-n1': 'ready', 'bw-noac': 'gated',
      'bw-out': 'outside', 'bw-r1': 'ready', 'bw-r2': 'ready', 'bw-run': 'in-session',
      'bw-spk': 'ready', 'bw-x1': 'ready', 'bw-x2': 'ready', 'bw-xblk': 'waiting', 'bw-yours': 'yours',
    });
  });

  test('only dispatch-running beads use a slot, whether or not the session is alive', () => {
    assert.deepStrictEqual(model.items.filter((i) => i.usesSlot).map((i) => i.id), ['bw-lost', 'bw-run']);
  });

  test('gates: deps, label (dispatch-*, gateLabels) and criteria, all reported, in that order', () => {
    const gates = (id: string) => item(model, id).gates.map((g) => `${g.gate}:${g.ok ? 'ok' : 'fail'}`);
    assert.deepStrictEqual(gates('bw-r1'), ['deps:ok', 'label:ok', 'criteria:ok']);
    assert.deepStrictEqual(gates('bw-xblk'), ['deps:fail', 'label:ok', 'criteria:ok']);
    assert.deepStrictEqual(gates('bw-draft'), ['deps:ok', 'label:fail', 'criteria:ok']);
    assert.deepStrictEqual(gates('bw-gate'), ['deps:ok', 'label:fail', 'criteria:ok']);
    assert.deepStrictEqual(gates('bw-noac'), ['deps:ok', 'label:ok', 'criteria:fail']);
    assert.deepStrictEqual(gates('bw-run'), [], 'a held bead has no gates');
    assert.strictEqual(item(model, 'bw-gate').gates[1].detail, 'carries the "needs-design" label');
    assert.strictEqual(item(model, 'bw-noac').firstFailedGate, 'criteria');
    assert.strictEqual(item(model, 'bw-r1').firstFailedGate, undefined);
  });

  test('a bead with several failing gates reports all, and the first in gate order', () => {
    const issues = [bead('bw-a'), bead('bw-b', { acceptanceCriteria: '', labels: ['needs-design'], dependencies: blocks('bw-a') })];
    const b = item(deriveDispatch(snap({ issues }), PREFS), 'bw-b');
    assert.deepStrictEqual(b.gates.filter((g) => !g.ok).map((g) => g.gate), ['deps', 'label', 'criteria']);
    assert.strictEqual(b.firstFailedGate, 'deps');
  });

  test('epic resolution follows parent through a spike; a bead outside any epic has none', () => {
    assert.strictEqual(item(model, 'bw-kid').epicId, 'bw-e2');
    assert.strictEqual(item(model, 'bw-r1').epicId, 'bw-e1');
    assert.strictEqual(item(model, 'bw-n1').epicId, undefined);
  });

  test('a parent-child dependency resolves an epic too, and the nearest epic wins', () => {
    const issues = [
      bead('bw-top', { issueType: 'epic' }),
      bead('bw-sub', { issueType: 'epic', parent: 'bw-top' }),
      bead('bw-t', { dependencies: [{ dependsOnId: 'bw-sub', type: 'parent-child' }] }),
    ];
    assert.strictEqual(item(deriveDispatch(snap({ issues }), PREFS), 'bw-t').epicId, 'bw-sub');
  });

  test('epic order is (epic bd priority, created_at, id); each epic carries its counts and capstone', () => {
    assert.deepStrictEqual(model.epics.map((e) => e.id), ['bw-e2', 'bw-e1']);
    assert.deepStrictEqual(model.epics.map((e) => e.order), [1, 2]);
    const e1 = model.epics[1];
    assert.deepStrictEqual(
      [e1.title, e1.capstone, e1.priority, e1.done, e1.eligible, e1.inFlight, e1.open],
      ['Alpha', 'First line.', 1, 1, 2, 7, 12],
    );
    const e2 = model.epics[0];
    assert.deepStrictEqual([e2.done, e2.eligible, e2.inFlight, e2.open], [0, 4, 0, 5]);
  });

  test('epic order breaks a priority tie by created_at, then id', () => {
    const issues = [
      bead('bw-eb', { issueType: 'epic', createdAt: '2026-10-01T00:00:00Z' }),
      bead('bw-ea', { issueType: 'epic', createdAt: '2026-10-01T00:00:00Z' }),
      bead('bw-ec', { issueType: 'epic', createdAt: '2026-09-01T00:00:00Z' }),
    ];
    assert.deepStrictEqual(deriveDispatch(snap({ issues }), PREFS).epics.map((e) => e.id), ['bw-ec', 'bw-ea', 'bw-eb']);
  });

  test('rank, epic-first: epic order, then effective priority, then unblocks, age, id', () => {
    assert.deepStrictEqual(model.order.epic, ['bw-x1', 'bw-spk', 'bw-kid', 'bw-x2', 'bw-r2', 'bw-r1', 'bw-n1']);
  });

  test('rank, priority-first: effective priority, then epic order, then unblocks, age, id', () => {
    assert.deepStrictEqual(model.order.priority, ['bw-r2', 'bw-n1', 'bw-x1', 'bw-spk', 'bw-r1', 'bw-kid', 'bw-x2']);
  });

  test('each ready item carries its rank in both modes; others have none; `queue` is the active mode', () => {
    assert.deepStrictEqual(item(model, 'bw-r2').rank, { epic: 5, priority: 1 });
    assert.strictEqual(item(model, 'bw-xblk').rank, undefined);
    assert.deepStrictEqual(model.queue, model.order.epic);
    assert.deepStrictEqual(deriveDispatch(snap(), { ...PREFS, rankMode: 'priority' }).queue, model.order.priority);
  });

  test('effective priority and its source: a cross-epic blocker lends its urgency; own priority has no source', () => {
    const r2 = item(model, 'bw-r2');
    assert.deepStrictEqual([r2.priority, r2.effectivePriority, r2.priorityFrom], [3, 0, 'bw-xblk']);
    const x1 = item(model, 'bw-x1');
    assert.deepStrictEqual([x1.effectivePriority, x1.priorityFrom], [1, undefined]);
  });

  test('graph fields: unmet, wait, tier, blocker and unblock counts; a cycle terminates', () => {
    const x = item(model, 'bw-xblk');
    assert.deepStrictEqual([x.unmet, x.wait, x.tier, x.blockerCount], [['bw-r2'], 1, 2, 1]);
    assert.deepStrictEqual([item(model, 'bw-r2').unblockCount, item(model, 'bw-r1').tier], [1, 1]);
    assert.deepStrictEqual([item(model, 'bw-r2').opens, item(model, 'bw-r2').advances], [['bw-xblk'], []]);
    assert.deepStrictEqual([item(model, 'bw-run').tier, item(model, 'bw-run').wait], [0, 0]);
    const c1 = item(model, 'bw-c1');
    assert.deepStrictEqual([c1.state, c1.unmet], ['waiting', ['bw-c2']]);
  });

  test('a held blocker puts its waiter at wait 1, tier 2', () => {
    const issues = [bead('bw-h', { status: 'in_progress', labels: ['dispatch-running'] }), bead('bw-w', { dependencies: blocks('bw-h') })];
    const w = item(deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS), 'bw-w');
    assert.deepStrictEqual([w.state, w.wait, w.tier], ['waiting', 1, 2]);
  });

  test('stale: a hatched held bead untouched for staleAfterDays; a recent one is not', () => {
    const stale = model.items.filter((i) => i.stale).map((i) => i.id);
    assert.deepStrictEqual(stale, ['bw-fail', 'bw-yours']);
  });

  test('ledger: counts per state, slots, free slots, needs-you and missing criteria', () => {
    assert.deepStrictEqual(model.ledger.byState, {
      'in-session': 1, 'session-lost': 1, 'runner-offline': 0, 'needs-input': 1, failed: 1, 'awaiting-merge': 1, yours: 1, outside: 1,
      queued: 0, retrying: 0, review: 0, verifying: 0, merging: 0, 'pr-open': 0, 'cleanup-pending': 0, parked: 0,
      deferred: 1, waiting: 3, gated: 3, ready: 7,
    });
    assert.deepStrictEqual(
      [model.ledger.cap, model.ledger.slotsUsed, model.ledger.free, model.ledger.needsYou, model.ledger.noCriteria],
      [4, 2, 2, 6, 1],
    );
  });

  test('free slots never go negative', () => {
    assert.strictEqual(deriveDispatch(snap(), { ...PREFS, cap: 1 }).ledger.free, 0);
  });

  test('ledger.pools is empty with no beadweaver.pools setting (today\'s behaviour, bw-hjrn.4)', () => {
    assert.deepStrictEqual(model.ledger.pools, []);
  });

  test('capacity is passed through from the snapshot unchanged (bw-hjrn.1); absent when the snapshot has none', () => {
    assert.strictEqual(model.capacity, undefined);
    const reading = { window: { utilization: 4, resetsAt: 'x' }, week: { utilization: 50, resetsAt: 'y' }, observedAt: 'z', sessionId: 'p' };
    assert.deepStrictEqual(deriveDispatch(snap({ capacity: reading }), PREFS).capacity, reading);
  });

  test('needs-you: session lost, failed, needs input, ready to merge, stale yours, gate-label; each bead once', () => {
    assert.deepStrictEqual(
      model.needsYou.map((n) => `${n.kind}:${n.id}`),
      ['session-lost:bw-lost', 'failed:bw-fail', 'needs-input:bw-input', 'awaiting-merge:bw-merge', 'stale:bw-yours', 'gate-label:bw-gate'],
    );
  });

  test('suggested batch: the top of the active order, as many as there are free slots', () => {
    assert.deepStrictEqual(model.batch, ['bw-x1', 'bw-spk']);
    assert.deepStrictEqual(deriveDispatch(snap(), { ...PREFS, rankMode: 'priority' }).batch, ['bw-r2', 'bw-n1']);
  });

  test('identical input gives identical output, whatever order the issues arrive in', () => {
    const forward = JSON.stringify(deriveDispatch(snap(), PREFS));
    assert.strictEqual(JSON.stringify(deriveDispatch(snap(), PREFS)), forward);
    assert.strictEqual(JSON.stringify(deriveDispatch(snap({ issues: syntheticIssues().reverse() }), PREFS)), forward);
  });

  test('does not mutate its input', () => {
    const issues = syntheticIssues();
    const before = JSON.stringify(issues);
    deriveDispatch(snap({ issues }), PREFS);
    assert.strictEqual(JSON.stringify(issues), before);
  });

  test('an empty store derives an empty model', () => {
    const m = deriveDispatch(snap({ issues: [] }), PREFS);
    assert.deepStrictEqual([m.items, m.epics, m.queue, m.batch, m.needsYou], [[], [], [], [], []]);
    assert.strictEqual(m.ledger.free, 4);
  });

  test('a derivation over 50 ms logs a warning; a fast one does not', () => {
    const warnings: string[] = [];
    const tick = (steps: number[]) => () => steps.shift()!;
    deriveDispatch(snap(), PREFS, { clock: tick([0, 60]), warn: (m) => warnings.push(m) });
    assert.strictEqual(warnings.length, 1);
    assert.ok(/60 ?ms/.test(warnings[0]), warnings[0]);
    deriveDispatch(snap(), PREFS, { clock: tick([0, 10]), warn: (m) => warnings.push(m) });
    assert.strictEqual(warnings.length, 1);
  });
});

suite('waitingFor (bw-yjdk.5)', () => {
  const q = (waitReason: string | undefined, unmet: string[] = []) => ({ state: 'queued' as const, waitReason, unmet });

  test('sessions: a session slot, with the count when it is known', () => {
    assert.strictEqual(waitingFor(q('sessions'), { inUse: 3, max: 3 }), 'a session slot (3 of 3 in use)');
    assert.strictEqual(waitingFor(q(undefined)), 'a session slot');
  });

  test('blocked: names the blocker to land', () => {
    assert.strictEqual(waitingFor(q('blocked', ['bw-x', 'bw-z'])), 'bw-x to land');
  });

  test('pool: names the holder and its state; a holder waiting on the user says so', () => {
    assert.strictEqual(waitingFor(q('pool:plan-jbnb-1 held by bw-y (needs-input)')), 'pool plan-jbnb-1, held by bw-y (Needs the user)');
    assert.strictEqual(waitingFor(q('pool:plan-jbnb-1')), 'pool plan-jbnb-1');
  });

  test('budget window: the usage window and its reset time', () => {
    const at = new Date(2026, 10, 2, 14, 20);
    assert.strictEqual(waitingFor(q(`window:${at.toISOString()}`)), 'the usage window, resets 14:20');
  });

  test('any other state has no wait phrase', () => {
    assert.strictEqual(waitingFor({ state: 'in-session', waitReason: undefined, unmet: [] }), undefined);
  });
});

suite('deriveDispatch: working sessions', () => {
  test('an in-session bead is working only when its session is in workingSessions', () => {
    const idle = deriveDispatch(snap({}), PREFS);
    assert.strictEqual(item(idle, 'bw-run').working, false);
    const busy = deriveDispatch(snap({ workingSessions: new Set(['bw-run']) }), PREFS);
    assert.strictEqual(item(busy, 'bw-run').working, true);
  });

  test('a bead that is not in-session or retrying is never working, even if its id is listed', () => {
    const m = deriveDispatch(snap({ workingSessions: new Set(['bw-lost', 'bw-r1']) }), PREFS);
    assert.strictEqual(item(m, 'bw-lost').working, false);
    assert.strictEqual(item(m, 'bw-r1').working, false);
  });

  test('a retrying bead is working when its session is in workingSessions', () => {
    const issues = [bead('bw-retry', { status: 'in_progress', labels: ['dispatch-retrying'] })];
    const busy = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-retry']), workingSessions: new Set(['bw-retry']) }), PREFS);
    assert.strictEqual(item(busy, 'bw-retry').state, 'retrying');
    assert.strictEqual(item(busy, 'bw-retry').working, true);
  });

  test('a retrying bead with no live or no busy session is not working', () => {
    const issues = [bead('bw-retry', { status: 'in_progress', labels: ['dispatch-retrying'] })];
    const noLive = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(noLive, 'bw-retry').working, false);
    const liveNotBusy = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-retry']), workingSessions: new Set() }), PREFS);
    assert.strictEqual(item(liveNotBusy, 'bw-retry').working, false);
  });
});

suite('deriveDispatch: Attach needs a registered session terminal (bw-zfkb.5)', () => {
  test('an in-session bead has a terminal only when its id is in terminalSessions', () => {
    assert.strictEqual(item(deriveDispatch(snap({}), PREFS), 'bw-run').terminal, false);
    assert.strictEqual(item(deriveDispatch(snap({ terminalSessions: new Set(['bw-run']) }), PREFS), 'bw-run').terminal, true);
  });

  test('a bead that is not in-session never has a terminal, even if its id is listed', () => {
    const m = deriveDispatch(snap({ terminalSessions: new Set(['bw-lost', 'bw-r1']) }), PREFS);
    assert.strictEqual(item(m, 'bw-lost').terminal, false);
    assert.strictEqual(item(m, 'bw-r1').terminal, false);
  });
});

suite('deriveDispatch: Connect is disabled while the session is shown (bw-mzcx)', () => {
  test('a bead is sessionShown exactly when its id is in sessionShown', () => {
    const issues = [bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'] }), bead('bw-g', { status: 'in_progress', labels: ['dispatch-failed'] })];
    const m = deriveDispatch(snap({ issues, sessionShown: new Set(['bw-f']) }), PREFS);
    assert.strictEqual(item(m, 'bw-f').sessionShown, true);
    assert.strictEqual(item(m, 'bw-g').sessionShown, false);
    assert.strictEqual(item(deriveDispatch(snap({ issues }), PREFS), 'bw-f').sessionShown, false, 'absent means none');
  });
});

suite('deriveDispatch: stalled and merged-unverified in needsYou', () => {
  test('a live dispatch-running bead flagged by stalledIds is stalled and needs you', () => {
    const issues = [bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'] })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-s']), stalledIds: new Set(['bw-s']) }), PREFS);
    assert.strictEqual(item(m, 'bw-s').state, 'in-session');
    assert.strictEqual(item(m, 'bw-s').stalled, true);
    assert.deepStrictEqual(m.needsYou.map((n) => `${n.kind}:${n.id}`), ['stalled:bw-s']);
  });

  test('a dispatch-running bead not named in stalledIds is not stalled', () => {
    const issues = [bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'] })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-s']) }), PREFS);
    assert.strictEqual(item(m, 'bw-s').stalled, false);
    assert.deepStrictEqual(m.needsYou, []);
  });

  test('stalled never applies outside in-session: a session-lost bead named in stalledIds stays session-lost only', () => {
    const issues = [bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'] })];
    const m = deriveDispatch(snap({ issues, stalledIds: new Set(['bw-s']) }), PREFS);
    assert.strictEqual(item(m, 'bw-s').state, 'session-lost');
    assert.strictEqual(item(m, 'bw-s').stalled, false);
    assert.deepStrictEqual(m.needsYou.map((n) => `${n.kind}:${n.id}`), ['session-lost:bw-s']);
  });

  test('bw-nagq: a not-live dispatch-running bead with a verify already in flight reads as verifying, not session-lost, and never notifies', () => {
    const issues = [bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'] })];
    const m = deriveDispatch(snap({ issues, verifyInFlight: new Set(['bw-s']) }), PREFS);
    assert.strictEqual(item(m, 'bw-s').state, 'verifying');
    assert.deepStrictEqual(m.needsYou, []);
  });

  test('bw-nagq: verifyInFlight naming another bead does not spare this one -- it still reads session-lost', () => {
    const issues = [bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'] })];
    const m = deriveDispatch(snap({ issues, verifyInFlight: new Set(['bw-other']) }), PREFS);
    assert.strictEqual(item(m, 'bw-s').state, 'session-lost');
    assert.deepStrictEqual(m.needsYou.map((n) => `${n.kind}:${n.id}`), ['session-lost:bw-s']);
  });

  test('bw-nagq: a genuinely lost session (verifyInFlight absent) still reaches session-lost and still notifies', () => {
    const issues = [bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'] })];
    const m = deriveDispatch(snap({ issues }), PREFS);
    assert.strictEqual(item(m, 'bw-s').state, 'session-lost');
    assert.deepStrictEqual(m.needsYou.map((n) => `${n.kind}:${n.id}`), ['session-lost:bw-s']);
  });

  test('a held bead whose branch merged without verify is flagged merged-unverified, ahead of its own label state', () => {
    const issues = [bead('bw-m', { status: 'in_progress', labels: ['dispatch-human'], metadata: { merged_unverified: 'abc123' } })];
    const m = deriveDispatch(snap({ issues }), PREFS);
    assert.strictEqual(item(m, 'bw-m').mergedUnverified, true);
    assert.deepStrictEqual(m.needsYou.map((n) => `${n.kind}:${n.id}`), ['merged-unverified:bw-m']);
  });

  test('bw-wjdd: a bead the queue owns (submitted, verifying, ready to merge, merging) shows that state, not a stale merged_unverified', () => {
    const cases: [string, ActiveBeadsNode][] = [
      ['dispatch-submitted', 'verifying'],
      ['dispatch-verifying', 'verifying'],
      ['dispatch-needs-merge', 'readyToMerge'],
      ['dispatch-merging', 'merging'],
    ];
    for (const [label, node] of cases) {
      const issues = [bead('bw-q', { status: 'in_progress', labels: [label], metadata: { merged_unverified: '0a0f7456' } })];
      const m = deriveDispatch(snap({ issues }), PREFS);
      assert.strictEqual(item(m, 'bw-q').mergedUnverified, false, label);
      assert.strictEqual(activeNodeOf(item(m, 'bw-q')), node, label);
      assert.ok(!m.needsYou.some((n) => n.kind === 'merged-unverified'), label);
    }
  });

  test('a bead with no merged_unverified metadata is not flagged', () => {
    assert.strictEqual(item(deriveDispatch(snap(), PREFS), 'bw-yours').mergedUnverified, false);
  });
});

suite('deriveDispatch: manual claims and their session liveness (bw-vsnu)', () => {
  const manual = (id: string, over: Partial<Issue> = {}) => bead(id, { status: 'in_progress', labels: ['dispatch-human'], ...over });
  const takeover = (id: string, over: Partial<Issue> = {}) =>
    bead(id, { status: 'in_progress', labels: ['dispatch-human'], metadata: { dispatch_sling: '2026-10-01T00:00:00Z/r1', dispatch_session: 'd-1' }, ...over });

  test('a dispatch-human bead with no dispatch_sling/dispatch_session metadata is a manual claim; one with either is not', () => {
    const issues = [
      manual('bw-m1', { metadata: { claude_session_id: 'chat-1' } }),
      takeover('bw-t1'),
      bead('bw-t2', { status: 'in_progress', labels: ['dispatch-human'], metadata: { dispatch_sling: '2026-10-01T00:00:00Z/r1' } }),
      bead('bw-t3', { status: 'in_progress', labels: ['dispatch-human'], metadata: { dispatch_session: 'd-3' } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-m1').manualClaim, true);
    assert.strictEqual(item(m, 'bw-t1').manualClaim, false);
    assert.strictEqual(item(m, 'bw-t2').manualClaim, false);
    assert.strictEqual(item(m, 'bw-t3').manualClaim, false);
  });

  test('manualClaim is always false outside the yours state', () => {
    const m = deriveDispatch(snap(), PREFS);
    assert.strictEqual(item(m, 'bw-run').manualClaim, false);
    assert.strictEqual(item(m, 'bw-r1').manualClaim, false);
  });

  test('sessionDead is true only for a manual claim whose id is not in liveSessions; a takeover is never flagged by it', () => {
    const issues = [
      manual('bw-live', { metadata: { claude_session_id: 'chat-live' } }),
      manual('bw-dead', { metadata: { claude_session_id: 'chat-dead' } }),
      takeover('bw-t1'),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-live']) }), PREFS);
    assert.strictEqual(item(m, 'bw-live').sessionDead, false);
    assert.strictEqual(item(m, 'bw-dead').sessionDead, true);
    assert.strictEqual(item(m, 'bw-t1').sessionDead, false, 'a takeover is tracked by its dispatcher session, not this flag');
  });

  test('a manual claim with a dead session is Act-now (needs you), ahead of plain staleness', () => {
    const issues = [manual('bw-dead', { updatedAt: new Date(NOW).toISOString(), metadata: { claude_session_id: 'chat-dead' } })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    const i = item(m, 'bw-dead');
    assert.strictEqual(i.sessionDead, true);
    assert.strictEqual(i.stale, false, 'untouched for 0 days: not stale by the day threshold');
    assert.deepStrictEqual([i.attention, i.group], ['act', 'you']);
    assert.deepStrictEqual(m.needsYou.map((n) => `${n.kind}:${n.id}`), ['session-dead:bw-dead']);
  });

  test('neverClaimed distinguishes a genuinely dead claim from Take over on a never-claimed manual-submit bead (bw-seub)', () => {
    const issues = [
      manual('bw-dead', { metadata: { claude_session_id: 'chat-dead' } }),
      manual('bw-takeover-only'),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-dead').sessionDead, true);
    assert.strictEqual(item(m, 'bw-dead').neverClaimed, false, 'claude_session_id was stamped: a real claim that died');
    assert.strictEqual(item(m, 'bw-takeover-only').sessionDead, true);
    assert.strictEqual(item(m, 'bw-takeover-only').neverClaimed, true, 'no claude_session_id was ever stamped: nothing actually took it over');
  });

  test('neverClaimed is always false outside sessionDead', () => {
    const m = deriveDispatch(snap(), PREFS);
    assert.strictEqual(item(m, 'bw-run').neverClaimed, false);
    assert.strictEqual(item(m, 'bw-r1').neverClaimed, false);
  });

  test('a manual claim with a live session is a quiet Yours, same as a fresh takeover', () => {
    const issues = [manual('bw-live', { metadata: { claude_session_id: 'chat-live' } })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-live']) }), PREFS);
    const i = item(m, 'bw-live');
    assert.deepStrictEqual([i.attention, i.group], ['glance', 'yours']);
    assert.deepStrictEqual(m.needsYou, []);
  });
});

suite('deriveDispatch: v2 lifecycle states (bw-dafz)', () => {
  const held = (id: string, label: string, over = {}) => bead(id, { status: 'in_progress', labels: [label], parent: 'bw-e1', ...over });
  const issues = () => [
    bead('bw-e1', { issueType: 'epic' }),
    held('bw-q', 'dispatch-queued'),
    held('bw-rt', 'dispatch-retrying'),
    held('bw-vf', 'dispatch-verifying', { parent: undefined }),
    held('bw-mg', 'dispatch-merging'),
    held('bw-sub', 'dispatch-submitted'),
    held('bw-run', 'dispatch-running'),
    bead('bw-cl', { status: 'closed', labels: ['dispatch-cleanup-pending'], parent: 'bw-e1' }),
    bead('bw-closed', { status: 'closed', parent: 'bw-e1' }),
  ];
  const m = deriveDispatch(snap({ issues: issues(), liveSessions: new Set(['bw-run']) }), PREFS);

  test('each new label gives its state; no label on a closed bead gives none', () => {
    const states = Object.fromEntries(m.items.map((i) => [i.id, i.state]));
    assert.deepStrictEqual(states, {
      'bw-q': 'queued', 'bw-rt': 'retrying', 'bw-vf': 'verifying', 'bw-mg': 'merging', 'bw-sub': 'verifying', 'bw-run': 'in-session', 'bw-cl': 'cleanup-pending',
    });
  });

  test('only running sessions use a slot: retrying does, queued, merging and submitted do not', () => {
    assert.deepStrictEqual(m.items.filter((i) => i.usesSlot).map((i) => i.id), ['bw-rt', 'bw-run']);
    assert.strictEqual(m.ledger.slotsUsed, 2);
  });

  test('queued, retrying, merging and submitted are the system\'s: not in the queue and not needs-you; cleanup-pending needs you', () => {
    assert.deepStrictEqual(m.queue, []);
    assert.deepStrictEqual(m.needsYou, [{ id: 'bw-cl', kind: 'cleanup-pending' }]);
  });

  test('a cleanup-pending bead is not an open item of its epic but still counts as done', () => {
    const epic = m.epics.find((e) => e.id === 'bw-e1')!;
    assert.strictEqual(epic.open, 5);
    assert.strictEqual(epic.inFlight, 5);
    assert.strictEqual(epic.done, 2);
  });

  test('the cleanup-pending label on a bead that is not closed makes no state of its own: it is a dispatch-* label, so the bead is gated', () => {
    const odd = deriveDispatch(snap({ issues: [bead('bw-x', { labels: ['dispatch-cleanup-pending'] })], liveSessions: new Set() }), PREFS);
    assert.strictEqual(odd.items[0].state, 'gated');
  });
});

suite('a bead whose bd status is blocked (bw-hfze.10)', () => {
  test('with criteria and no unmet deps it is gated with the Decision needed word, not ready', () => {
    const m = deriveDispatch(snap({ issues: [bead('bw-x', { status: 'blocked' })], liveSessions: new Set() }), PREFS);
    const x = m.items[0];
    assert.strictEqual(x.state, 'gated');
    assert.deepStrictEqual(x.gates.find((g) => !g.ok), { gate: 'label', ok: false, detail: 'Decision needed: bd status is blocked' });
  });

  test('with an unmet dependency it still waits on it', () => {
    const issues = [bead('bw-dep'), bead('bw-y', { status: 'blocked', dependencies: [{ dependsOnId: 'bw-dep', type: 'blocks' }] })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(m.items.find((i) => i.id === 'bw-y')!.state, 'waiting');
  });
});

suite('sidebarGroupOf and sessionPresenceOf (docs/decisions.md §4.12, bw-fvas; implemented here, bw-xuxj)', () => {
  const held = (id: string, label: string, over: Partial<Issue> = {}) => bead(id, { status: 'in_progress', labels: [label], parent: 'bw-e1', ...over });
  const issues = [
    ...syntheticIssues(),
    held('bw-q', 'dispatch-queued'),
    held('bw-rt', 'dispatch-retrying'),
    held('bw-vf', 'dispatch-verifying', { parent: undefined }),
    held('bw-mg', 'dispatch-merging'),
    held('bw-sub', 'dispatch-submitted'),
    bead('bw-cl', { status: 'closed', labels: ['dispatch-cleanup-pending'] }),
    bead('bw-city', { status: 'in_progress', metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.routed_to': 'agent-1' } }),
    // A taken-over `yours` bead that is not stale (unlike the fixture's own bw-yours): base group, not the override.
    held('bw-yours2', 'dispatch-human', { metadata: { dispatch_sling: '2026-10-01T00:00:00Z/r1', dispatch_session: 'd-yours2' } }),
  ];
  const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, unreachableBackends: new Set(['gasCity']), now: NOW }, PREFS);
  const byId = new Map(m.items.map((i) => [i.id, i]));

  /** AC1: a unit test per state asserts its sidebar group, and its session badge, pinned on
   * docs/decisions.md's §4.12 "Proposed sidebar grouping" table. */
  const EXPECTED: Record<string, { group: SidebarGroup; session: SessionPresence }> = {
    'bw-run': { group: 'active', session: 'live' }, // in-session
    'bw-rt': { group: 'active', session: 'live' }, // retrying, not dead
    'bw-vf': { group: 'active', session: 'ended' }, // verifying: the agent's own session already exited
    'bw-mg': { group: 'active', session: 'none' }, // merging: no agent session involved
    'bw-q': { group: 'queued', session: 'none' }, // queued
    'bw-sub': { group: 'active', session: 'ended' }, // legacy dispatch-submitted reads as Verifying until migrated (bw-eptd.6)
    // bw-yours is the fixture's stale example (10 days old, staleAfterDays 5): since bw-hbeg staleness is a
    // heuristic and no longer moves a taken-over `yours` bead into Needs you -- its base group stands.
    'bw-yours': { group: 'yours', session: 'live' },
    'bw-yours2': { group: 'yours', session: 'live' }, // yours, taken over, not stale: the base group
    'bw-out': { group: 'yours', session: 'none' }, // outside
    'bw-r1': { group: 'ready', session: 'none' }, // ready
    'bw-xblk': { group: 'blocked', session: 'none' }, // waiting
    'bw-def': { group: 'blocked', session: 'none' }, // deferred
    'bw-draft': { group: 'needsPlanning', session: 'none' },
    'bw-gate': { group: 'needsPlanning', session: 'none' }, // gated
    'bw-lost': { group: 'needsYou', session: 'ended' }, // session-lost
    'bw-input': { group: 'needsYou', session: 'ended' }, // needs-input
    'bw-fail': { group: 'needsYou', session: 'ended' }, // failed
    'bw-merge': { group: 'needsYou', session: 'ended' }, // awaiting-merge
    'bw-cl': { group: 'needsYou', session: 'none' }, // cleanup-pending
    'bw-city': { group: 'needsYou', session: 'unknown' }, // runner-offline: backend unreachable
  };

  for (const [id, exp] of Object.entries(EXPECTED)) {
    test(`${id} (${byId.get(id)?.state}): sidebar group "${exp.group}", session "${exp.session}"`, () => {
      const found = byId.get(id)!;
      assert.strictEqual(sidebarGroupOf(found), exp.group, `${id} group`);
      assert.strictEqual(sessionPresenceOf(found), exp.session, `${id} session`);
    });
  }

  test('every item lands in exactly one of the seven sidebar groups', () => {
    const GROUPS: readonly SidebarGroup[] = ['active', 'needsYou', 'queued', 'yours', 'ready', 'blocked', 'needsPlanning'];
    for (const i of m.items) {
      assert.ok(GROUPS.includes(sidebarGroupOf(i)), `${i.id}: ${sidebarGroupOf(i)}`);
    }
  });

  test('AC2: a bead walking queued -> in session -> submitted -> verifying -> awaiting-merge -> merging is in exactly one sidebar group at every step, never without one', () => {
    const groupAt = (label: string, live: boolean): SidebarGroup => {
      const walked = deriveDispatch({ issues: [bead('bw-walk', { status: 'in_progress', labels: [label] })], liveSessions: live ? new Set(['bw-walk']) : new Set(), now: NOW }, PREFS);
      return sidebarGroupOf(walked.items.find((i) => i.id === 'bw-walk')!);
    };
    assert.deepStrictEqual(
      ['dispatch-queued', 'dispatch-running', 'dispatch-submitted', 'dispatch-verifying', 'dispatch-needs-merge', 'dispatch-merging'].map((label) => groupAt(label, label === 'dispatch-running')),
      ['queued', 'active', 'active', 'active', 'needsYou', 'active'], // legacy submitted reads as Verifying (bw-eptd.6)
    );
  });
});

suite('dispatch-parked (bw-eptd.9 AC4): the word a view shows for a bead parked until main changes', () => {
  const parked = () =>
    deriveDispatch({ issues: [bead('bw-park', { status: 'in_progress', labels: ['dispatch-parked'], metadata: { parked_on: 'sha1' } })], liveSessions: new Set(), now: NOW }, PREFS)
      .items.find((i) => i.id === 'bw-park')!;

  test('a dispatch-parked bead derives state "parked", shown as the word "Merging"', () => {
    const item = parked();
    assert.strictEqual(item.state, 'parked');
    assert.strictEqual(STATE_PRESENTATION[item.state].word, 'Merging');
  });

  test('held (counts as in-flight for its epic), but needs no human: system, not you', () => {
    const item = parked();
    assert.strictEqual(item.group, 'system');
    assert.strictEqual(item.attention, 'glance');
  });
});

suite('activeNodeOf (docs/decisions.md §4.12, bw-nzzt.1, superseding bw-fvas\'s sidebar grouping)', () => {
  const held = (id: string, label: string, over: Partial<Issue> = {}) => bead(id, { status: 'in_progress', labels: [label], parent: 'bw-e1', ...over });
  const issues = [
    ...syntheticIssues(),
    held('bw-q', 'dispatch-queued'),
    held('bw-rt', 'dispatch-retrying'),
    held('bw-vf', 'dispatch-verifying', { parent: undefined }),
    held('bw-mg', 'dispatch-merging'),
    held('bw-sub', 'dispatch-submitted'),
    bead('bw-cl', { status: 'closed', labels: ['dispatch-cleanup-pending'] }),
    bead('bw-city', { status: 'in_progress', metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.routed_to': 'agent-1' } }),
    // A taken-over `yours` bead that is not stale (unlike the fixture's own bw-yours): resolves to Working, not Needs you.
    held('bw-yours2', 'dispatch-human', { metadata: { dispatch_sling: '2026-10-01T00:00:00Z/r1', dispatch_session: 'd-yours2' } }),
  ];
  const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, unreachableBackends: new Set(['gasCity']), now: NOW }, PREFS);
  const byId = new Map(m.items.map((i) => [i.id, i]));

  /** AC1: a unit test per DispatchState and per override asserts its Active Beads node or none. */
  const EXPECTED: Record<string, ActiveBeadsNode | undefined> = {
    'bw-run': 'working', // in-session, not stalled
    'bw-rt': 'working', // retrying, not dead
    'bw-vf': 'verifying', // verifying
    'bw-mg': 'merging', // merging
    'bw-q': 'queued', // queued, not stale
    'bw-sub': 'verifying', // submitted joins Verifying now (bw-nzzt.1), not Queued
    'bw-yours': 'working', // yours + stale: a heuristic, Working since bw-hbeg
    'bw-yours2': 'working', // yours, taken over, not stale: the base node
    'bw-out': 'working', // outside
    'bw-r1': undefined, // ready: no Active Beads node
    'bw-xblk': undefined, // waiting: activeNodeOf never resolves it (activeBlockerOf does, below)
    'bw-def': undefined, // deferred
    'bw-draft': undefined, // draft
    'bw-gate': undefined, // gated
    'bw-lost': 'needsYou', // session-lost
    'bw-input': 'needsYou', // needs-input
    'bw-fail': 'needsYou', // failed
    'bw-merge': 'readyToMerge', // awaiting-merge leaves Needs you for its own node
    'bw-cl': 'needsYou', // cleanup-pending
    'bw-city': 'needsYou', // runner-offline: backend unreachable
  };

  for (const [id, exp] of Object.entries(EXPECTED)) {
    test(`activeNodeOf ${id} (${byId.get(id)?.state}) resolves to ${exp ?? 'none'}`, () => {
      assert.strictEqual(activeNodeOf(byId.get(id)!), exp);
    });
  }

  test('activeNodeOf: an override never throws, and never contradicts ACTIVE_BEADS_NODE_ORDER', () => {
    for (const i of m.items) {
      const node = activeNodeOf(i);
      assert.ok(node === undefined || ACTIVE_BEADS_NODE_ORDER.includes(node), `${i.id}: ${node}`);
    }
  });

  test("AC3: a bead walking queued -> in-session -> submitted -> verifying -> awaiting-merge -> merging yields Queued, Working, Verifying, Verifying, Ready to merge, Merging", () => {
    const nodeAt = (label: string, live: boolean): ActiveBeadsNode | undefined => {
      const walked = deriveDispatch({ issues: [bead('bw-walk', { status: 'in_progress', labels: [label] })], liveSessions: live ? new Set(['bw-walk']) : new Set(), now: NOW }, PREFS);
      return activeNodeOf(walked.items.find((i) => i.id === 'bw-walk')!);
    };
    const nodes = ['dispatch-queued', 'dispatch-running', 'dispatch-submitted', 'dispatch-verifying', 'dispatch-needs-merge', 'dispatch-merging']
      .map((label) => nodeAt(label, label === 'dispatch-running'));
    assert.deepStrictEqual(nodes.map((n) => ACTIVE_BEADS_NODE_LABEL[n!]), ['Queued', 'Working', 'Verifying', 'Verifying', 'Ready to merge', 'Merging']);
  });
});

suite('activeBlockerOf and activeBeadsGroupsOf (AC2, AC7): a waiting bead is Blocked iff an open blocker is itself in an Active Beads node', () => {
  const issues = [
    ...syntheticIssues(),
    bead('bw-waitActive', { parent: 'bw-e1', dependencies: blocks('bw-run') }), // bw-run is in-session: active
    bead('bw-waitIdle', { parent: 'bw-e1', dependencies: blocks('bw-r1') }), // bw-r1 is ready: not active
  ];
  const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
  const activeNodes = new Map(m.items.map((i) => [i.id, activeNodeOf(i)]));
  const blockerOf = (id: string) => activeBlockerOf(m.items.find((i) => i.id === id)!, activeNodes);

  test('AC2: a waiting bead blocked by an active (in-session) bead is Blocked, naming that blocker', () => {
    assert.strictEqual(blockerOf('bw-waitActive'), 'bw-run');
  });

  test('AC2: a waiting bead blocked only by a ready (non-active) bead is not Blocked', () => {
    assert.strictEqual(blockerOf('bw-waitIdle'), undefined);
  });

  test('AC2: a non-waiting bead is never Blocked, regardless of its own unmet field', () => {
    assert.strictEqual(blockerOf('bw-r1'), undefined);
  });

  test('AC7: node order is Blocked, Queued, Working, Verifying, Needs you, Ready to merge, Merging', () => {
    assert.deepStrictEqual(ACTIVE_BEADS_NODE_ORDER, ['blocked', 'queued', 'working', 'verifying', 'needsYou', 'readyToMerge', 'merging']);
  });

  test('AC7: activeBeadsGroupsOf follows that order and omits empty nodes', () => {
    const groups = activeBeadsGroupsOf(m.items);
    const nodes = groups.map((g) => g.node);
    assert.deepStrictEqual(nodes, nodes.filter((n) => ACTIVE_BEADS_NODE_ORDER.includes(n)).sort((a, b) => ACTIVE_BEADS_NODE_ORDER.indexOf(a) - ACTIVE_BEADS_NODE_ORDER.indexOf(b)));
    assert.ok(groups.every((g) => g.ids.length > 0), 'no empty node is ever reported');
    assert.ok(groups.find((g) => g.node === 'blocked')!.ids.includes('bw-waitActive'));
    assert.ok(!groups.find((g) => g.node === 'blocked')?.ids.includes('bw-waitIdle'));
  });
});

suite('a bead with two dispatch-* labels (bw-rdcs.17)', () => {
  const two = deriveDispatch(
    snap({
      issues: [
        bead('bw-two', { status: 'in_progress', labels: ['dispatch-retrying', 'dispatch-failed'] }),
        bead('bw-one', { status: 'in_progress', labels: ['dispatch-failed'] }),
      ],
      liveSessions: new Set(),
    }),
    PREFS,
  );

  test('the model still picks one state, deterministically, and flags the conflict', () => {
    assert.strictEqual(item(two, 'bw-two').state, 'failed');
    assert.deepStrictEqual(item(two, 'bw-two').labelConflict, ['dispatch-failed', 'dispatch-retrying']);
  });

  test('a bead with one dispatch-* label is not flagged', () => {
    assert.strictEqual(item(two, 'bw-one').labelConflict, undefined);
  });
});

suite('dispatch-queued: wait reason, age and Needs You past waitAlertMinutes (bw-hjrn.3)', () => {
  const queuedSince = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
  const queued = (id: string, minutesAgo: number, reason = 'sessions') =>
    bead(id, { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: reason, dispatch_sling: queuedSince(minutesAgo) } });

  test('carries waitReason and queuedAt; queueStale is false under the default 120-minute alert and it is not in Needs You', () => {
    const m = deriveDispatch(snap({ issues: [queued('bw-q', 10)] }), PREFS);
    const i = item(m, 'bw-q');
    assert.strictEqual(i.waitReason, 'sessions');
    assert.strictEqual(i.queuedAt, queuedSince(10));
    assert.strictEqual(i.queueStale, false);
    assert.strictEqual(i.attention, 'glance');
    assert.strictEqual(i.group, 'queue');
    assert.deepStrictEqual(m.needsYou, []);
  });

  // bw-hbeg: still a queue-stale entry (notifications read it), but a heuristic: it stays glance/queue, Working in Active Beads.
  test('past the default 120 minutes, it is queueStale with a queue-stale entry, but stays glance/queue', () => {
    const m = deriveDispatch(snap({ issues: [queued('bw-q', 150)] }), PREFS);
    const i = item(m, 'bw-q');
    assert.strictEqual(i.queueStale, true);
    assert.strictEqual(i.attention, 'glance');
    assert.strictEqual(i.group, 'queue');
    assert.deepStrictEqual(m.needsYou, [{ id: 'bw-q', kind: 'queue-stale' }]);
  });

  test('respects an explicit waitAlertMinutes, shorter or longer than the default', () => {
    const short = deriveDispatch(snap({ issues: [queued('bw-q', 10)] }), { ...PREFS, waitAlertMinutes: 5 });
    assert.strictEqual(item(short, 'bw-q').queueStale, true);
    const long = deriveDispatch(snap({ issues: [queued('bw-q', 150)] }), { ...PREFS, waitAlertMinutes: 180 });
    assert.strictEqual(item(long, 'bw-q').queueStale, false);
  });

  test('a queued bead with no dispatch_sling has no queuedAt and is never queueStale', () => {
    const m = deriveDispatch(snap({ issues: [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: 'sessions' } })] }), PREFS);
    const i = item(m, 'bw-q');
    assert.strictEqual(i.queuedAt, undefined);
    assert.strictEqual(i.queueStale, false);
  });

  test('waitReason and queueStale are unset/false for any other state', () => {
    const m = deriveDispatch(snap(), PREFS);
    for (const i of m.items) {
      if (i.state !== 'queued') {
        assert.strictEqual(i.waitReason, undefined, i.id);
        assert.strictEqual(i.queueStale, false, i.id);
      }
    }
  });
});

suite('attention, group and depth (rev-4 §1-2, bw-vczt.2): pinned on the dispatch-views-rev4 scenario', () => {
  // "Now" = 2026-10-06T15:00 (README.md §Files); a 3-day stale window makes srch.1's 5-day-old takeover stale,
  // matching the scenario's own `stale: true` tag, without needing one.
  const SCENARIO_PREFS: DispatchPrefs = { rankMode: 'epic', cap: 30, gateLabels: ['needs-design', 'needs-decision'], staleAfterDays: 3 };
  const expected = scenarioExpected();
  const m = deriveDispatch(
    {
      issues: scenarioIssues(),
      liveSessions: new Set(['bw-acct.3', 'bw-rep.2']),
      workingSessions: new Set(['bw-acct.3']),
      stalledIds: new Set(['bw-rep.2']),
      now: Date.parse('2026-10-06T15:00:00Z'),
    },
    SCENARIO_PREFS,
  );
  const byId = new Map(m.items.map((i) => [i.id, i]));

  /** The scenario's own vocabulary (rev-3 brief) differs from `DispatchState` in exactly one name: a live session is "running" there, "in-session" here. */
  const SCENARIO_STATE: Record<string, string> = { running: 'in-session' };

  test("the model derives the same state the handoff scenario's own `state` field names, for every work item", () => {
    for (const [id, exp] of Object.entries(expected)) {
      if (exp.state === 'epic' || exp.state === 'closed') {
        continue; // not dispatch work items; §4's `open` filter excludes them the same way
      }
      const found = byId.get(id);
      assert.ok(found, `${id} missing from the model`);
      assert.strictEqual(found!.state, SCENARIO_STATE[exp.state] ?? exp.state, id);
    }
  });

  /** One representative bead per state the scenario carries, plus the stale/stalled overrides and both gate kinds. */
  const EXPECTED_ATTENTION_GROUP: Record<string, { attention: string; group: string }> = {
    'bw-acct.3': { attention: 'glance', group: 'system' }, // running, quiet
    'bw-acct.4': { attention: 'glance', group: 'system' }, // retrying
    'bw-acct.5': { attention: 'act', group: 'you' }, // needs-input
    'bw-acct.6': { attention: 'act', group: 'you' }, // awaiting-merge
    'bw-acct.7': { attention: 'glance', group: 'queue' }, // queued
    'bw-acct.8': { attention: 'ignore', group: 'ready' },
    'bw-acct.11': { attention: 'ignore', group: 'blocked' }, // waiting
    'bw-acct.14': { attention: 'ignore', group: 'plan' }, // gated: no criteria
    'bw-rep.2': { attention: 'glance', group: 'system' }, // running + stalled: a heuristic, no override since bw-hbeg
    'bw-rep.3': { attention: 'act', group: 'you' }, // failed
    'bw-rep.4': { attention: 'glance', group: 'system' }, // merging
    'bw-rep.5': { attention: 'act', group: 'you' }, // session-lost
    'bw-rep.6': { attention: 'glance', group: 'yours' }, // yours, not stale
    'bw-rep.18': { attention: 'ignore', group: 'plan' }, // gated: label
    'bw-rep.20': { attention: 'act', group: 'you' }, // cleanup-pending
    'bw-srch.1': { attention: 'act', group: 'you' }, // yours + stale -> override
    'bw-srch.2': { attention: 'glance', group: 'yours' }, // outside
    'bw-srch.17': { attention: 'ignore', group: 'plan' }, // leftover draft label: gated
    'bw-srch.18': { attention: 'ignore', group: 'blocked' }, // deferred
  };

  for (const [id, exp] of Object.entries(EXPECTED_ATTENTION_GROUP)) {
    test(`${id} (${expected[id].state}): attention "${exp.attention}", group "${exp.group}"`, () => {
      const found = byId.get(id)!;
      assert.deepStrictEqual({ attention: found.attention, group: found.group }, exp);
    });
  }

  test('every item has one of the three attentions and one of the seven groups; a state maps to exactly one group, except `in-session` and `yours` (the stalled/stale overrides split them)', () => {
    const ATTENTIONS = ['act', 'glance', 'ignore'];
    const GROUPS = ['you', 'system', 'queue', 'yours', 'ready', 'blocked', 'plan'];
    const groupsByState = new Map<string, Set<string>>();
    for (const i of m.items) {
      assert.ok(ATTENTIONS.includes(i.attention), `${i.id}: attention "${i.attention}"`);
      assert.ok(GROUPS.includes(i.group), `${i.id}: group "${i.group}"`);
      (groupsByState.get(i.state) ?? groupsByState.set(i.state, new Set()).get(i.state)!).add(i.group);
    }
    for (const [state, groups] of groupsByState) {
      if (state === 'in-session' || state === 'yours') {
        continue;
      }
      assert.strictEqual(groups.size, 1, `${state}: ${[...groups].join(', ')}`);
    }
  });

  test('depth: 0 for ready or in flight, 1 when every blocker is depth 0, 2 ("later") otherwise', () => {
    const depth = (id: string) => byId.get(id)!.depth;
    for (const id of ['bw-acct.8', 'bw-acct.3', 'bw-acct.6', 'bw-rep.20', 'bw-srch.17', 'bw-acct.14', 'bw-srch.18']) {
      assert.strictEqual(depth(id), 0, id);
    }
    for (const id of ['bw-acct.11', 'bw-acct.12', 'bw-rep.13', 'bw-rep.14', 'bw-rep.15', 'bw-rep.17', 'bw-srch.10', 'bw-srch.11', 'bw-misc.6', 'bw-misc.7']) {
      assert.strictEqual(depth(id), 1, id);
    }
    for (const id of ['bw-acct.13', 'bw-rep.16', 'bw-srch.12', 'bw-srch.13']) {
      assert.strictEqual(depth(id), 2, id);
    }
  });
});

suite('verifying and merged-unverified (bw-vczt.2): not in the rev-4 scenario (predates it), so a small synthetic bead each', () => {
  test('dispatch-verifying is held, glance/system, holds no slot', () => {
    const issues = [bead('bw-vf', { status: 'in_progress', labels: ['dispatch-verifying'] })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    const vf = item(m, 'bw-vf');
    assert.strictEqual(vf.state, 'verifying');
    assert.deepStrictEqual({ attention: vf.attention, group: vf.group }, { attention: 'glance', group: 'system' });
    assert.strictEqual(vf.usesSlot, false);
  });

  test('a merged-unverified bead is act/you regardless of its own held state', () => {
    const issues = [bead('bw-mu', { status: 'in_progress', labels: ['dispatch-human'], metadata: { merged_unverified: 'abc' } })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    const mu = item(m, 'bw-mu');
    assert.strictEqual(mu.state, 'yours');
    assert.deepStrictEqual({ attention: mu.attention, group: mu.group }, { attention: 'act', group: 'you' });
  });
});

suite('why (bw-vczt.2): the question or the verify failure, for needs-input and failed, from the verify metadata record', () => {
  const verifyRecord = (reason: string) => JSON.stringify({ passed: false, label: 'dispatch-needs-input', reason, checks: [], at: '2026-10-09T00:00:00Z' });

  test('needs-input: the handoff question, read from the verify record', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { verify: verifyRecord('handoff: session asked: "Which port?"') } })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-q').why, 'handoff: session asked: "Which port?"');
  });

  test('failed: the verify failure, read the same way', () => {
    const issues = [bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: verifyRecord('acceptance: criterion 1 not met: nope') } })];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-f').why, 'acceptance: criterion 1 not met: nope');
  });

  test('no verify record, an unparseable one, or any other state: why is unset', () => {
    const issues = [
      bead('bw-none', { status: 'in_progress', labels: ['dispatch-needs-input'] }),
      bead('bw-bad', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: 'not json' } }),
      bead('bw-other', { status: 'in_progress', labels: ['dispatch-needs-merge'], metadata: { verify: verifyRecord('irrelevant here') } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-none').why, undefined);
    assert.strictEqual(item(m, 'bw-bad').why, undefined);
    assert.strictEqual(item(m, 'bw-other').why, undefined);
  });
});

suite('blocked (bw-fdpq): a failed bead whose handoff outcome was a well-formed blocked, not a crash', () => {
  const verifyRecord = (over: Record<string, unknown>) => JSON.stringify({ passed: false, label: 'dispatch-failed', checks: [], at: '2026-10-15T00:00:00Z', ...over });

  test('set from the verify record\'s own blocked flag, and only for a failed bead', () => {
    const issues = [
      bead('bw-blk', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: verifyRecord({ reason: 'handoff: outcome is blocked: pick one', blocked: true }) } }),
      bead('bw-crash', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: verifyRecord({ reason: 'handoff: no handoff: metadata `outcome` is missing' }) } }),
      bead('bw-ni', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { verify: JSON.stringify({ passed: false, label: 'dispatch-needs-input', reason: 'handoff: session asked: "Which port?"', checks: [], at: '2026-10-15T00:00:00Z', blocked: true }) } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-blk').blocked, true);
    assert.strictEqual(item(m, 'bw-crash').blocked, false);
    // A stray `blocked` on a non-failed record is ignored: `blocked` means something only for `failed`.
    assert.strictEqual(item(m, 'bw-ni').blocked, false);
  });

  test('a needsYou entry for a blocked bead is kind blocked, not failed; every other failed bead stays failed', () => {
    const issues = [
      bead('bw-blk', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: verifyRecord({ reason: 'handoff: outcome is blocked: pick one', blocked: true }) } }),
      bead('bw-crash', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: verifyRecord({ reason: 'crashed' }) } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.deepStrictEqual(
      m.needsYou.filter((e) => e.id === 'bw-blk' || e.id === 'bw-crash'),
      [{ id: 'bw-crash', kind: 'failed' }, { id: 'bw-blk', kind: 'blocked' }],
    );
  });
});

suite('session (bw-vczt.7): the session id a bead records, for Copy session ID and the Peek session line', () => {
  const derive = (metadata: Record<string, unknown>) =>
    item(deriveDispatch({ issues: [bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'], metadata })], liveSessions: new Set(), now: NOW }, PREFS), 'bw-s');

  test('the dispatched session (dispatch_session) first, else a manual /bead session (claude_session_id)', () => {
    assert.strictEqual(derive({ dispatch_session: ' 5e551011-a ', claude_session_id: 'c-1' }).session, '5e551011-a');
    assert.strictEqual(derive({ claude_session_id: 'c-1' }).session, 'c-1');
  });

  test('none, not an empty string, when neither is recorded or both are blank', () => {
    assert.ok(!('session' in derive({})));
    assert.ok(!('session' in derive({ dispatch_session: '  ', claude_session_id: '' })));
  });
});

suite('hasDispatchSession (bw-rdcs.19 AC3): a manual bead\'s claude_session_id is never a resumable dispatch_session', () => {
  const derive = (metadata: Record<string, unknown>) =>
    item(deriveDispatch({ issues: [bead('bw-s', { status: 'in_progress', labels: ['dispatch-failed'], metadata })], liveSessions: new Set(), now: NOW }, PREFS), 'bw-s');

  test('true only with a non-blank dispatch_session, regardless of claude_session_id', () => {
    assert.strictEqual(derive({ dispatch_session: '5e551011-a' }).hasDispatchSession, true);
    assert.strictEqual(derive({ claude_session_id: 'c-1' }).hasDispatchSession, false);
    assert.strictEqual(derive({ dispatch_session: '  ', claude_session_id: 'c-1' }).hasDispatchSession, false);
    assert.strictEqual(derive({}).hasDispatchSession, false);
  });
});

suite('deriveDispatch: reconcile offers and label conflicts in needsYou (bw-rzuv.3)', () => {
  const kinds = (m: DispatchModel) => m.needsYou.map((n) => `${n.kind}:${n.id}`);

  test('a session-lost bead the reconciler offers is "ended without a handoff" instead of "session lost"; one it does not offer stays session-lost', () => {
    const issues = [bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'] })];
    const offered = deriveDispatch(snap({ issues, reconcileOffers: new Set(['bw-s']) }), PREFS);
    assert.deepStrictEqual(kinds(offered), ['ended-no-handoff:bw-s']);
    assert.strictEqual(item(offered, 'bw-s').state, 'session-lost');
    assert.strictEqual(item(offered, 'bw-s').endedNoHandoff, true);
    const plain = deriveDispatch(snap({ issues }), PREFS);
    assert.deepStrictEqual(kinds(plain), ['session-lost:bw-s']);
    assert.strictEqual(item(plain, 'bw-s').endedNoHandoff, false);
  });

  test('a dead dispatch-retrying bead, invisible until now, is offered; a live one never is, whatever the offer set says', () => {
    const issues = [bead('bw-r', { status: 'in_progress', labels: ['dispatch-retrying'] })];
    assert.deepStrictEqual(kinds(deriveDispatch(snap({ issues }), PREFS)), []);
    const dead = deriveDispatch(snap({ issues, reconcileOffers: new Set(['bw-r']) }), PREFS);
    assert.deepStrictEqual(kinds(dead), ['ended-no-handoff:bw-r']);
    assert.strictEqual(item(dead, 'bw-r').state, 'retrying');
    const live = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-r']), reconcileOffers: new Set(['bw-r']) }), PREFS);
    assert.deepStrictEqual(kinds(live), []);
    assert.strictEqual(item(live, 'bw-r').endedNoHandoff, false);
  });

  test('an in-session bead that is stalled with no live session is ended without a handoff; one that is stalled but live is not (bw-zsxw)', () => {
    const fresh = new Date(NOW - 5_000).toISOString();
    const issues = [
      bead('bw-dead', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_started_at: fresh } }),
      bead('bw-busy', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_started_at: fresh } }),
    ];
    const m = deriveDispatch(
      snap({
        issues,
        liveSessions: new Set(['bw-busy']),
        stalledIds: new Set(['bw-dead', 'bw-busy']),
        reconcileOffers: new Set(['bw-dead', 'bw-busy']),
      }),
      PREFS,
    );
    assert.strictEqual(item(m, 'bw-dead').state, 'in-session');
    assert.strictEqual(item(m, 'bw-dead').stalled, true);
    assert.strictEqual(item(m, 'bw-dead').endedNoHandoff, true);
    assert.strictEqual(item(m, 'bw-busy').state, 'in-session');
    assert.strictEqual(item(m, 'bw-busy').stalled, true);
    assert.strictEqual(item(m, 'bw-busy').endedNoHandoff, false);
    assert.deepStrictEqual(kinds(m), ['ended-no-handoff:bw-dead', 'stalled:bw-busy']);
    // bw-hgxk: no process is running for bw-dead, so its session badge says ended; bw-busy's still says live.
    assert.strictEqual(sessionPresenceOf(item(m, 'bw-dead')), 'ended');
    assert.strictEqual(sessionPresenceOf(item(m, 'bw-busy')), 'live');
  });

  test('a stale offer for a live or in-grace bead, or a bead no longer running, shows nothing', () => {
    const fresh = new Date(NOW - 5_000).toISOString();
    const issues = [
      bead('bw-live', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-grace', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_started_at: fresh } }),
      bead('bw-gone', { status: 'in_progress', labels: ['dispatch-needs-merge'] }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-live']), reconcileOffers: new Set(['bw-live', 'bw-grace', 'bw-gone']) }), PREFS);
    assert.deepStrictEqual(kinds(m), ['awaiting-merge:bw-gone']);
    for (const id of ['bw-live', 'bw-grace', 'bw-gone']) {
      assert.strictEqual(item(m, id).endedNoHandoff, false, id);
    }
  });

  test('the entry sits right after session-lost in Needs You order', () => {
    const issues = [
      bead('bw-a', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-b', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-c', { status: 'in_progress', labels: ['dispatch-failed'] }),
    ];
    const m = deriveDispatch(snap({ issues, reconcileOffers: new Set(['bw-a']) }), PREFS);
    assert.deepStrictEqual(kinds(m), ['session-lost:bw-b', 'ended-no-handoff:bw-a', 'failed:bw-c']);
  });

  test('a bead with more than one dispatch-* label is a label-conflict entry, alongside its own state entry', () => {
    const issues = [bead('bw-x', { status: 'in_progress', labels: ['dispatch-failed', 'dispatch-needs-merge'] })];
    const m = deriveDispatch(snap({ issues }), PREFS);
    assert.deepStrictEqual(item(m, 'bw-x').labelConflict, ['dispatch-failed', 'dispatch-needs-merge']);
    assert.ok(kinds(m).includes('label-conflict:bw-x'), kinds(m).join());
  });

  test('a bead with one dispatch-* label has no label-conflict entry', () => {
    const issues = [bead('bw-y', { status: 'in_progress', labels: ['dispatch-failed'] })];
    assert.ok(!kinds(deriveDispatch(snap({ issues }), PREFS)).some((k) => k.startsWith('label-conflict')));
  });
});

// bw-vczt.12: durations and counts the card words carry, wherever a source exists.
suite('durations and counts (bw-vczt.12)', () => {
  const ago = (ms: number) => new Date(NOW - ms).toISOString();
  const MIN = 60_000;

  test('in-session carries sessionAgeMs from dispatch_started_at; a missing or unparsable stamp leaves it unset', () => {
    const issues = [
      bead('bw-s1', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_started_at: ago(23 * MIN) } }),
      bead('bw-s2', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-s3', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_started_at: 'not-a-date' } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-s1', 'bw-s2', 'bw-s3']) }), PREFS);
    assert.strictEqual(item(m, 'bw-s1').state, 'in-session');
    assert.strictEqual(item(m, 'bw-s1').sessionAgeMs, 23 * MIN);
    assert.strictEqual(item(m, 'bw-s2').sessionAgeMs, undefined);
    assert.strictEqual(item(m, 'bw-s3').sessionAgeMs, undefined);
  });

  test('sessionAgeMs is unset outside in-session, even with a dispatch_started_at stamp', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_started_at: ago(MIN) } })];
    const m = deriveDispatch(snap({ issues }), PREFS);
    assert.strictEqual(item(m, 'bw-q').sessionAgeMs, undefined);
  });

  test('queued carries queuedAgeMs, the same clock queuedAt is; no sling leaves it unset', () => {
    const issues = [
      bead('bw-q1', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_sling: ago(2 * MIN) } }),
      bead('bw-q2', { status: 'in_progress', labels: ['dispatch-queued'] }),
    ];
    const m = deriveDispatch(snap({ issues }), PREFS);
    assert.strictEqual(item(m, 'bw-q1').queuedAgeMs, 2 * MIN);
    assert.strictEqual(item(m, 'bw-q2').queuedAgeMs, undefined);
  });

  test('yours+stale carries touchedAgeMs from updatedAt (falling back to createdAt)', () => {
    const issues = [
      bead('bw-y1', { status: 'in_progress', labels: ['dispatch-human'], updatedAt: ago(6 * DAY), metadata: { dispatch_sling: '2026-10-01T00:00:00Z', dispatch_session: 'd-y' } }),
      bead('bw-y2', {
        status: 'in_progress', labels: ['dispatch-human'], createdAt: ago(6 * DAY), updatedAt: undefined,
        metadata: { dispatch_sling: '2026-10-01T00:00:00Z', dispatch_session: 'd-y' },
      }),
    ];
    const m = deriveDispatch(snap({ issues }), PREFS);
    assert.strictEqual(item(m, 'bw-y1').stale, true);
    assert.strictEqual(item(m, 'bw-y1').touchedAgeMs, 6 * DAY);
    assert.strictEqual(item(m, 'bw-y2').touchedAgeMs, 6 * DAY);
  });

  test('retrying carries retryCount from dispatch_retry_count and retryBudget from prefs; an unparsable count leaves retryCount unset', () => {
    const issues = [
      bead('bw-rt1', { status: 'in_progress', labels: ['dispatch-retrying'], metadata: { dispatch_retry_count: 1 } }),
      bead('bw-rt2', { status: 'in_progress', labels: ['dispatch-retrying'] }),
      bead('bw-rt3', { status: 'in_progress', labels: ['dispatch-retrying'], metadata: { dispatch_retry_count: 'nope' } }),
    ];
    const m = deriveDispatch(snap({ issues }), { ...PREFS, retryBudget: 2 });
    assert.strictEqual(item(m, 'bw-rt1').retryCount, 1);
    assert.strictEqual(item(m, 'bw-rt1').retryBudget, 2);
    assert.strictEqual(item(m, 'bw-rt2').retryCount, undefined);
    assert.strictEqual(item(m, 'bw-rt2').retryBudget, 2);
    assert.strictEqual(item(m, 'bw-rt3').retryCount, undefined);
  });

  test('retrying falls back to DEFAULT_RETRY_BUDGET when prefs carries no retryBudget', () => {
    const issues = [bead('bw-rt', { status: 'in_progress', labels: ['dispatch-retrying'], metadata: { dispatch_retry_count: 0 } })];
    const m = deriveDispatch(snap({ issues }), PREFS);
    assert.strictEqual(item(m, 'bw-rt').retryCount, 0);
    assert.strictEqual(item(m, 'bw-rt').retryBudget, DEFAULT_RETRY_BUDGET);
  });

  test('retryCount/retryBudget are unset outside retrying', () => {
    const issues = [bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { dispatch_retry_count: 1 } })];
    const m = deriveDispatch(snap({ issues }), PREFS);
    assert.strictEqual(item(m, 'bw-f').retryCount, undefined);
    assert.strictEqual(item(m, 'bw-f').retryBudget, undefined);
  });
});

suite('deriveDispatch: ledger.pools, the pools chip (bw-hjrn.4)', () => {
  test('one entry per prefs.pools name, sorted, each with its live usage; the implicit "sessions" entry is left out (already Sessions n/limit)', () => {
    const issues = [
      bead('bw-g1', { status: 'in_progress', labels: ['dispatch-running', 'pool:gpu'] }),
      bead('bw-g2', { status: 'in_progress', labels: ['dispatch-retrying', 'pool:gpu'] }),
      bead('bw-c1', { status: 'in_progress', labels: ['dispatch-running', 'pool:cpu'] }),
    ];
    const m = deriveDispatch(snap({ issues }), { ...PREFS, pools: { sessions: 4, gpu: 2, cpu: 4 } });
    assert.deepStrictEqual(m.ledger.pools, [
      { name: 'cpu', size: 4, used: 1 },
      { name: 'gpu', size: 2, used: 2 },
    ]);
  });

  test('a pool:<name> label on a held bead that is not running/retrying (e.g. queued) does not count as usage', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued', 'pool:gpu'], metadata: { dispatch_wait_reason: 'pool:gpu' } })];
    const m = deriveDispatch(snap({ issues }), { ...PREFS, pools: { sessions: 4, gpu: 1 } });
    assert.deepStrictEqual(m.ledger.pools, [{ name: 'gpu', size: 1, used: 0 }]);
  });

  test('a declared pool with no bead using it shows used: 0', () => {
    const m = deriveDispatch(snap(), { ...PREFS, pools: { sessions: 4, gpu: 3 } });
    assert.deepStrictEqual(m.ledger.pools, [{ name: 'gpu', size: 3, used: 0 }]);
  });
});

suite('deriveDispatch: city join (bw-hs8.4, gas-city-bridge.md section 5 items 2-3)', () => {
  test('AC1: a U with a matching C gets city facts attached to its item', () => {
    const issues = [bead('bw-r1')];
    const cityIssue: Issue = {
      id: 'ci-1', title: 'City work order', status: 'in_progress', priority: 2, issueType: 'task',
      assignee: 's-worker-1', dependencies: [], metadata: { bw_origin: 'bw-r1', 'gc.work_outcome': 'shipped' },
    };
    const m = deriveDispatch(snap({ issues, city: { issues: [cityIssue], readAt: NOW } }), PREFS);
    assert.deepStrictEqual(item(m, 'bw-r1').city, { facts: { sessionId: 's-worker-1', activity: 'in_progress', claimedAt: undefined, outcome: 'shipped' } });
  });

  test('AC2: a U with no matching C carries no city field at all', () => {
    const issues = [bead('bw-r1')];
    const cityIssue: Issue = {
      id: 'ci-1', title: 'City work order', status: 'open', priority: 2, issueType: 'task',
      dependencies: [], metadata: { bw_origin: 'bw-other' },
    };
    const m = deriveDispatch(snap({ issues, city: { issues: [cityIssue], readAt: NOW } }), PREFS);
    assert.strictEqual(item(m, 'bw-r1').city, undefined);
  });

  test('AC2: with no snapshot.city at all, no item ever carries a city field', () => {
    const m = deriveDispatch(snap(), PREFS);
    assert.ok(m.items.every((i) => i.city === undefined));
  });

  test('AC3: staleness surfaces on the item once the configured skew is exceeded', () => {
    const issues = [bead('bw-r1')];
    const cityIssue: Issue = {
      id: 'ci-1', title: 'City work order', status: 'open', priority: 2, issueType: 'task',
      dependencies: [], metadata: { bw_origin: 'bw-r1' },
    };
    const m = deriveDispatch(snap({ issues, userReadAt: NOW, city: { issues: [cityIssue], readAt: NOW - 10 * 60_000 } }), { ...PREFS, citySkewStaleMs: 5 * 60_000 });
    assert.strictEqual(item(m, 'bw-r1').city?.stale, 'city');
  });

  test('AC4: the id on the item is always the U id, never the C id, even though a city bead was joined onto it', () => {
    const issues = [bead('bw-r1')];
    const cityIssue: Issue = {
      id: 'ci-should-never-appear', title: 'City work order', status: 'open', priority: 2, issueType: 'task',
      dependencies: [], metadata: { bw_origin: 'bw-r1' },
    };
    const m = deriveDispatch(snap({ issues, city: { issues: [cityIssue], readAt: NOW } }), PREFS);
    const found = item(m, 'bw-r1');
    assert.strictEqual(found.id, 'bw-r1');
    assert.ok(!JSON.stringify(found).includes('ci-should-never-appear'));
  });

  test('staleness is judged against snapshot.userReadAt when given, not now: an older U read is the stale one', () => {
    const issues = [bead('bw-r1')];
    const cityIssue: Issue = { id: 'ci-1', title: 'C', status: 'open', priority: 2, issueType: 'task', dependencies: [], metadata: { bw_origin: 'bw-r1' } };
    const m = deriveDispatch(snap({ issues, userReadAt: NOW - 10 * 60_000, city: { issues: [cityIssue], readAt: NOW } }), PREFS);
    assert.strictEqual(item(m, 'bw-r1').city?.stale, 'user');
  });

  test('an explicit citySkewStaleMs wider than the skew tolerates it, even though the 5-minute default would not', () => {
    const issues = [bead('bw-r1')];
    const cityIssue: Issue = { id: 'ci-1', title: 'C', status: 'open', priority: 2, issueType: 'task', dependencies: [], metadata: { bw_origin: 'bw-r1' } };
    const m = deriveDispatch(snap({ issues, userReadAt: NOW, city: { issues: [cityIssue], readAt: NOW - 10 * 60_000 } }), { ...PREFS, citySkewStaleMs: 15 * 60_000 });
    assert.strictEqual(item(m, 'bw-r1').city?.stale, undefined);
  });
});

// bw-jztx.5: tests written against the surviving mutants of model/dispatch.ts. Every derivation below runs inside
// its test body (a suite-level `deriveDispatch` runs before Stryker activates a mutant, so it can kill nothing).
suite('exported state tables other modules key menus, groups and words on (bw-jztx.5)', () => {
  test('HOLDABLE_STATES is every state but cleanup-pending, in STATES order', () => {
    assert.deepStrictEqual([...HOLDABLE_STATES], STATES.filter((s) => s !== 'cleanup-pending'));
    assert.strictEqual(HOLDABLE_STATES.length, STATES.length - 1);
  });

  test('SESSION_STATES and WAITING_STATES name exactly their states', () => {
    assert.deepStrictEqual([...SESSION_STATES], ['in-session', 'session-lost', 'retrying', 'verifying', 'needs-input', 'failed', 'awaiting-merge', 'merging', 'yours']);
    assert.deepStrictEqual([...WAITING_STATES], ['needs-input', 'failed', 'awaiting-merge']);
  });

  test('the three visible groups, their order and their headings', () => {
    assert.deepStrictEqual([...VISIBLE_GROUP_ORDER], ['working', 'waitingOnYou', 'done']);
    assert.deepStrictEqual(VISIBLE_GROUP_LABEL, { working: 'Working', waitingOnYou: 'Needs the user', done: 'Done' });
  });

  test('every Active Beads node has its heading', () => {
    assert.deepStrictEqual(ACTIVE_BEADS_NODE_LABEL, {
      blocked: 'Waiting on other beads', queued: 'Queued', working: 'Working', verifying: 'Verifying', needsYou: 'Needs the user', readyToMerge: 'Ready to merge', merging: 'Merging',
    });
  });

  test('the word each state shows, and each waiting reason', () => {
    assert.deepStrictEqual(Object.fromEntries(STATES.map((s) => [s, STATE_PRESENTATION[s].word])), {
      'in-session': 'Running', 'session-lost': 'Session ended', 'runner-offline': 'Runner offline', 'needs-input': 'Needs the user', failed: 'Needs the user',
      'awaiting-merge': 'Ready to merge', review: 'Review', yours: 'Working', outside: 'In progress elsewhere', queued: 'Queued', retrying: 'Running',
      verifying: 'Verifying', merging: 'Merging', 'pr-open': 'Merging', 'cleanup-pending': 'Cleanup pending', parked: 'Merging',
      deferred: 'Later', waiting: 'Waiting on other beads', gated: 'Needs setup', ready: 'Ready',
    });
    assert.deepStrictEqual(Object.fromEntries(Object.entries(WAITING_REASON_PRESENTATION).map(([r, p]) => [r, p.word])), {
      question: 'Question', blocked: 'Decision needed', 'checks-failed': 'Checks failed', 'criteria-unmet': 'Acceptance criteria not met', conflict: 'Merge conflict', permission: 'Permission', 'ai-review': 'AI review found a problem', 'ready-to-merge': 'Ready to merge',
    });
  });
});

suite('deriveDispatch: which beads are work, held, hatched and stale (bw-jztx.5)', () => {
  test('bug, feature, chore, task and spike beads are work items; epics and milestones are not', () => {
    const issues = ['task', 'bug', 'feature', 'chore', 'spike', 'epic', 'milestone'].map((t) => bead(`bw-${t}`, { issueType: t }));
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.deepStrictEqual(m.items.map((i) => i.id), ['bw-bug', 'bw-chore', 'bw-feature', 'bw-spike', 'bw-task']);
  });

  test("an epic's inFlight counts exactly its beads in the thirteen held states", () => {
    const held = (id: string, label: string) => bead(id, { status: 'in_progress', labels: [label], parent: 'bw-ep' });
    const issues = [
      bead('bw-ep', { issueType: 'epic' }),
      held('bw-h01', 'dispatch-running'),
      held('bw-h02', 'dispatch-running'),
      bead('bw-h03', { status: 'in_progress', parent: 'bw-ep', metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.routed_to': 'agent-1' } }),
      held('bw-h04', 'dispatch-needs-input'),
      held('bw-h05', 'dispatch-failed'),
      held('bw-h06', 'dispatch-needs-merge'),
      bead('bw-h07', { status: 'in_progress', labels: ['dispatch-human'], parent: 'bw-ep', metadata: { dispatch_session: 'd-7' } }),
      bead('bw-h08', { status: 'in_progress', parent: 'bw-ep' }),
      held('bw-h09', 'dispatch-queued'),
      held('bw-h10', 'dispatch-retrying'),
      held('bw-h11', 'dispatch-verifying'),
      held('bw-h12', 'dispatch-merging'),
      held('bw-h13', 'dispatch-parked'),
      bead('bw-r', { parent: 'bw-ep' }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set(['bw-h01']), unreachableBackends: new Set(['gasCity']), now: NOW }, PREFS);
    assert.deepStrictEqual(m.items.map((i) => i.state), [
      'in-session', 'session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'outside', 'queued', 'retrying', 'verifying', 'merging', 'parked', 'ready',
    ]);
    const ep = m.epics.find((e) => e.id === 'bw-ep')!;
    assert.deepStrictEqual([ep.open, ep.inFlight, ep.eligible], [14, 13, 1]);
    assert.deepStrictEqual([item(m, 'bw-h03').attention, item(m, 'bw-h03').group], ['act', 'you']);
  });

  test('stale: every hatched state past staleAfterDays, no other state, and not at exactly the threshold', () => {
    const old = new Date(NOW - 6 * DAY).toISOString();
    const held = (id: string, label: string, over: Partial<Issue> = {}) => bead(id, { status: 'in_progress', labels: [label], updatedAt: old, ...over });
    const issues = [
      held('bw-lost', 'dispatch-running'),
      held('bw-input', 'dispatch-needs-input'),
      held('bw-fail', 'dispatch-failed'),
      held('bw-merge', 'dispatch-needs-merge'),
      held('bw-yours', 'dispatch-human', { metadata: { dispatch_session: 'd-1' } }),
      held('bw-run', 'dispatch-running'),
      held('bw-q', 'dispatch-queued'),
      held('bw-vf', 'dispatch-verifying'),
      bead('bw-ready', { updatedAt: old }),
      held('bw-exact', 'dispatch-failed', { updatedAt: new Date(NOW - 5 * DAY).toISOString() }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-run']) }), PREFS);
    assert.deepStrictEqual(m.items.filter((i) => i.stale).map((i) => i.id), ['bw-fail', 'bw-input', 'bw-lost', 'bw-merge', 'bw-yours']);
  });

  test('ageDays is whole days since creation', () => {
    const m = deriveDispatch(snap({ issues: [bead('bw-a', { createdAt: new Date(NOW - 3 * DAY - 60 * 60_000).toISOString() })] }), PREFS);
    assert.strictEqual(item(m, 'bw-a').ageDays, 3);
  });
});

suite('deriveDispatch: the overrides that move a bead into Needs you, per surface (bw-jztx.5)', () => {
  test('merged-unverified on a bead that is otherwise quiet (queued) is act/you and Active Beads needsYou', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { merged_unverified: 'abc' } })];
    const q = item(deriveDispatch(snap({ issues }), PREFS), 'bw-q');
    assert.deepStrictEqual([q.state, q.attention, q.group, activeNodeOf(q)], ['queued', 'act', 'you', 'needsYou']);
  });

  test('a blank merged_unverified is no flag', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { merged_unverified: '  ' } })];
    assert.strictEqual(item(deriveDispatch(snap({ issues }), PREFS), 'bw-q').mergedUnverified, false);
  });

  test('a dead retrying bead the reconciler offers is act/you, Active Beads needsYou, and its session reads ended', () => {
    const issues = [bead('bw-r', { status: 'in_progress', labels: ['dispatch-retrying'] })];
    const r = item(deriveDispatch(snap({ issues, liveSessions: new Set(), reconcileOffers: new Set(['bw-r']) }), PREFS), 'bw-r');
    assert.deepStrictEqual([r.state, r.attention, r.group, activeNodeOf(r), sessionPresenceOf(r)], ['retrying', 'act', 'you', 'needsYou', 'ended']);
  });

  test('a runaway in-session bead is Active Beads needsYou; a runaway entry for a bead not in session is ignored', () => {
    const issues = [
      bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'] }),
    ];
    const runaway = new Map([
      ['bw-run', { kind: 'over-spend' as const, usd: 5, limitUsd: 2 }],
      ['bw-f', { kind: 'over-spend' as const, usd: 5, limitUsd: 2 }],
    ]);
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-run']), runaway }), PREFS);
    assert.deepStrictEqual(item(m, 'bw-run').runaway, { kind: 'over-spend', usd: 5, limitUsd: 2 });
    assert.strictEqual(activeNodeOf(item(m, 'bw-run')), 'needsYou');
    assert.strictEqual(item(m, 'bw-f').runaway, undefined);
  });

  test('a queued bead past waitAlertMinutes stays Active Beads queued (bw-hbeg); one at exactly the limit is not yet stale', () => {
    const sling = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
    const issues = [
      bead('bw-q1', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_sling: sling(150) } }),
      bead('bw-q2', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_sling: sling(120) } }),
    ];
    const m = deriveDispatch(snap({ issues }), PREFS);
    assert.strictEqual(item(m, 'bw-q1').queueStale, true);
    assert.strictEqual(activeNodeOf(item(m, 'bw-q1')), 'queued');
    assert.strictEqual(item(m, 'bw-q2').queueStale, false);
  });

  test('a manual claim reads session none while its chat is live, ended once it is dead', () => {
    const manual = (id: string) => bead(id, { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: `chat-${id}` } });
    const m = deriveDispatch(snap({ issues: [manual('bw-live'), manual('bw-dead')], liveSessions: new Set(['bw-live']) }), PREFS);
    assert.strictEqual(sessionPresenceOf(item(m, 'bw-live')), 'none');
    assert.strictEqual(sessionPresenceOf(item(m, 'bw-dead')), 'ended');
  });

  test('a blank claude_session_id counts as never claimed', () => {
    const issues = [bead('bw-m', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: '   ' } })];
    assert.strictEqual(item(deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS), 'bw-m').neverClaimed, true);
  });
});

suite('activeBlockerOf, activeBeadsGroupsOf, visibleGroupsOf and waitingOnYouReasonOf: whole outputs (bw-jztx.5)', () => {
  test('activeBlockerOf answers only for a waiting bead, even when another state carries an active unmet blocker', () => {
    const nodes = new Map<string, ActiveBeadsNode | undefined>([['bw-run', 'working']]);
    assert.strictEqual(activeBlockerOf({ state: 'waiting', unmet: ['bw-run'] }, nodes), 'bw-run');
    assert.strictEqual(activeBlockerOf({ state: 'gated', unmet: ['bw-run'] }, nodes), undefined);
  });

  const lifecycle = (): DispatchModel => {
    const held = (id: string, label: string) => bead(id, { status: 'in_progress', labels: [label] });
    const issues = [
      held('bw-a1', 'dispatch-queued'),
      held('bw-a2', 'dispatch-running'),
      held('bw-a3', 'dispatch-verifying'),
      held('bw-a4', 'dispatch-failed'),
      held('bw-a5', 'dispatch-needs-merge'),
      held('bw-a6', 'dispatch-merging'),
      held('bw-a7', 'dispatch-queued'),
      held('bw-a8', 'dispatch-parked'),
      bead('bw-b1', { dependencies: blocks('bw-a2') }),
      bead('bw-b2'),
    ];
    return deriveDispatch(snap({ issues, liveSessions: new Set(['bw-a2']) }), PREFS);
  };

  test('activeBeadsGroupsOf: every node with exactly its ids, in node order', () => {
    assert.deepStrictEqual(activeBeadsGroupsOf(lifecycle().items), [
      { node: 'blocked', ids: ['bw-b1'] },
      { node: 'queued', ids: ['bw-a1', 'bw-a7'] },
      { node: 'working', ids: ['bw-a2'] },
      { node: 'verifying', ids: ['bw-a3'] },
      { node: 'needsYou', ids: ['bw-a4'] },
      { node: 'readyToMerge', ids: ['bw-a5'] },
      { node: 'merging', ids: ['bw-a6'] },
    ]);
  });

  test('visibleGroupsOf: Working and Waiting on you with exactly their ids; a blocked or eligible bead is in neither', () => {
    assert.deepStrictEqual(visibleGroupsOf(lifecycle().items), {
      working: ['bw-a1', 'bw-a2', 'bw-a3', 'bw-a6', 'bw-a7', 'bw-a8'],
      waitingOnYou: ['bw-a4', 'bw-a5'],
    });
  });

  test('waitingOnYouReasonOf: ready-to-merge for a needs-merge bead, the waiting_reason otherwise', () => {
    const m = lifecycle();
    assert.strictEqual(waitingOnYouReasonOf(item(m, 'bw-a5')), 'ready-to-merge');
    assert.strictEqual(waitingOnYouReasonOf(item(m, 'bw-a4')), 'checks-failed');
  });
});

suite('descriptionExcerpt (bw-hgdz): cut at a word boundary within EXCERPT_CHARS (bw-jztx.5)', () => {
  test('a description of exactly 180 characters is kept whole', () => {
    assert.strictEqual(descriptionExcerpt('a'.repeat(180)), 'a'.repeat(180));
  });

  test('a longer one with no space is cut to 179 characters plus the ellipsis', () => {
    assert.strictEqual(descriptionExcerpt('a'.repeat(200)), `${'a'.repeat(179)}…`);
  });

  test('a longer one is cut at its last space, with every trailing punctuation mark dropped', () => {
    const text = `${'x'.repeat(170)} ab.,; ${'y'.repeat(50)}`;
    assert.strictEqual(descriptionExcerpt(text), `${'x'.repeat(170)} ab…`);
  });
});

suite('deriveDispatch: a closed cleanup-pending bead carries nothing of an open one (bw-jztx.5)', () => {
  test('no graph fields, no gates, no slot and no pool usage, cleanup-pending even with a leftover dispatch-running label, and not an open item of its epic', () => {
    const issues = [
      bead('bw-ep', { issueType: 'epic' }),
      bead('bw-cl', { status: 'closed', parent: 'bw-ep', acceptanceCriteria: '', labels: ['dispatch-cleanup-pending', 'dispatch-running', 'pool:gpu'] }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(), terminalSessions: new Set(['bw-cl']) }), { ...PREFS, pools: { sessions: 4, gpu: 2 } });
    const cl = item(m, 'bw-cl');
    assert.strictEqual(cl.state, 'cleanup-pending');
    assert.deepStrictEqual([cl.unmet, cl.epicWaits, cl.opens, cl.advances, cl.gates], [[], [], [], [], []]);
    assert.strictEqual(cl.usesSlot, false);
    assert.deepStrictEqual(m.ledger.pools, [{ name: 'gpu', size: 2, used: 0 }]);
    assert.deepStrictEqual([m.ledger.slotsUsed, m.ledger.noCriteria], [0, 0]);
    assert.strictEqual(m.epics.find((e) => e.id === 'bw-ep')!.open, 0);
    assert.ok(m.needsYou.some((n) => n.id === 'bw-cl' && n.kind === 'cleanup-pending'));
  });

  test('a closed Gas City bead pending cleanup is cleanup-pending, whatever its gc.work_outcome says', () => {
    const issues = [bead('bw-cl', { status: 'closed', labels: ['dispatch-cleanup-pending'], metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.work_outcome': 'shipped' } })];
    assert.strictEqual(item(deriveDispatch(snap({ issues }), PREFS), 'bw-cl').state, 'cleanup-pending');
  });
});

suite('deriveDispatch: a cleanup-pending bead reads the same from snapshot.closed and snapshot.issues (bw-ygpf)', () => {
  const open = bead('bw-op', { parent: 'bw-ep' });
  const epic = bead('bw-ep', { issueType: 'epic' });
  const cl = () => bead('bw-cl', { status: 'closed', parent: 'bw-ep', labels: ['dispatch-cleanup-pending'], closedAt: new Date(NOW - 60 * 60 * 1000).toISOString() });
  const viaFile = deriveDispatch(snap({ issues: [epic, open], closed: [cl()], liveSessions: new Set() }), PREFS);
  const viaFallback = deriveDispatch(snap({ issues: [epic, open, cl()], closed: [], liveSessions: new Set() }), PREFS);

  test('the same cleanup-pending item and Needs You entry on both read paths', () => {
    assert.strictEqual(item(viaFile, 'bw-cl').state, 'cleanup-pending');
    assert.deepStrictEqual(item(viaFile, 'bw-cl'), item(viaFallback, 'bw-cl'));
    assert.deepStrictEqual(viaFile.needsYou, viaFallback.needsYou);
    assert.ok(viaFile.needsYou.some((n) => n.id === 'bw-cl' && n.kind === 'cleanup-pending'));
  });

  test('epic done counts and landed list match across paths, with the bead counted once', () => {
    assert.deepStrictEqual(viaFile.epics.find((e) => e.id === 'bw-ep'), viaFallback.epics.find((e) => e.id === 'bw-ep'));
    assert.deepStrictEqual(viaFile.landed, viaFallback.landed);
    assert.strictEqual(viaFile.landed.filter((l) => l.id === 'bw-cl').length, 1);
  });

  test('a closed bead without the cleanup label stays out of the items on the file path', () => {
    const plain = bead('bw-pl', { status: 'closed' });
    const m = deriveDispatch(snap({ issues: [epic], closed: [plain], liveSessions: new Set() }), PREFS);
    assert.ok(!m.items.some((i) => i.id === 'bw-pl'));
  });
});

suite('deriveDispatch: Gas City held states from gc.* fields and hold labels (bw-hs8.10, bw-jztx.5)', () => {
  const city = (id: string, over: Partial<Issue> & { meta?: Record<string, unknown> } = {}) => {
    const { meta, ...rest } = over;
    return bead(id, { ...rest, metadata: { [META_DISPATCH_BACKEND]: 'gasCity', ...meta } });
  };

  test('hold labels, work outcome, routing and liveness each give their state', () => {
    const issues = [
      city('bw-c01', { labels: ['hold:mayor'] }),
      city('bw-c02', { labels: ['hold:external'] }),
      city('bw-c03', { meta: { 'gc.work_outcome': 'shipped' } }),
      city('bw-c04', { meta: { 'gc.work_outcome': 'no-op' } }),
      city('bw-c05', { meta: { 'gc.work_outcome': 'abandoned' } }),
      city('bw-c06', { meta: { 'gc.work_outcome': 'blocked' } }),
      city('bw-c07', { meta: { 'gc.routed_to': 'agent-1' } }),
      city('bw-c08', { status: 'in_progress', meta: { 'gc.routed_to': 'agent-1' } }),
      city('bw-c09', { status: 'in_progress', meta: { 'gc.routed_to': 'agent-1' } }),
      city('bw-c10', { status: 'in_progress' }),
      city('bw-c11'),
      city('bw-c12', { meta: { 'gc.routed_to': '   ' } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-c08']) }), PREFS);
    assert.deepStrictEqual(Object.fromEntries(m.items.map((i) => [i.id, i.state])), {
      'bw-c01': 'yours', 'bw-c02': 'yours', 'bw-c03': 'verifying', 'bw-c04': 'verifying', 'bw-c05': 'failed', 'bw-c06': 'failed',
      'bw-c07': 'queued', 'bw-c08': 'in-session', 'bw-c09': 'session-lost', 'bw-c10': 'outside', 'bw-c11': 'ready', 'bw-c12': 'ready',
    });
    assert.deepStrictEqual([item(m, 'bw-c05').waitingReason, item(m, 'bw-c05').blocked], ['checks-failed', false]);
    assert.deepStrictEqual([item(m, 'bw-c06').waitingReason, item(m, 'bw-c06').blocked], ['blocked', true]);
    assert.ok(m.needsYou.some((n) => n.id === 'bw-c06' && n.kind === 'blocked'));
  });
});

suite('deriveDispatch: held states from dispatch-* labels, edge cases (bw-jztx.5)', () => {
  test('dispatch-verifying wins over a dispatch-running label it briefly coexists with, even with a live session', () => {
    const issues = [bead('bw-v', { status: 'in_progress', labels: ['dispatch-running', 'dispatch-verifying'] })];
    assert.strictEqual(item(deriveDispatch(snap({ issues, liveSessions: new Set(['bw-v']) }), PREFS), 'bw-v').state, 'verifying');
  });

  test('a live session keeps a bead in session only while it waits on a question; any other wait, or a legacy needs-input label, is Waiting on you', () => {
    const issues = [
      bead('bw-q', { status: 'in_progress', labels: ['dispatch-waiting'], metadata: { waiting_reason: 'question' } }),
      bead('bw-cf', { status: 'in_progress', labels: ['dispatch-waiting'], metadata: { waiting_reason: 'checks-failed' } }),
      bead('bw-ni', { status: 'in_progress', labels: ['dispatch-needs-input'] }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-q', 'bw-cf', 'bw-ni']) }), PREFS);
    assert.deepStrictEqual(m.items.map((i) => `${i.id}:${i.state}`), ['bw-cf:failed', 'bw-ni:needs-input', 'bw-q:in-session']);
  });

  test('sessionWaiting is only ever true in session, even for a waiting bead whose session is listed as waiting', () => {
    const issues = [
      bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'] }),
      bead('bw-ni', { status: 'in_progress', labels: ['dispatch-needs-input'] }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(), waitingSessions: new Set(['bw-f', 'bw-ni']) }), PREFS);
    assert.strictEqual(item(m, 'bw-f').sessionWaiting, false);
    assert.strictEqual(item(m, 'bw-ni').sessionWaiting, false);
  });

  test('labelConflict counts dispatch-* labels only, and lists them sorted', () => {
    const issues = [
      bead('bw-one', { status: 'in_progress', labels: ['dispatch-running', 'pool:gpu'] }),
      bead('bw-two', { status: 'in_progress', labels: ['dispatch-retrying', 'dispatch-failed'] }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-one').labelConflict, undefined);
    assert.deepStrictEqual(item(m, 'bw-two').labelConflict, ['dispatch-failed', 'dispatch-retrying']);
  });

  test('a parent cycle that does not include the bead itself ends the epic walk', () => {
    const issues = [bead('bw-w', { parent: 'bw-x' }), bead('bw-x', { parent: 'bw-y' }), bead('bw-y', { parent: 'bw-x' })];
    assert.strictEqual(item(deriveDispatch(snap({ issues }), PREFS), 'bw-w').epicId, undefined);
  });
});

suite('deriveDispatch: per-item metadata reads (bw-jztx.5)', () => {
  const verifyRecord = (over: Record<string, unknown>) => JSON.stringify({ passed: false, checks: [], at: '2026-10-09T00:00:00Z', ...over });

  test('why: a blank reason is none; a padded one is trimmed', () => {
    const issues = [
      bead('bw-blank', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: verifyRecord({ reason: '   ' }) } }),
      bead('bw-pad', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata: { verify: verifyRecord({ reason: '  Which port?  ' }) } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-blank').why, undefined);
    assert.strictEqual(item(m, 'bw-pad').why, 'Which port?');
  });

  test('sessionLog: a blank dispatch_session_log is none; a padded one is trimmed', () => {
    const issues = [
      bead('bw-blank', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { dispatch_session_log: '   ' } }),
      bead('bw-pad', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { dispatch_session_log: '  /tmp/s.log ' } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-blank').sessionLog, undefined);
    assert.strictEqual(item(m, 'bw-pad').sessionLog, '/tmp/s.log');
  });

  test('verifyLog is the failed verify run\'s log only: a needs-input bead with the same record carries none', () => {
    const metadata = { verify: verifyRecord({ reason: 'r', logPath: '/tmp/v.log' }) };
    const issues = [
      bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata }),
      bead('bw-ni', { status: 'in_progress', labels: ['dispatch-needs-input'], metadata }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-f').verifyLog, '/tmp/v.log');
    assert.strictEqual(item(m, 'bw-ni').verifyLog, undefined);
  });

  test('verifyLog: a Ready to merge bead whose verify record has a logPath carries it; one with no logPath has none (bw-ruag)', () => {
    const labels = ['dispatch-needs-merge'];
    const issues = [
      bead('bw-am', { status: 'in_progress', labels, metadata: { verify: verifyRecord({ reason: 'ok', logPath: '/tmp/pass.log' }) } }),
      bead('bw-nolog', { status: 'in_progress', labels, metadata: { verify: verifyRecord({ reason: 'ok' }) } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.strictEqual(item(m, 'bw-am').state, 'awaiting-merge');
    assert.strictEqual(item(m, 'bw-am').verifyLog, '/tmp/pass.log');
    assert.strictEqual(item(m, 'bw-nolog').verifyLog, undefined);
  });

  test('waitReason, queuedAt and queuedAgeMs belong to a queued bead only, even when another carries the same metadata', () => {
    const issues = [bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_wait_reason: 'sessions', dispatch_sling: '2026-10-01T00:00:00Z/r1' } })];
    const run = item(deriveDispatch(snap({ issues, liveSessions: new Set(['bw-run']) }), PREFS), 'bw-run');
    assert.deepStrictEqual([run.waitReason, run.queuedAt, run.queuedAgeMs], [undefined, undefined, undefined]);
  });

  test('a padded dispatch_wait_reason is trimmed', () => {
    const issues = [bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: ' sessions ' } })];
    assert.strictEqual(item(deriveDispatch(snap({ issues }), PREFS), 'bw-q').waitReason, 'sessions');
  });

  test('retryCount reads a numeric string the way bd may hand it back', () => {
    const issues = [bead('bw-rt', { status: 'in_progress', labels: ['dispatch-retrying'], metadata: { dispatch_retry_count: '2' } })];
    assert.strictEqual(item(deriveDispatch(snap({ issues }), PREFS), 'bw-rt').retryCount, 2);
  });

  test('verifyOwed: a fresh handoff since the last verify is owed one, except while it shows verifying', () => {
    const meta = { git_worktree_path: '/wt', handoff_at: '2026-10-09T12:00:00Z' };
    const issues = [
      bead('bw-nm', { status: 'in_progress', labels: ['dispatch-needs-merge'], metadata: meta }),
      bead('bw-vf', { status: 'in_progress', labels: ['dispatch-verifying'], metadata: meta }),
      bead('bw-none', { status: 'in_progress', labels: ['dispatch-needs-merge'] }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    assert.deepStrictEqual(m.items.map((i) => `${i.id}:${i.verifyOwed}`), ['bw-nm:true', 'bw-none:false', 'bw-vf:false']);
  });

  test('the session activity tail rides on in-session, retrying and a live manual claim only', () => {
    const act = { latestAction: { verb: 'Editing', target: 'a.ts' }, recentActions: [{ verb: 'Editing', target: 'a.ts' }], lastOutputAt: NOW - 1000 };
    const issues = [
      bead('bw-a1', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-a2', { status: 'in_progress', labels: ['dispatch-retrying'] }),
      bead('bw-a3', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'c-3' } }),
      bead('bw-a4', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'c-4' } }),
      bead('bw-a5', { status: 'in_progress', labels: ['dispatch-failed'] }),
    ];
    const sessionActivity = new Map(issues.map((i) => [i.id, act]));
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-a1', 'bw-a2', 'bw-a3']), sessionActivity }), PREFS);
    for (const id of ['bw-a1', 'bw-a2', 'bw-a3']) {
      const i = item(m, id);
      assert.deepStrictEqual([i.latestAction, i.recentActions, i.lastOutputAt], [act.latestAction, act.recentActions, act.lastOutputAt], id);
    }
    for (const id of ['bw-a4', 'bw-a5']) {
      const i = item(m, id);
      assert.deepStrictEqual([i.latestAction, i.recentActions, i.lastOutputAt], [undefined, undefined, undefined], id);
    }
  });
});

suite('deriveDispatch: gates, gate labels and the ledger (bw-jztx.5)', () => {
  test('only configured gateLabels gate a bead or raise gate-label; a held bead carrying one raises nothing', () => {
    const issues = [
      bead('bw-plain', { labels: ['frontend'] }),
      bead('bw-gate', { labels: ['needs-design', 'frontend'] }),
      bead('bw-held', { status: 'in_progress', labels: ['dispatch-human', 'needs-design'], metadata: { dispatch_session: 'd-1' } }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set(['bw-held']) }), PREFS);
    assert.deepStrictEqual([item(m, 'bw-plain').state, item(m, 'bw-plain').gateLabels], ['ready', []]);
    assert.deepStrictEqual([item(m, 'bw-gate').state, item(m, 'bw-gate').gateLabels], ['gated', ['needs-design']]);
    assert.deepStrictEqual(m.needsYou, [{ id: 'bw-gate', kind: 'gate-label' }]);
  });

  // bw-qktp AC2: the draft state is gone, but a bead an existing store still labels `draft` must not become dispatch-eligible.
  test('a bead labelled draft in an existing store is held (gated, label gate failing), not ready, whatever gateLabels says', () => {
    const issues = [bead('bw-old', { labels: ['draft'] }), bead('bw-plain')];
    for (const gateLabels of [['needs-design'], []]) {
      const m = deriveDispatch(snap({ issues }), { ...PREFS, gateLabels });
      assert.strictEqual(item(m, 'bw-old').state, 'gated', JSON.stringify(gateLabels));
      assert.deepStrictEqual(item(m, 'bw-old').gates.map((g) => `${g.gate}:${g.ok ? 'ok' : 'fail'}`), ['deps:ok', 'label:fail', 'criteria:ok']);
      assert.strictEqual(item(m, 'bw-plain').state, 'ready');
      assert.ok(!m.queue.includes('bw-old'), 'a held draft is not in the dispatch queue');
    }
  });

  test('ledger.noCriteria counts the open, unheld beads failing the criteria gate, and nothing else', () => {
    const issues = [
      bead('bw-r'),
      bead('bw-noac', { acceptanceCriteria: '' }),
      bead('bw-gate', { labels: ['needs-design'] }),
      bead('bw-w', { dependencies: blocks('bw-r') }),
      bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'] }),
    ];
    assert.strictEqual(deriveDispatch(snap({ issues, liveSessions: new Set(['bw-run']) }), PREFS).ledger.noCriteria, 1);
  });

  test('closedItems lists a closed bead\'s blocks dependencies only, not its parent-child one', () => {
    const issues = [bead('bw-c', { status: 'closed', dependencies: [...blocks('bw-a'), { dependsOnId: 'bw-e', type: 'parent-child' }] })];
    assert.deepStrictEqual(deriveDispatch(snap({ issues }), PREFS).closedItems.map((c) => c.blocks), [['bw-a']]);
  });

  test('landed: closed work only, each once, including beads only snapshot.closed carries', () => {
    const at = (h: number) => new Date(NOW - h * 60 * 60_000).toISOString();
    const t1 = bead('bw-t1', { status: 'closed', closedAt: at(1) });
    const issues = [t1, bead('bw-ep', { issueType: 'epic', status: 'closed', closedAt: at(1) })];
    const closed = [t1, bead('bw-t2', { status: 'closed', closedAt: at(2) })];
    assert.deepStrictEqual(deriveDispatch(snap({ issues, closed }), PREFS).landed.map((l) => l.id), ['bw-t1', 'bw-t2']);
  });

  test('a fix preview treats a held blocker as held: closing a bead advances a waiter whose other blocker is held', () => {
    const issues = [
      bead('bw-z'),
      bead('bw-x', { dependencies: blocks('bw-z') }),
      bead('bw-p'),
      bead('bw-h', { status: 'in_progress', labels: ['dispatch-running'], dependencies: blocks('bw-p') }),
      bead('bw-w', { dependencies: blocks('bw-x', 'bw-h') }),
    ];
    const x = item(deriveDispatch(snap({ issues, liveSessions: new Set(['bw-h']) }), PREFS), 'bw-x');
    assert.deepStrictEqual([x.opens, x.advances], [[], ['bw-w']]);
  });

  test('capstone is the trimmed first line of the epic description, and empty for an epic with none', () => {
    const issues = [bead('bw-ea', { issueType: 'epic', description: '  First line.  \nMore.' }), bead('bw-eb', { issueType: 'epic', description: undefined })];
    assert.deepStrictEqual(deriveDispatch(snap({ issues }), PREFS).epics.map((e) => e.capstone), ['First line.', '']);
  });
});

suite('deriveDispatch: rank tie-breaks and Needs You order (bw-jztx.5)', () => {
  test('among ready beads of equal epic and priority: more unblocks first, then older, then unknown age last; rank follows', () => {
    const created = (days: number) => new Date(NOW - days * DAY).toISOString();
    const issues = [
      bead('bw-t1', { createdAt: undefined }),
      bead('bw-t2', { createdAt: created(0) }),
      bead('bw-t3', { createdAt: created(1) }),
      bead('bw-t4', { createdAt: created(5) }),
      bead('bw-t5', { createdAt: created(0) }),
      bead('bw-wt', { dependencies: blocks('bw-t5') }),
    ];
    const m = deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS);
    const expected = ['bw-t5', 'bw-t4', 'bw-t3', 'bw-t2', 'bw-t1'];
    assert.deepStrictEqual(m.order.epic, expected);
    assert.deepStrictEqual(m.order.priority, expected);
    assert.deepStrictEqual(item(m, 'bw-t5').rank, { epic: 1, priority: 1 });
    assert.deepStrictEqual(item(m, 'bw-t1').rank, { epic: 5, priority: 5 });
  });

  test('within one Needs You kind, more urgent priority first, then id', () => {
    const issues = [
      bead('bw-a', { status: 'in_progress', labels: ['dispatch-failed'], priority: 3 }),
      bead('bw-b', { status: 'in_progress', labels: ['dispatch-failed'], priority: 1 }),
    ];
    assert.deepStrictEqual(deriveDispatch(snap({ issues, liveSessions: new Set() }), PREFS).needsYou.map((n) => n.id), ['bw-b', 'bw-a']);
  });

  test('every Needs You kind, in NEEDS_YOU_ORDER, whatever the ids say', () => {
    const KINDS = [
      'session-lost', 'runner-offline', 'ended-no-handoff', 'stalled', 'session-waiting', 'over-spend', 'no-commit', 'failed', 'blocked',
      'needs-input', 'awaiting-merge', 'merged-unverified', 'cleanup-pending', 'session-dead', 'stale', 'queue-stale', 'gate-label', 'label-conflict',
    ];
    // Ids run against the expected order, so falling back to id order anywhere shows.
    const id = (kind: string) => `bw-k${String(KINDS.length - KINDS.indexOf(kind)).padStart(2, '0')}`;
    const held = (kind: string, labels: string[], over: Partial<Issue> = {}) => bead(id(kind), { status: 'in_progress', labels, ...over });
    const issues = [
      held('session-lost', ['dispatch-running']),
      held('runner-offline', [], { metadata: { [META_DISPATCH_BACKEND]: 'gasCity', 'gc.routed_to': 'agent-1' } }),
      held('ended-no-handoff', ['dispatch-retrying']),
      held('stalled', ['dispatch-running']),
      held('session-waiting', ['dispatch-running']),
      held('over-spend', ['dispatch-running']),
      held('no-commit', ['dispatch-running']),
      held('failed', ['dispatch-failed']),
      held('blocked', ['dispatch-waiting'], { metadata: { waiting_reason: 'blocked' } }),
      held('needs-input', ['dispatch-needs-input']),
      held('awaiting-merge', ['dispatch-needs-merge']),
      held('merged-unverified', ['dispatch-queued'], { metadata: { merged_unverified: 'abc' } }),
      bead(id('cleanup-pending'), { status: 'closed', labels: ['dispatch-cleanup-pending'] }),
      held('session-dead', ['dispatch-human']),
      held('stale', ['dispatch-human'], { updatedAt: new Date(NOW - 10 * DAY).toISOString(), metadata: { dispatch_session: 'd-1' } }),
      held('queue-stale', ['dispatch-queued'], { metadata: { dispatch_sling: new Date(NOW - 180 * 60_000).toISOString() } }),
      bead(id('gate-label'), { labels: ['needs-design'] }),
      held('label-conflict', ['dispatch-queued', 'dispatch-merging']),
    ];
    const live = ['stalled', 'session-waiting', 'over-spend', 'no-commit'].map(id);
    const m = deriveDispatch(
      {
        issues,
        liveSessions: new Set(live),
        stalledIds: new Set([id('stalled')]),
        waitingSessions: new Set([id('session-waiting')]),
        runaway: new Map([
          [id('over-spend'), { kind: 'over-spend' as const, usd: 5, limitUsd: 2 }],
          [id('no-commit'), { kind: 'no-commit' as const, minutes: 90, limitMinutes: 60 }],
        ]),
        reconcileOffers: new Set([id('ended-no-handoff')]),
        unreachableBackends: new Set(['gasCity']),
        now: NOW,
      },
      PREFS,
    );
    assert.deepStrictEqual(m.needsYou.map((n) => `${n.kind}:${n.id}`), KINDS.map((k) => `${k}:${id(k)}`));
  });
});

suite('startGraceLeftMs (bw-aakp): start grace for a dispatch-running bead with no registered session (bw-jztx.5)', () => {
  const running = (startedAt: string) => bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_started_at: startedAt } });

  test('a stamp ten seconds old leaves twenty seconds of grace', () => {
    assert.strictEqual(startGraceLeftMs(running(new Date(NOW - 10_000).toISOString()), new Set(), NOW), SESSION_START_GRACE_MS - 10_000);
  });

  test('a stamp further in the future than the grace gives none, so the bead reads session-lost', () => {
    const future = running(new Date(NOW + 10 * 60_000).toISOString());
    assert.strictEqual(startGraceLeftMs(future, new Set(), NOW), 0);
    assert.strictEqual(item(deriveDispatch(snap({ issues: [future], liveSessions: new Set() }), PREFS), 'bw-s').state, 'session-lost');
  });
});
