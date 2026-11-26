import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { META_SLING } from '../../../dispatch/conventions';
import { StartQueuedResult } from '../../../dispatch/launcher';
import { WaitQueue, WaitQueueGate } from '../../../dispatch/waitQueue';
import type { Hotspots } from '../../../dispatch/hotspots';
import type { CapacityReading } from '../../../dispatch/capacity';
import type { CapacityCost, PeriodCost } from '../../../dispatch/capacityCost';
import { CapacityAsk, GateAnswer, gateKey } from '../../../dispatch/capacityGate';
import { WINDOW_DURATION_MS, capacityOutlook } from '../../../dispatch/capacityOutlook';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: id,
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works.',
    labels: ['dispatch-queued'],
    dependencies: [],
    metadata: { dispatch_wait_reason: 'sessions' },
    ...over,
  };
}

/** A queued bead, slung at `at`. */
const queued = (id: string, at: string, over: Partial<Issue> = {}) => bead(id, { metadata: { dispatch_wait_reason: 'sessions', [META_SLING]: at }, ...over });

const running = (id: string) => bead(id, { labels: ['dispatch-running'] });

/** A fake session registry: starting a bead marks it running (so a second queued bead in the same pass sees the slot taken). */
class FakeLauncher {
  readonly started: string[] = [];
  refuse: Record<string, StartQueuedResult> = {};
  throwFor = new Set<string>();
  constructor(private readonly beads: Issue[]) {}
  async startQueued(id: string): Promise<StartQueuedResult> {
    if (this.throwFor.has(id)) {
      throw new Error(`boom: ${id}`);
    }
    if (this.refuse[id]) {
      return this.refuse[id];
    }
    const b = this.beads.find((x) => x.id === id)!;
    b.labels = ['dispatch-running'];
    this.started.push(id);
    return { started: true };
  }
}

