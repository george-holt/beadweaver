import * as assert from 'assert';
import type { CapacityReading, CapacityWindow } from '../../../dispatch/capacity';
import { WEEK_DURATION_MS, WINDOW_DURATION_MS, capacityOutlook } from '../../../dispatch/capacityOutlook';

const NOW = Date.parse('2026-10-24T12:00:00Z');
const RESERVE = { windowPercent: 15, weekPercent: 10 };

/** A period `elapsed` (0-1) of the way through `durationMs`, `utilization` percent used. */
const period = (utilization: number, elapsed: number, durationMs: number): CapacityWindow => ({
  utilization,
  resetsAt: new Date(NOW + (1 - elapsed) * durationMs).toISOString(),
});
const reading = (parts: Partial<Pick<CapacityReading, 'window' | 'week'>>): CapacityReading => ({
  window: parts.window,
  week: parts.week,
  observedAt: new Date(NOW).toISOString(),
  sessionId: 'probe',
});
const windowOf = (utilization: number, elapsed: number) => capacityOutlook(reading({ window: period(utilization, elapsed, WINDOW_DURATION_MS) }), RESERVE, NOW).window!;

suite('capacityOutlook', () => {
  test('ok: on pace to land between going-unused and the reserve start', () => {
    const o = windowOf(41, 0.5); // projected 82%, reserve starts at 85%
    assert.strictEqual(o.state, 'ok');
    assert.strictEqual(o.used, 41);
    assert.strictEqual(o.projected, 82);
    assert.strictEqual(o.reserveStart, 85);
    assert.strictEqual(o.resetsAt, NOW + 0.5 * WINDOW_DURATION_MS);
    assert.strictEqual(o.reachesReserveAt, undefined);
    assert.strictEqual(o.runsOutAt, undefined);
  });

  test('will-run-out: on pace past the reserve start, with when it reaches the reserve and 100%', () => {
    const o = windowOf(60, 0.5); // projected 120%
    assert.strictEqual(o.state, 'will-run-out');
    assert.strictEqual(o.projected, 120);
    // 60% in 2.5h is 24%/h: 25 more points to 85% is 1h2.5m, 40 more to 100% is 1h40m, both before the 2.5h reset.
    assert.ok(Math.abs(o.reachesReserveAt! - (NOW + (25 / 60) * 0.5 * WINDOW_DURATION_MS)) < 1);
    assert.ok(Math.abs(o.runsOutAt! - (NOW + (40 / 60) * 0.5 * WINDOW_DURATION_MS)) < 1);
  });

  test('will-run-out into the reserve but not out: runsOutAt is absent when 100% falls after reset', () => {
    const o = windowOf(45, 0.5); // projected 90%: past 85, short of 100
    assert.strictEqual(o.state, 'will-run-out');
    assert.ok(o.reachesReserveAt !== undefined && o.reachesReserveAt < o.resetsAt);
    assert.strictEqual(o.runsOutAt, undefined);
  });

  test('in-reserve: already past the reserve start', () => {
    const o = windowOf(90, 0.8);
    assert.strictEqual(o.state, 'in-reserve');
    assert.strictEqual(o.reachesReserveAt, undefined, 'already there');
    assert.ok(o.runsOutAt !== undefined && o.runsOutAt > NOW && o.runsOutAt < o.resetsAt);
  });

  test('going-unused: on pace to reset 5 or more points short of the reserve start', () => {
    assert.strictEqual(windowOf(20, 0.5).state, 'going-unused'); // projected 40%
    assert.strictEqual(windowOf(40, 0.5).state, 'going-unused'); // projected 80% = 85 - 5, the edge
    assert.strictEqual(windowOf(40.5, 0.5).state, 'ok'); // projected 81%
  });

  test('edge: exactly at the reserve start is in-reserve; projected exactly at it is not will-run-out', () => {
    assert.strictEqual(windowOf(85, 0.9).state, 'in-reserve');
    assert.strictEqual(windowOf(42.5, 0.5).state, 'ok'); // projected exactly 85%
  });

  test('edge: under 5% of the period elapsed there is no projection and no run-out time', () => {
    const o = windowOf(3, 0.04);
    assert.strictEqual(o.projected, undefined);
    assert.strictEqual(o.state, 'ok');
    assert.strictEqual(o.reachesReserveAt, undefined);
    assert.strictEqual(o.runsOutAt, undefined);
    // Already in the reserve is still in-reserve, projection or not.
    assert.strictEqual(windowOf(88, 0.04).state, 'in-reserve');
  });

  test('edge: no reading gives no outlook for either period, never a zero', () => {
    assert.deepStrictEqual(capacityOutlook(undefined, RESERVE, NOW), { window: undefined, week: undefined });
    const onlyWeek = capacityOutlook(reading({ week: period(10, 0.5, WEEK_DURATION_MS) }), RESERVE, NOW);
    assert.strictEqual(onlyWeek.window, undefined);
    assert.strictEqual(onlyWeek.week?.state, 'going-unused');
  });

  test('the week uses its own length and its own reserve', () => {
    const o = capacityOutlook(reading({ week: period(46, 0.5, WEEK_DURATION_MS) }), RESERVE, NOW).week!;
    assert.strictEqual(o.reserveStart, 90);
    assert.strictEqual(o.projected, 92);
    assert.strictEqual(o.state, 'will-run-out');
    assert.strictEqual(o.resetsAt, NOW + 0.5 * WEEK_DURATION_MS);
  });

  test('a 0% reserve makes the reserve start 100%', () => {
    const o = capacityOutlook(reading({ window: period(48, 0.5, WINDOW_DURATION_MS) }), { windowPercent: 0, weekPercent: 0 }, NOW).window!;
    assert.strictEqual(o.reserveStart, 100);
    assert.strictEqual(o.state, 'ok'); // projected 96%: past 95, so not going unused, short of 100
    assert.strictEqual(o.reachesReserveAt, undefined);
  });
});
