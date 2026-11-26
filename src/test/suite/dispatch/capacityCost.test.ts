import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import type { CapacityReading } from '../../../dispatch/capacity';
import { BeadRun, beadRunsOf, beadShareOf, beadShareText, capacityCostOf, capacityShareText, planShareOf, planShareRows, storedPlanShareOf } from '../../../dispatch/capacityCost';
import { estimateOf } from '../../../dispatch/estimate';

const WINDOW_RESET = '2026-10-20T23:00:00.000Z';
const WEEK_RESET = '2026-10-25T00:00:00.000Z';
const at = (hour: number) => `2026-10-20T${String(hour).padStart(2, '0')}:00:00.000Z`;
const ms = (hour: number) => Date.parse(at(hour));

function reading(hour: number, window: number | undefined, week: number | undefined, windowReset = WINDOW_RESET): CapacityReading {
  return {
    window: window === undefined ? undefined : { utilization: window, resetsAt: windowReset },
    week: week === undefined ? undefined : { utilization: week, resetsAt: WEEK_RESET },
    observedAt: at(hour),
    sessionId: 'probe',
  };
}

function close(actual: number | undefined, expected: number): void {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `expected about ${expected}, got ${actual}`);
}

const run = (id: string, fromHour: number, toHour: number, tokens: number): BeadRun => ({ id, startMs: ms(fromHour), endMs: ms(toHour), tokens });

/** Hourly readings 10:00-14:00; beads ran 10-11, 11-12 and 12-13; nothing ran 13-14. */
const READINGS = [reading(10, 10, 20), reading(11, 14, 21), reading(12, 18, 22), reading(13, 22, 23), reading(14, 25, 23.5)];
const RUNS = [run('bw-a', 10, 11, 1_000_000), run('bw-b', 11, 12, 2_000_000), run('bw-c', 12, 13, 1_000_000)];