suite('WaitQueue (bw-hjrn.3)', () => {
  test('starts the oldest queued bead first when exactly one slot is free', async () => {
    const beads = [queued('bw-old', '2026-01-01T00:00:00Z'), queued('bw-new', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 1 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-old' }]);
    assert.deepStrictEqual(launcher.started, ['bw-old']);
  });

  test('fills every free slot in one pass, oldest first, and stops at the cap', async () => {
    const beads = [running('bw-r'), queued('bw-c', '2026-01-03T00:00:00Z'), queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 3 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-a' }, { kind: 'started', id: 'bw-b' }]);
    assert.deepStrictEqual(launcher.started, ['bw-a', 'bw-b']);
  });

  test('no free slot: nothing is started, nothing is called', async () => {
    const beads = [running('bw-r1'), running('bw-r2'), queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    assert.deepStrictEqual(await queue.process(beads), []);
    assert.deepStrictEqual(launcher.started, []);
  });

  test('AC3 (bw-eptd.2): a live session waiting on the human, or idle after its handoff, counts against maxSessions', async () => {
    const waiting = bead('bw-w', { labels: ['dispatch-needs-input'] });
    const idle = bead('bw-i', { labels: ['dispatch-needs-merge'] });
    const beads = [waiting, idle, queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const full = new WaitQueue({ launcher, maxSessions: () => 2, liveSessions: () => new Set(['bw-w', 'bw-i']) });
    assert.deepStrictEqual(await full.process(beads), [], 'both slots are held by live sessions');
    assert.deepStrictEqual(launcher.started, []);
    const oneFree = new WaitQueue({ launcher, maxSessions: () => 2, liveSessions: () => new Set(['bw-w']) });
    assert.deepStrictEqual(await oneFree.process(beads), [{ kind: 'started', id: 'bw-a' }], 'the ended one frees its slot');
  });

  test('a running bead with a live session is counted once, not twice', async () => {
    const beads = [running('bw-r'), queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2, liveSessions: () => new Set(['bw-r']) });
    assert.deepStrictEqual(await queue.process(beads), [{ kind: 'started', id: 'bw-a' }]);
  });

  test('re-checks eligibility, ignoring the bead\'s own dispatch-queued label, and skips one that lost its criteria', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z', { acceptanceCriteria: '' }), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    const outcomes = await queue.process(beads);
    assert.strictEqual(outcomes[0].kind, 'ineligible');
    assert.strictEqual(outcomes[0].id, 'bw-a');
    assert.deepStrictEqual(outcomes[1], { kind: 'started', id: 'bw-b' });
    assert.deepStrictEqual(launcher.started, ['bw-b']);
  });

  test('a launcher refusal (lost the race for the slot) is reported, not thrown; the bead stays queued', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    launcher.refuse['bw-a'] = { started: false, reason: 'cap', message: '1 of 1 sessions already running (beadweaver.lite.maxSessions)' };
    const queue = new WaitQueue({ launcher, maxSessions: () => 1 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'still-queued', id: 'bw-a', reason: '1 of 1 sessions already running (beadweaver.lite.maxSessions)' }]);
  });

  test('bw-ayyu: a still-queued line is reported once per change of the bead\'s own reason, not once per pass', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const lines: string[] = [];
    const queue = new WaitQueue({ launcher, maxSessions: () => 1, report: (m) => lines.push(m) });
    // The holder's state is in the message, and changes each pass; the bead's own reason (pool:gpu) does not.
    for (const state of ['running', 'verifying', 'needs-merge']) {
      launcher.refuse['bw-a'] = { started: false, reason: 'pool', message: `pool "gpu" has no free unit (1/1 in use; held by bw-x (${state}))`, waitReason: 'pool:gpu' };
      // The launcher stores the reason it refused with, so the next snapshot carries it (bw-nyne: an unchanged snapshot is not re-run).
      beads[0].metadata = { ...beads[0].metadata, dispatch_wait_reason: 'pool:gpu' };
      await queue.process(beads);
    }
    assert.strictEqual(lines.length, 1, lines.join('\n'));
    beads[0].metadata = { ...beads[0].metadata, dispatch_wait_reason: 'sessions' };
    launcher.refuse['bw-a'] ={ started: false, reason: 'cap', message: '1 of 1 sessions already running (beadweaver.lite.maxSessions)', waitReason: 'sessions' };
    await queue.process(beads);
    assert.strictEqual(lines.length, 2, 'a changed own reason is reported again');
  });

  test('a launcher throw becomes an error outcome for that bead; the pass continues to the next', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    launcher.throwFor.add('bw-a');
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'error', id: 'bw-a', message: 'boom: bw-a' }, { kind: 'started', id: 'bw-b' }]);
  });

  test('a call while a pass runs queues one trailing pass over the newest snapshot (matching MergeQueue\'s own contract)', async () => {
    const bwA = queued('bw-a', '2026-01-01T00:00:00Z');
    const bwB = queued('bw-b', '2026-01-02T00:00:00Z');
    // The launcher must know about bw-b from the start: it is only in the snapshot the second, trailing call passes.
    const launcher = new FakeLauncher([bwA, bwB]);
    let resolveStart!: () => void;
    const gate = new Promise<void>((r) => (resolveStart = r));
    const realStart = launcher.startQueued.bind(launcher);
    launcher.startQueued = async (id: string) => {
      await gate;
      return realStart(id);
    };
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    const first = queue.process([bwA]);
    assert.ok(queue.busy());
    const second = queue.process([bwA, bwB]);
    resolveStart();
    const [firstOutcomes, secondOutcomes] = await Promise.all([first, second]);
    assert.deepStrictEqual(firstOutcomes, secondOutcomes, 'both calls resolve to the same combined run');
    // bw-b was not in the first call's snapshot; it is only picked up because the trailing pass re-reads the newest one.
    assert.deepStrictEqual(firstOutcomes, [{ kind: 'started', id: 'bw-a' }, { kind: 'started', id: 'bw-b' }]);
    assert.ok(!queue.busy());
  });

  test('a still-blocked queued bead is skipped without calling the launcher or reporting it; an unblocked one behind it gets the slot (bw-fuzw)', async () => {
    const blocker = bead('bw-x', { status: 'open', labels: [] });
    const blocked = queued('bw-a', '2026-01-01T00:00:00Z', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] });
    const beads = [blocker, blocked, queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const reports: string[] = [];
    const queue = new WaitQueue({ launcher, maxSessions: () => 1, report: (m) => reports.push(m) });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-b' }]);
    assert.deepStrictEqual(launcher.started, ['bw-b']);
    assert.ok(!reports.some((r) => r.includes('bw-a')), `no report for the blocked bead: ${reports.join(' | ')}`);
  });

  test('a queued bead blocked only through its parent or grandparent is skipped while that blocker is open, and started once it closes (bw-ukrn)', async () => {
    const blocker = bead('bw-x', { status: 'open', labels: [] });
    const top = bead('bw-top', { status: 'open', issueType: 'epic', labels: [], dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] });
    const mid = bead('bw-mid', { status: 'open', issueType: 'epic', labels: [], parent: 'bw-top' });
    const viaParent = queued('bw-p', '2026-01-01T00:00:00Z', { parent: 'bw-top' });
    const viaGrandparent = queued('bw-g', '2026-01-02T00:00:00Z', { parent: 'bw-mid' });
    const beads = [blocker, top, mid, viaParent, viaGrandparent, queued('bw-b', '2026-01-03T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 3 });
    assert.deepStrictEqual(await queue.process(beads), [{ kind: 'started', id: 'bw-b' }]);
    blocker.status = 'closed';
    assert.deepStrictEqual(await queue.process(beads), [{ kind: 'started', id: 'bw-p' }, { kind: 'started', id: 'bw-g' }]);
  });

  test('a queued bead whose blocker has closed, or dropped out of the list, is started (bw-fuzw)', async () => {
    const beads = [
      bead('bw-x', { status: 'closed', labels: [] }),
      queued('bw-a', '2026-01-01T00:00:00Z', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] }),
      queued('bw-b', '2026-01-02T00:00:00Z', { dependencies: [{ dependsOnId: 'bw-gone', type: 'blocks' }] }),
    ];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    assert.deepStrictEqual(await queue.process(beads), [{ kind: 'started', id: 'bw-a' }, { kind: 'started', id: 'bw-b' }]);
  });

  test('a held queued bead is not started; an unheld one behind it still gets the slot (bw-eptd.5)', async () => {
    const held = queued('bw-held', '2026-01-01T00:00:00Z', { labels: ['dispatch-queued', 'hold'] });
    const beads = [held, queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-b' }]);
    assert.deepStrictEqual(launcher.started, ['bw-b']);
  });

  test('closed beads are never started even if mislabelled', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z', { status: 'closed' })];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 5 });
    assert.deepStrictEqual(await queue.process(beads), []);
  });
});

