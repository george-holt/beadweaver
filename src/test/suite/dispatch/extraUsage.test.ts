import * as assert from 'assert';
import type { CapacityReading } from '../../../dispatch/capacity';
import type { CostTimelineEntry } from '../../../dispatch/costTimeline';
import { extraUsageCostOf, extraUsageText } from '../../../dispatch/extraUsage';

const at = (minute: number): string => new Date(Date.parse('2026-11-01T10:00:00Z') + minute * 60_000).toISOString();
const ms = (minute: number): number => Date.parse(at(minute));

/** A reading at `minute`; `credits` in cents; `window` is the 5-hour utilization. */
const reading = (minute: number, credits: number | undefined, window = 50): CapacityReading => ({
  window: { utilization: window, resetsAt: at(600) },
  week: { utilization: 20, resetsAt: at(6000) },
  observedAt: at(minute),
  sessionId: 'probe',
  extraUsage: { isEnabled: true, monthlyLimit: 5000, usedCredits: credits, utilization: undefined, currency: 'USD' },
});

const call = (minute: number, costUsd: number | undefined): CostTimelineEntry => ({
  timestamp: at(minute), model: 'm', inputTokens: 1, outputTokens: 1, thinkingTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0,
  costUsd, toolName: undefined, stopReason: undefined, isSubagent: false, toolResultSize: undefined,
});

suite('extraUsage', () => {
  test('a bead that never crossed has no extra cost at all, not $0', () => {
    const readings = [reading(0, 0), reading(10, 0), reading(20, 0)];
    assert.strictEqual(extraUsageCostOf([call(5, 1), call(15, 1)], readings, ms(0), ms(30)), undefined);
  });

  test('the extra cost is the list-price cost of the calls after extra usage began, a crossing mid-session included', () => {
    // used_credits is 0 at minute 10 and 150 cents at minute 20: the crossing is somewhere in 10-20, so calls from minute 10 on count.
    const readings = [reading(0, 0), reading(10, 0), reading(20, 150)];
    const calls = [call(5, 4), call(12, 0.5), call(18, 0.25), call(19, undefined)];
    const e = extraUsageCostOf(calls, readings, ms(0), ms(30))!;
    assert.strictEqual(e.beganAt, at(10));
    assert.strictEqual(e.attributedUsd, 0.75, 'the call before the crossing is not extra usage, an unpriced call adds nothing');
  });

  test('the window at 100% with extra usage on begins extra usage at that reading', () => {
    const readings = [reading(0, 0, 80), reading(10, 0, 100), reading(20, 0, 100)];
    const e = extraUsageCostOf([call(5, 3), call(12, 2)], readings, ms(0), ms(30))!;
    assert.strictEqual(e.beganAt, at(10));
    assert.strictEqual(e.attributedUsd, 2);
  });

  test('a bead launched with the plan already used up counts all its calls', () => {
    const readings = [reading(0, 0, 100), reading(10, 0, 100)];
    const e = extraUsageCostOf([call(6, 1), call(8, 1)], readings, ms(5), ms(30))!;
    assert.strictEqual(e.beganAt, at(5));
    assert.strictEqual(e.attributedUsd, 2);
  });

  test('used_credits is shown and the difference is labelled unattributed', () => {
    // 150 cents moved in the span but the attributed calls add up to $0.75.
    const readings = [reading(0, 0), reading(10, 0), reading(20, 150)];
    const e = extraUsageCostOf([call(12, 0.5), call(18, 0.25)], readings, ms(0), ms(30))!;
    assert.strictEqual(e.usedCreditsUsd, 1.5);
    assert.strictEqual(e.shownUsd, 1.5, 'used_credits, not the attributed sum');
    assert.strictEqual(e.unattributedUsd, 0.75);
    assert.strictEqual(extraUsageText(e), '$1.50 (per the SDK documentation; $0.75 unattributed)');
  });

  test('when the two agree there is nothing unattributed and the text is just the figure', () => {
    const readings = [reading(0, 0), reading(10, 0), reading(20, 75)];
    const e = extraUsageCostOf([call(12, 0.5), call(18, 0.25)], readings, ms(0), ms(30))!;
    assert.strictEqual(e.shownUsd, 0.75);
    assert.strictEqual(e.unattributedUsd, 0);
    assert.strictEqual(extraUsageText(e), '$0.75 (per the SDK documentation)');
  });

  test('readings outside the bead span do not count', () => {
    const readings = [reading(0, 0), reading(10, 0), reading(100, 900)];
    assert.strictEqual(extraUsageCostOf([call(5, 1)], readings, ms(0), ms(30)), undefined);
  });
});