suite('capacityCost', () => {
  test('fixture readings plus bills: the expected share per period, with its basis count', () => {
    const cost = capacityCostOf(READINGS, RUNS);
    // Window: 12 points over 4M bead tokens = 3 per million; the median bead spent 1M tokens.
    assert.strictEqual(cost.window.basisCount, 3);
    close(cost.window.perMillionTokens, 3);
    close(cost.window.typicalShare, 3);
    // Week: 3 points over 4M tokens.
    assert.strictEqual(cost.week.basisCount, 3);
    close(cost.week.perMillionTokens, 0.75);
    close(cost.week.typicalShare, 0.75);
  });

  test('below the minimum sample count: no basis, never a number', () => {
    const cost = capacityCostOf(READINGS, RUNS.slice(0, 2));
    assert.strictEqual(cost.window.basisCount, 2);
    assert.strictEqual(cost.window.typicalShare, undefined);
    assert.strictEqual(cost.window.perMillionTokens, undefined);
    assert.strictEqual(cost.week.typicalShare, undefined);
    assert.strictEqual(capacityShareText(cost.window, 'window'), 'no basis yet for a window (2 of 3 beads)');
  });

  test('no readings, or no runs: no basis', () => {
    assert.deepStrictEqual(capacityCostOf([], RUNS).window, { basisCount: 0, ownUse: 0, ownUseIntervals: 0 });
    assert.strictEqual(capacityCostOf(READINGS, []).window.typicalShare, undefined);
  });

  test('a run is prorated by how much of it falls inside the readings', () => {
    // bw-d ran 13:00-15:00 but readings stop at 14:00: half its 2M tokens are inside, against 3 window points.
    const cost = capacityCostOf(READINGS, [...RUNS, run('bw-d', 13, 15, 2_000_000)]);
    assert.strictEqual(cost.window.basisCount, 4);
    close(cost.window.perMillionTokens, 3);
    close(cost.window.typicalShare, 4.5); // median of 1M, 1M, 2M, 2M = 1.5M
  });

  test('an interval the period reset in, or one where utilization fell, is skipped', () => {
    const reset = [reading(10, 10, 20, at(11)), reading(11, 14, 21, at(16)), reading(12, 2, 22, at(16))];
    const cost = capacityCostOf(reset, [run('bw-a', 10, 12, 1_000_000)], 1);
    // 10-11: the window's reset (11:00) is not after the later reading, so skipped; 11-12: fell 14 -> 2, skipped.
    assert.strictEqual(cost.window.basisCount, 0);
    assert.strictEqual(cost.window.typicalShare, undefined);
    // The week moved 2 points over the whole run.
    close(cost.week.typicalShare, 2);
  });

  test('a reading missing the period breaks the intervals on either side of it', () => {
    const gap = [reading(10, 10, 20), reading(11, undefined, 21), reading(12, 18, 22)];
    const cost = capacityCostOf(gap, [run('bw-a', 10, 12, 1_000_000)], 1);
    assert.strictEqual(cost.window.basisCount, 0);
    assert.strictEqual(cost.week.basisCount, 1);
  });

  test('intervals with no dispatched session count as own use, not bead cost', () => {
    const cost = capacityCostOf(READINGS, RUNS);
    // Only 13-14 had no bead running: 3 window points and half a week point.
    assert.strictEqual(cost.window.ownUse, 3);
    assert.strictEqual(cost.window.ownUseIntervals, 1);
    assert.strictEqual(cost.week.ownUse, 0.5);
    // Heavy own use after the beads changes own use only, never the bead share.
    const heavy = capacityCostOf([...READINGS, reading(15, 60, 30)], RUNS);
    assert.strictEqual(heavy.window.ownUse, 38);
    assert.strictEqual(heavy.window.ownUseIntervals, 2);
    assert.strictEqual(heavy.window.typicalShare, cost.window.typicalShare);
    assert.strictEqual(heavy.window.basisCount, cost.window.basisCount);
  });

  test('a run touching an interval only at its edge does not make it a bead interval', () => {
    // bw-c ends at 13:00 exactly, where the own-use interval 13-14 begins.
    assert.strictEqual(capacityCostOf(READINGS, RUNS).window.ownUseIntervals, 1);
  });

  test('a bead share is its tokens at the learned rate, and too few readings say so instead of a share (bw-stxq.2)', () => {
    const cost = capacityCostOf(READINGS, RUNS);
    // 3 window points per million tokens: a 2M-token bead is 6 points; 0.75 per million on the week: 1.5.
    close(beadShareOf(2_000_000, cost.window).share, 6);
    assert.strictEqual(beadShareText(beadShareOf(2_000_000, cost.window)), 'about 6% (based on 3 beads)');
    assert.strictEqual(beadShareText(beadShareOf(100_000, cost.week)), 'under 1% (based on 3 beads)');
    const few = capacityCostOf(READINGS, RUNS.slice(0, 2));
    assert.strictEqual(beadShareOf(1_000_000, few.window).share, undefined);
    assert.strictEqual(beadShareText(beadShareOf(1_000_000, few.window)), 'calibrating');
    assert.deepStrictEqual(planShareRows(1_000_000, undefined), [
      ['Share of the week', 'calibrating'],
      ['Share of the 5-hour window', 'calibrating'],
    ]);
  });

  test('a stored share is shown as stored whatever the rate is now; a period without one falls back to the current rate (bw-erbt)', () => {
    const cost = capacityCostOf(READINGS, RUNS);
    const stored = { week: { share: 7, basis: 9 } };
    assert.deepStrictEqual(planShareRows(1_000_000, cost, stored), [
      ['Share of the week', 'about 7% (based on 9 beads)'],
      ['Share of the 5-hour window', 'about 3% (based on 3 beads)'],
    ]);
  });

  test('planShareOf stores each period that has a rate and nothing when neither does (bw-erbt)', () => {
    const cost = capacityCostOf(READINGS, RUNS);
    assert.deepStrictEqual(planShareOf(2_000_000, cost), { week: { share: 1.5, basis: 3 }, window: { share: 6, basis: 3 } });
    assert.strictEqual(planShareOf(2_000_000, capacityCostOf(READINGS, RUNS.slice(0, 2))), undefined);
    const weekOnly = { window: capacityCostOf(READINGS, RUNS.slice(0, 2)).window, week: cost.week };
    assert.deepStrictEqual(Object.keys(planShareOf(1_000_000, weekOnly) ?? {}), ['week']);
  });

  test('storedPlanShareOf reads the JSON and ignores absent or malformed values (bw-erbt)', () => {
    const withMeta = (v: unknown) => ({ id: 'bw-x', metadata: { dispatch_plan_share: v } }) as unknown as Issue;
    assert.deepStrictEqual(storedPlanShareOf(withMeta('{"week":{"share":4.2,"basis":5},"window":{"share":1,"basis":5}}')), { week: { share: 4.2, basis: 5 }, window: { share: 1, basis: 5 } });
    assert.strictEqual(storedPlanShareOf(withMeta(undefined)), undefined);
    assert.strictEqual(storedPlanShareOf(withMeta('{nope')), undefined);
    assert.strictEqual(storedPlanShareOf(withMeta('{"week":{"share":"x"}}')), undefined);
  });

  test('capacityShareText states the share with its basis', () => {
    assert.strictEqual(capacityShareText({ basisCount: 5, typicalShare: 4.2, ownUse: 0, ownUseIntervals: 0 }, 'window'), 'a typical bead uses about 4% of a window (based on 5 beads)');
    assert.strictEqual(capacityShareText({ basisCount: 3, typicalShare: 0.4, ownUse: 0, ownUseIntervals: 0 }, 'week'), 'a typical bead uses under 1% of a week (based on 3 beads)');
    assert.strictEqual(capacityShareText({ basisCount: 0, ownUse: 0, ownUseIntervals: 0 }, 'week'), 'no basis yet for a week (0 of 3 beads)');
  });
});