const NOW = Date.parse('2026-10-24T12:00:00Z');
const RESERVE = { windowPercent: 15, weekPercent: 10 };
const noBasis: PeriodCost = { basisCount: 0, ownUse: 0, ownUseIntervals: 0 };

/** A window `used`% used, half through; a typical bead costs `share` (so 30 + 60 crosses the 85% reserve start). */
class FakeGate implements WaitQueueGate {
  answers: Record<string, GateAnswer> = {};
  asks: CapacityAsk[] = [];
  holds: { id: string; reason: string }[] = [];
  spent: string[] = [];
  cleared = 0;
  constructor(
    public used = 30,
    public share: number | undefined = 60,
    public now = NOW,
  ) {}
  input() {
    const window = { utilization: this.used, resetsAt: new Date(NOW + WINDOW_DURATION_MS / 2).toISOString() };
    const reading: CapacityReading = { window, week: undefined, observedAt: new Date(NOW).toISOString(), sessionId: 'probe' };
    const cost: CapacityCost = { window: this.share === undefined ? noBasis : { ...noBasis, basisCount: 5, typicalShare: this.share }, week: noBasis };
    return { outlook: capacityOutlook(reading, RESERVE, this.now), cost, now: this.now, answers: this.answers, ...(this.extra ? { extra: this.extra } : {}) };
  }
  extra: { enabled: boolean; typicalBeadCost?: number; currency?: string } | undefined;
  async hold(id: string, reason: string) {
    this.holds.push({ id, reason });
  }
  raiseAsk(ask: CapacityAsk) {
    this.asks.push(ask);
  }
  spend(key: string) {
    this.spent.push(key);
  }
  clearAsk() {
    this.cleared++;
  }
}
const resetISO = new Date(NOW + WINDOW_DURATION_MS / 2).toISOString();

