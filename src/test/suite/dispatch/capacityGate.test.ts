import * as assert from 'assert';
import type { CapacityReading, CapacityWindow } from '../../../dispatch/capacity';
import type { CapacityCost, PeriodCost } from '../../../dispatch/capacityCost';
import { decideGate, GateAnswer, gateKey } from '../../../dispatch/capacityGate';
import { WEEK_DURATION_MS, WINDOW_DURATION_MS, capacityOutlook } from '../../../dispatch/capacityOutlook';

const NOW = Date.parse('2026-10-24T12:00:00Z');
const RESERVE = { windowPercent: 15, weekPercent: 10 };

const period = (utilization: number, elapsed: number, durationMs: number): CapacityWindow => ({
  utilization,
  resetsAt: new Date(NOW + (1 - elapsed) * durationMs).toISOString(),
});
const reading = (parts: Partial<Pick<CapacityReading, 'window' | 'week'>>): CapacityReading => ({ window: parts.window, week: parts.week, observedAt: new Date(NOW).toISOString(), sessionId: 'probe' });
const noBasis: PeriodCost = { basisCount: 0, ownUse: 0, ownUseIntervals: 0 };
const costOf = (windowShare?: number, weekShare?: number): CapacityCost => ({
  window: windowShare === undefined ? noBasis : { ...noBasis, basisCount: 5, typicalShare: windowShare },
  week: weekShare === undefined ? noBasis : { ...noBasis, basisCount: 5, typicalShare: weekShare },
});

/** A window `elapsed` through, `used` percent used (reserve starts at 85); the week is not reported. */
const gate = (used: number, elapsed: number, cost: CapacityCost | undefined, answers: Record<string, GateAnswer> = {}, now = NOW) =>
  decideGate({
    outlook: capacityOutlook(reading({ window: period(used, elapsed, WINDOW_DURATION_MS) }), RESERVE, now),
    cost,
    now,
    answers,
    waiting: 3,
  });
const windowKey = (used = 30, elapsed = 0.5) => gateKey('window', Date.parse(period(used, elapsed, WINDOW_DURATION_MS).resetsAt));

suite('capacityGate (bw-yjdk.4)', () => {
  test('under the limit: start', () => {
    assert.deepStrictEqual(gate(30, 0.5, costOf(10)), { kind: 'start' }); // 30 + 10 = 40, projected 60
  });

  test('no reading, or a period the reading does not report: start', () => {
    assert.deepStrictEqual(decideGate({ outlook: capacityOutlook(undefined, RESERVE, NOW), now: NOW, answers: {}, waiting: 1 }), { kind: 'start' });
    assert.deepStrictEqual(
      decideGate({ outlook: capacityOutlook(reading({ week: period(10, 0.5, WEEK_DURATION_MS) }), RESERVE, NOW), now: NOW, answers: {}, waiting: 1 }),
      { kind: 'start' },
    );
  });

  test('over by the bead cost: ask, naming the period, the count and the three answers', () => {
    const d = gate(30, 0.5, costOf(60)); // 30 + 60 = 90 > 85
    assert.strictEqual(d.kind, 'ask');
    if (d.kind === 'ask') {
      assert.strictEqual(d.ask.period, 'window');
      assert.strictEqual(d.ask.waiting, 3);
      assert.strictEqual(d.ask.costUnknown, false);
      assert.match(d.ask.text, /Starting the next 3 would run out the window/);
      assert.match(d.ask.text, /Continue \/ Continue just this one \/ Hold until reset/);
      assert.strictEqual(d.ask.key, windowKey());
    }
  });

  test('already over the reserve: ask, and say so', () => {
    const d = gate(90, 0.5, costOf(1));
    assert.strictEqual(d.kind, 'ask');
    if (d.kind === 'ask') {
      assert.match(d.ask.text, /already past the user’s reserve/);
    }
  });

  test('no cost basis: still asks when the projection alone is over, and says the cost is unknown', () => {
    const d = gate(60, 0.5, costOf(undefined)); // projected 120% > 85
    assert.strictEqual(d.kind, 'ask');
    if (d.kind === 'ask') {
      assert.strictEqual(d.ask.costUnknown, true);
      assert.match(d.ask.text, /not known yet/);
    }
    assert.deepStrictEqual(gate(30, 0.5, costOf(undefined)), { kind: 'start' }, 'a projection that stays under the reserve does not ask without a cost');
  });

  test('answer given: Continue starts, Hold holds with the window: reason, Continue just this one starts and spends', () => {
    const key = windowKey(30);
    assert.deepStrictEqual(gate(30, 0.5, costOf(60), { [key]: { choice: 'continue' } }), { kind: 'start' });
    assert.deepStrictEqual(gate(30, 0.5, costOf(60), { [key]: { choice: 'hold' } }), { kind: 'hold', reason: `window:${key.slice('window:'.length)}` });
    assert.deepStrictEqual(gate(30, 0.5, costOf(60), { [key]: { choice: 'continue-one' } }), { kind: 'start', spend: key });
  });

  test('a spent Continue just this one asks again rather than holding silently', () => {
    const key = windowKey(30);
    assert.strictEqual(gate(30, 0.5, costOf(60), { [key]: { choice: 'continue-one', spent: true } }).kind, 'ask');
  });

  test('an answer expires at the reset: the next period (a new reset time) asks again, and a stale reading past its reset starts', () => {
    const lastPeriod = gateKey('window', NOW - 1000);
    assert.strictEqual(gate(30, 0.5, costOf(60), { [lastPeriod]: { choice: 'hold' } }).kind, 'ask');
    // The reading's own reset has passed (now is after resetsAt): nothing to protect, held beads start with no answer.
    const reset = Date.parse(period(90, 0.5, WINDOW_DURATION_MS).resetsAt);
    assert.deepStrictEqual(gate(90, 0.5, costOf(60), {}, reset + 1000), { kind: 'start' });
  });

  test('beads already started this pass count against the reading', () => {
    const outlook = capacityOutlook(reading({ window: period(30, 0.5, WINDOW_DURATION_MS) }), RESERVE, NOW);
    const input = { outlook, cost: costOf(25), now: NOW, answers: {}, waiting: 2 };
    assert.deepStrictEqual(decideGate({ ...input, startedThisPass: 0 }), { kind: 'start' }); // 55
    assert.strictEqual(decideGate({ ...input, startedThisPass: 2 }).kind, 'ask'); // 30 + 3*25 = 105
  });

  test('week asks first when both periods are over, and its hold wins', () => {
    const outlook = capacityOutlook(reading({ window: period(30, 0.5, WINDOW_DURATION_MS), week: period(30, 0.5, WEEK_DURATION_MS) }), RESERVE, NOW);
    const d = decideGate({ outlook, cost: costOf(60, 70), now: NOW, answers: {}, waiting: 1 });
    assert.strictEqual(d.kind === 'ask' && d.ask.period, 'week');
  });
});