function bead(id: string, started: string | undefined, handoff: string | undefined, tokens: number | undefined, merged = true): Issue {
  const metadata: Record<string, unknown> = {};
  if (merged) {
    metadata.merged_commit = `${id}abc`;
  }
  if (started) {
    metadata.dispatch_started_at = started;
  }
  if (handoff) {
    metadata.handoff_at = handoff;
  }
  if (tokens !== undefined) {
    metadata.dispatch_usage = JSON.stringify({
      total_cost_usd: 1,
      input_tokens: tokens / 2,
      output_tokens: tokens / 4,
      cache_read_input_tokens: tokens / 8,
      cache_creation_input_tokens: tokens / 8,
      per_model: {},
    });
  }
  return { id, title: id, status: 'closed', priority: 2, issueType: 'task', dependencies: [], metadata };
}

suite('capacityCost beadRunsOf', () => {
  test('a run for every bead with usage and a start before its handoff, merged or not', () => {
    const runs = beadRunsOf([
      bead('bw-a', at(10), at(11), 800),
      bead('bw-b', at(11), at(12), 400, false),
      bead('bw-c', at(11), undefined, 400),
      bead('bw-d', at(11), at(12), undefined),
      bead('bw-e', at(12), at(11), 400),
    ]);
    assert.deepStrictEqual(runs, [run('bw-a', 10, 11, 800), run('bw-b', 11, 12, 400)]);
  });

  test('estimateOf carries the capacity cost when given readings, and leaves it out otherwise', () => {
    const issues = [bead('bw-a', at(10), at(11), 1_000_000), bead('bw-b', at(11), at(12), 2_000_000), bead('bw-c', at(12), at(13), 1_000_000)];
    assert.strictEqual('capacity' in estimateOf(issues), false);
    const e = estimateOf(issues, READINGS);
    close(e.capacity?.window.typicalShare, 3);
    assert.strictEqual(e.capacity?.week.basisCount, 3);
  });
});