suite('WaitQueue extra-usage gate (bw-stxq.5)', () => {
  const two = () => [queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];
  const reserveKey = gateKey('window', Date.parse(resetISO));

  test('AC2: with no answer to the extra-usage ask, nothing starts and every bead stays queued with the window: reason', async () => {
    const beads = two();
    const launcher = new FakeLauncher(beads);
    const gate = new FakeGate(30, 80); // 30 + 80 crosses 100
    gate.extra = { enabled: true, typicalBeadCost: 4, currency: 'USD' };
    gate.answers[reserveKey] = { choice: 'continue' }; // the reserve is answered; only extra usage is left to ask
    const outcomes = await new WaitQueue({ launcher, maxSessions: () => 5, gate }).process(beads);
    assert.deepStrictEqual(launcher.started, []);
    assert.strictEqual(gate.asks.length, 1, 'one ask, not one per bead');
    assert.match(gate.asks[0].text, /extra usage/);
    assert.strictEqual(gate.asks[0].key, `extra-${reserveKey}`);
    assert.deepStrictEqual(gate.holds, [
      { id: 'bw-a', reason: `window:${resetISO}` },
      { id: 'bw-b', reason: `window:${resetISO}` },
    ]);
    assert.deepStrictEqual(outcomes.map((o) => o.kind), ['asked', 'held', 'held']);
  });

  test('answered Continue: the beads start; with extra usage off the reserve answer alone is enough', async () => {
    const beads = two();
    const gate = new FakeGate(30, 80);
    gate.extra = { enabled: true, typicalBeadCost: 4 };
    gate.answers[reserveKey] = { choice: 'continue' };
    gate.answers[`extra-${reserveKey}`] = { choice: 'continue' };
    const answered = await new WaitQueue({ launcher: new FakeLauncher(beads), maxSessions: () => 5, gate }).process(beads);
    assert.deepStrictEqual(answered.map((o) => o.kind), ['started', 'started']);

    const off = new FakeGate(30, 80);
    off.answers[reserveKey] = { choice: 'continue' };
    const offBeads = two();
    const outcomes = await new WaitQueue({ launcher: new FakeLauncher(offBeads), maxSessions: () => 5, gate: off }).process(offBeads);
    assert.deepStrictEqual(outcomes.map((o) => o.kind), ['started', 'started']);
  });
});