suite('capacityGate: extra usage (bw-stxq.5)', () => {
  const EXTRA = { enabled: true, typicalBeadCost: 4, currency: 'USD' };
  /** A window half through at 30% used; the reserve ask for it is already answered Continue, so only the extra-usage ask is left. */
  const extraGate = (share: number | undefined, extra: typeof EXTRA | undefined, answers: Record<string, GateAnswer> = {}) =>
    decideGate({
      outlook: capacityOutlook(reading({ window: period(30, 0.5, WINDOW_DURATION_MS) }), RESERVE, NOW),
      cost: costOf(share),
      now: NOW,
      answers: { [windowKey()]: { choice: 'continue' }, ...answers },
      waiting: 2,
      ...(extra ? { extra } : {}),
    });
  const extraKey = () => `extra-${windowKey()}`;

  test('AC1: crossing the limit with extra usage on asks, naming the estimated extra cost, once per period', () => {
    const d = extraGate(80, EXTRA); // 30 + 80 = 110: a tenth of the bead (10 of 80 points) is extra, 1/8 of $4.00
    assert.strictEqual(d.kind, 'ask');
    if (d.kind === 'ask') {
      assert.strictEqual(d.ask.key, extraKey());
      assert.strictEqual(d.ask.period, 'window');
      assert.match(d.ask.text, /extra usage/i);
      assert.match(d.ask.text, /about \$0\.50/);
    }
    // Answered for this period: it does not ask again.
    assert.deepStrictEqual(extraGate(80, EXTRA, { [extraKey()]: { choice: 'continue' } }), { kind: 'start' });
  });

  test('AC1: the answer lasts until the period resets: a new reset time asks again', () => {
    const lastPeriod = `extra-${gateKey('window', NOW - 1000)}`;
    assert.strictEqual(extraGate(80, EXTRA, { [lastPeriod]: { choice: 'continue' } }).kind, 'ask');
  });

  test('extra usage off, or not crossing the limit: no extra-usage ask', () => {
    assert.deepStrictEqual(extraGate(80, undefined), { kind: 'start' });
    assert.deepStrictEqual(extraGate(80, { ...EXTRA, enabled: false }), { kind: 'start' });
    assert.deepStrictEqual(extraGate(60, EXTRA), { kind: 'start' }); // 90: past the reserve, not past the limit
  });

  test('a bead with no cost basis or no typical dollar cost still asks, and says the cost is not known', () => {
    const noDollars = extraGate(80, { ...EXTRA, typicalBeadCost: undefined as never });
    assert.strictEqual(noDollars.kind, 'ask');
    if (noDollars.kind === 'ask') {
      assert.match(noDollars.ask.text, /cost is not known/);
    }
  });

  test('Hold until reset holds with the period reset as the wait reason; Continue just this one starts and spends', () => {
    assert.deepStrictEqual(extraGate(80, EXTRA, { [extraKey()]: { choice: 'hold' } }), { kind: 'hold', reason: `window:${windowKey().slice('window:'.length)}` });
    assert.deepStrictEqual(extraGate(80, EXTRA, { [extraKey()]: { choice: 'continue-one' } }), { kind: 'start', spend: extraKey() });
    assert.strictEqual(extraGate(80, EXTRA, { [extraKey()]: { choice: 'continue-one', spent: true } }).kind, 'ask');
  });
});