suite('WaitQueue capacity gate (bw-yjdk.4)', () => {
  const two = () => [queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];

  test('AC2: a pass that would go over starts nothing, writes the window: reason on every waiting bead and raises exactly one ask', async () => {
    const beads = two();
    const launcher = new FakeLauncher(beads);
    const gate = new FakeGate();
    const queue = new WaitQueue({ launcher, maxSessions: () => 5, gate });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(launcher.started, []);
    assert.strictEqual(gate.asks.length, 1, 'one ask for the pass, not one per bead');
    assert.match(gate.asks[0].text, /Starting the next 2 would run out the window/);
    assert.deepStrictEqual(gate.holds, [
      { id: 'bw-a', reason: `window:${resetISO}` },
      { id: 'bw-b', reason: `window:${resetISO}` },
    ]);
    assert.deepStrictEqual(
      outcomes.map((o) => o.kind),
      ['asked', 'held', 'held'],
    );
  });

  test('AC2: Continue resumes the pass; with no answer the beads stay queued (still held on the next pass, no second ask for the same key is needed)', async () => {
    const beads = two();
    const launcher = new FakeLauncher(beads);
    const gate = new FakeGate();
    const queue = new WaitQueue({ launcher, maxSessions: () => 5, gate });
    await queue.process(beads);
    assert.deepStrictEqual(launcher.started, [], 'no answer: nothing starts');
    gate.answers[gate.asks[0].key] = { choice: 'continue' };
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-a' }, { kind: 'started', id: 'bw-b' }]);
    assert.ok(gate.cleared > 0, 'the ask is withdrawn once the pass has nothing to ask');
  });

  test('Continue just this one starts one bead and spends the answer; Hold keeps both queued', async () => {
    const one = two();
    const gate = new FakeGate(30, 30);
    gate.answers[gateKey('window', Date.parse(resetISO))] = { choice: 'continue-one' };
    const launcher = new FakeLauncher(one);
    const outcomes = await new WaitQueue({ launcher, maxSessions: () => 5, gate }).process(one);
    // 30 + 30 = 60 fits, so no answer is needed for the first; the second (30 + 60 = 90) crosses and uses the answer.
    assert.deepStrictEqual(outcomes.map((o) => o.kind), ['started', 'started']);
    assert.deepStrictEqual(gate.spent, [gateKey('window', Date.parse(resetISO))]);

    const held = two();
    const holdGate = new FakeGate();
    holdGate.answers[gateKey('window', Date.parse(resetISO))] = { choice: 'hold' };
    const heldLauncher = new FakeLauncher(held);
    await new WaitQueue({ launcher: heldLauncher, maxSessions: () => 5, gate: holdGate }).process(held);
    assert.deepStrictEqual(heldLauncher.started, []);
    assert.strictEqual(holdGate.asks.length, 0, 'an explicit Hold does not ask again');
  });

  test('AC3: after the reset time, held beads start with no answer', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z', { metadata: { dispatch_wait_reason: `window:${resetISO}`, [META_SLING]: '2026-01-01T00:00:00Z' } })];
    const launcher = new FakeLauncher(beads);
    const gate = new FakeGate(90, 60, Date.parse(resetISO) + 1000); // the reading is from before the reset; its period has now reset
    const outcomes = await new WaitQueue({ launcher, maxSessions: () => 5, gate }).process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-a' }]);
    assert.strictEqual(gate.asks.length, 0);
  });

  test('AC4: a running bead is never stopped or touched by the gate', async () => {
    const beads = [running('bw-r'), queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const gate = new FakeGate(95, 60); // already over
    const outcomes = await new WaitQueue({ launcher, maxSessions: () => 5, gate }).process(beads);
    assert.deepStrictEqual(launcher.started, []);
    assert.ok(!gate.holds.some((h) => h.id === 'bw-r'), 'no wait reason is written on the running bead');
    assert.ok(outcomes.every((o) => o.id !== 'bw-r'));
    assert.deepStrictEqual(beads[0].labels, ['dispatch-running'], 'its labels are untouched');
  });

  test('a bead already carrying the wait reason is not rewritten on every pass', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z', { metadata: { dispatch_wait_reason: `window:${resetISO}`, [META_SLING]: '2026-01-01T00:00:00Z' } })];
    const gate = new FakeGate();
    await new WaitQueue({ launcher: new FakeLauncher(beads), maxSessions: () => 5, gate }).process(beads);
    assert.deepStrictEqual(gate.holds, []);
  });

  test('no capacity reading: the gate has nothing to go on and the bead starts', async () => {
    const beads = two();
    const launcher = new FakeLauncher(beads);
    const gate = new FakeGate();
    gate.input = () => undefined as never;
    const outcomes = await new WaitQueue({ launcher, maxSessions: () => 5, gate }).process(beads);
    assert.deepStrictEqual(outcomes.map((o) => o.kind), ['started', 'started']);
  });
});

suite('wait queue overlap preference (bw-yjdk.8)', () => {
  const HOT = 'src/hot.ts';
  /** Footprints by bead id; a bead absent has none. */
  const overlapDeps = (fp: Record<string, string[]>, opts: { enabled?: boolean; hot?: Hotspots } = {}) => {
    const reasons: { id: string; reason: string }[] = [];
    return {
      reasons,
      overlap: {
        enabled: () => opts.enabled ?? true,
        footprint: async (i: Issue) => fp[i.id] ?? [],
        hot: async () => opts.hot ?? (new Set([HOT]) as Hotspots),
        setReason: async (id: string, reason: string) => {
          reasons.push({ id, reason });
        },
      },
    };
  };
  const setup = (fp: Record<string, string[]>, opts: { enabled?: boolean; hot?: Hotspots } = {}) => {
    const beads = [running('bw-r'), queued('bw-old', '2026-01-01T00:00:00Z'), queued('bw-new', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const o = overlapDeps(fp, opts);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2, overlap: o.overlap });
    return { beads, launcher, queue, reasons: o.reasons };
  };

  test('an overlapping bead is skipped for a non-overlapping one, and its wait reason names the file and the bead (AC1, AC2)', async () => {
    const { beads, launcher, queue, reasons } = setup({ 'bw-r': [HOT], 'bw-old': [HOT], 'bw-new': ['src/other.ts'] });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-new' }]);
    assert.deepStrictEqual(launcher.started, ['bw-new']);
    assert.deepStrictEqual(reasons, [{ id: 'bw-old', reason: `overlap:${HOT} with bw-r` }]);
  });

  test('every queued bead overlapping: the oldest starts anyway', async () => {
    const { beads, launcher, queue } = setup({ 'bw-r': [HOT], 'bw-old': [HOT], 'bw-new': [HOT] });
    await queue.process(beads);
    assert.deepStrictEqual(launcher.started, ['bw-old']);
  });

  test('an overlap on a file that is not hot does not count', async () => {
    const { beads, launcher, queue } = setup({ 'bw-r': ['src/a.ts'], 'bw-old': ['src/a.ts'], 'bw-new': ['src/b.ts'] });
    await queue.process(beads);
    assert.deepStrictEqual(launcher.started, ['bw-old']);
  });

  test('a bead skipped 3 times goes next regardless of overlap', async () => {
    const beads = [running('bw-r'), queued('bw-old', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const o = overlapDeps({ 'bw-r': [HOT], 'bw-old': [HOT] });
    const queue = new WaitQueue({ launcher, maxSessions: () => 2, overlap: o.overlap });
    for (let n = 1; n <= 3; n++) {
      // each round a fresh non-overlapping bead is queued behind it and starts first
      const fresh = queued(`bw-f${n}`, `2026-01-0${n + 1}T00:00:00Z`);
      beads.push(fresh);
      const before = launcher.started.length;
      await queue.process(beads);
      assert.deepStrictEqual(launcher.started.slice(before), [`bw-f${n}`], `round ${n}`);
      // the started bead finishes, freeing its slot
      beads.find((b) => b.id === `bw-f${n}`)!.status = 'closed';
    }
    const fourth = queued('bw-f4', '2026-01-09T00:00:00Z');
    beads.push(fourth);
    const before = launcher.started.length;
    await queue.process(beads);
    assert.deepStrictEqual(launcher.started.slice(before), ['bw-old'], 'skipped 3 times: goes next');
  });

  test('preferNonOverlapping off restores oldest-first', async () => {
    const { beads, launcher, queue, reasons } = setup({ 'bw-r': [HOT], 'bw-old': [HOT], 'bw-new': ['src/other.ts'] }, { enabled: false });
    await queue.process(beads);
    assert.deepStrictEqual(launcher.started, ['bw-old']);
    assert.deepStrictEqual(reasons, []);
  });
});

suite('wait queue decides still-waiting from the snapshot (bw-nyne)', () => {
  /** A launcher that counts every call: each call stands for the two bd processes (show + list) the real one spawns. */
  class CountingLauncher extends FakeLauncher {
    calls = 0;
    override async startQueued(id: string): Promise<StartQueuedResult> {
      this.calls++;
      return super.startQueued(id);
    }
  }
  const pooled = (id: string, at: string, over: Partial<Issue> = {}) => queued(id, at, { labels: ['dispatch-queued', 'pool:gpu'], ...over });
  const holder = () => bead('bw-h', { labels: ['dispatch-running', 'pool:gpu'] });
  const poolDeps = () => ({ sizes: () => ({ gpu: 1 }) });

  test('AC1: pool full, cap reached and blocked each leave the bead waiting with zero launcher (bd) calls', async () => {
    const blocker = bead('bw-x', { status: 'open', labels: [] });
    const blocked = queued('bw-b', '2026-01-01T00:00:00Z', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] });
    const pool = pooled('bw-p', '2026-01-02T00:00:00Z');
    const beads = [blocker, holder(), blocked, pool];
    const launcher = new CountingLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 5, pools: poolDeps() });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes.map((o) => [o.kind, o.id]), [['still-queued', 'bw-p']]);
    const capped = new WaitQueue({ launcher, maxSessions: () => 1 });
    assert.deepStrictEqual(await capped.process(beads), []);
    assert.strictEqual(launcher.calls, 0);
  });

  test('AC2: a pass over the same inputs as the last does nothing and reports nothing; a changed input runs again', async () => {
    const pool = pooled('bw-p', '2026-01-02T00:00:00Z');
    const beads = [holder(), pool];
    const launcher = new CountingLauncher(beads);
    const lines: string[] = [];
    const queue = new WaitQueue({ launcher, maxSessions: () => 5, report: (m) => lines.push(m), pools: poolDeps() });
    await queue.process(beads);
    assert.strictEqual(lines.length, 1);
    pool.metadata = { ...pool.metadata, dispatch_wait_reason: 'pool:gpu' };
    await queue.process(beads); // the stored reason changed: one more pass, which reports nothing new
    const again = await queue.process([...beads, bead('bw-unrelated', { status: 'open', labels: [] })]);
    assert.deepStrictEqual(again, [], 'an unrelated bead changes nothing the queue reads');
    assert.strictEqual(lines.length, 1);
    // The holder merges: the pool frees, the digest differs, the bead is offered to the launcher.
    const freed = await queue.process([bead('bw-h', { status: 'closed', labels: [] }), pool]);
    assert.deepStrictEqual(freed, [{ kind: 'started', id: 'bw-p' }]);
  });

  test('AC3: the snapshot says free but the launcher\'s fresh read says full: asked once, not started', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new CountingLauncher(beads);
    launcher.refuse['bw-a'] = { started: false, reason: 'cap', message: '1 of 1 sessions already running (beadweaver.lite.maxSessions)', waitReason: 'sessions' };
    const queue = new WaitQueue({ launcher, maxSessions: () => 1, pools: poolDeps() });
    const outcomes = await queue.process(beads);
    assert.strictEqual(launcher.calls, 1);
    assert.deepStrictEqual(launcher.started, []);
    assert.strictEqual(outcomes[0].kind, 'still-queued');
  });

  test('an error or a start is never skipped as unchanged: the next pass over the same snapshot retries', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new CountingLauncher(beads);
    launcher.throwFor.add('bw-a');
    const queue = new WaitQueue({ launcher, maxSessions: () => 1 });
    assert.strictEqual((await queue.process(beads))[0].kind, 'error');
    launcher.throwFor.clear();
    assert.deepStrictEqual(await queue.process(beads), [{ kind: 'started', id: 'bw-a' }]);
  });
});

suite('wait queue bd spawns during a busy dispatch (bw-nyne AC4)', () => {
  test('3 queued beads, pool full, 30 snapshot changes: before = 2 bd spawns x 3 beads x 30; after = 0', async () => {
    const pooled = (id: string, at: string) => queued(id, at, { labels: ['dispatch-queued', 'pool:gpu'], metadata: { dispatch_wait_reason: 'pool:gpu', [META_SLING]: at } });
    const beads = [bead('bw-h', { labels: ['dispatch-running', 'pool:gpu'] }), pooled('bw-a', '2026-01-01T00:00:00Z'), pooled('bw-b', '2026-01-02T00:00:00Z'), pooled('bw-c', '2026-01-03T00:00:00Z')];
    let launcherCalls = 0;
    const queue = new WaitQueue({
      launcher: { startQueued: async () => (launcherCalls++, { started: false, reason: 'pool', message: 'full' } as StartQueuedResult) },
      maxSessions: () => 5,
      pools: { sizes: () => ({ gpu: 1 }) },
    });
    for (let n = 0; n < 30; n++) {
      await queue.process([...beads, bead(`bw-noise-${n}`, { status: 'open', labels: [] })]);
    }
    const before = launcherCalls === 0 ? 2 * 3 * 30 : launcherCalls * 2;
    assert.strictEqual(launcherCalls, 0, `after: 0 bd spawns over 30 snapshot changes (before the change: ${before})`);
  });
});
