import * as assert from 'assert';
import type { CapacityReading } from '../../../dispatch/capacity';
import type { BeadRun } from '../../../dispatch/capacityCost';
import { PLAN_PRICE_PROMPT, buildCapacityStatement, validPlanMonthlyPrice, weekStatements, weeklyPlanPriceUsd } from '../../../dispatch/capacityStatement';
import { planMonthlyPrice } from '../../../dispatch/preferences';

const PREV_RESET = '2026-10-18T00:00:00.000Z';
const WEEK_RESET = '2026-10-25T00:00:00.000Z';
const NOW = Date.parse('2026-10-26T12:00:00.000Z');
const at = (day: number, hour: number) => `2026-10-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;

const reading = (day: number, hour: number, week: number, resetsAt: string): CapacityReading => ({ window: undefined, week: { utilization: week, resetsAt }, observedAt: at(day, hour), sessionId: 'probe' });
const run = (id: string, fromHour: number, toHour: number): BeadRun => ({ id, startMs: Date.parse(at(20, fromHour)), endMs: Date.parse(at(20, toHour)), tokens: 1_000_000 });

/** The previous week ends at 60% with no bead; the last week climbs 20 to 50: beads ran 10-12 (20 points), nobody 12-14 (10 points). */
const READINGS = [
  reading(15, 12, 60, PREV_RESET),
  reading(20, 10, 20, WEEK_RESET),
  reading(20, 11, 30, WEEK_RESET),
  reading(20, 12, 40, WEEK_RESET),
  reading(20, 13, 45, WEEK_RESET),
  reading(20, 14, 50, WEEK_RESET),
];
const RUNS = [run('bw-a', 10, 12)];

const close = (actual: number | undefined, expected: number): void => {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `expected about ${expected}, got ${actual}`);
};

suite('capacityStatement', () => {
  const withExtra = (monthlyLimit: number | undefined, usedCredits: number | undefined, isEnabled = true): CapacityReading[] => [
    ...READINGS.slice(0, -1),
    { ...READINGS[READINGS.length - 1]!, extraUsage: { isEnabled, monthlyLimit, usedCredits, utilization: undefined, currency: 'USD' } },
  ];

  test('extra usage this month is shown against the monthly limit, in dollars (bw-stxq.4)', () => {
    const s = buildCapacityStatement(withExtra(5000, 1250), RUNS, 10, undefined, NOW)!;
    assert.deepStrictEqual(s.extraUsage, { usedUsd: 12.5, limitUsd: 50 });
    assert.ok(s.lines.includes('Extra usage this month: $12.50 of your $50.00 monthly limit (per the SDK documentation)'), s.lines.join('\n'));
  });

  test('no monthly limit reads "no cap" (bw-stxq.4)', () => {
    for (const limit of [undefined, 0]) {
      const s = buildCapacityStatement(withExtra(limit, 300), RUNS, 10, undefined, NOW)!;
      assert.ok(s.lines.includes('Extra usage this month: $3.00 (no cap) (per the SDK documentation)'), s.lines.join('\n'));
    }
  });

  test('extra usage switched off, or with no used_credits, adds no line (bw-stxq.4)', () => {
    for (const readings of [withExtra(5000, 1250, false), withExtra(5000, undefined), READINGS]) {
      const s = buildCapacityStatement(readings, RUNS, 10, undefined, NOW)!;
      assert.strictEqual(s.extraUsage, undefined);
      assert.ok(!s.lines.some((l) => l.startsWith('Extra usage')), s.lines.join('\n'));
    }
  });

  test('the setting is read as a positive number; unset, zero or junk is unset', () => {
    assert.strictEqual(planMonthlyPrice((k) => (k === 'capacity.planMonthlyPrice' ? 100 : undefined)), 100);
    for (const bad of [undefined, 0, -5, NaN, '100', null]) {
      assert.strictEqual(planMonthlyPrice(() => bad), undefined, String(bad));
      assert.strictEqual(validPlanMonthlyPrice(bad), undefined, String(bad));
    }
  });

  test('unset price: capacity only and exactly one prompt to set it', () => {
    const s = buildCapacityStatement(READINGS, RUNS, 10, undefined, NOW)!;
    assert.strictEqual(s.priceUnset, true);
    assert.strictEqual(s.unusedUsd, undefined);
    assert.strictEqual(s.monthToDateUsd, undefined);
    assert.ok(!s.lines.some((l) => l.includes('$')), s.lines.join('\n'));
    assert.strictEqual(s.lines.filter((l) => l === PLAN_PRICE_PROMPT).length, 1);
    assert.match(PLAN_PRICE_PROMPT, /beadweaver\.capacity\.planMonthlyPrice/);
  });

  test('a set price shows no prompt', () => {
    assert.ok(!buildCapacityStatement(READINGS, RUNS, 10, 100, NOW)!.lines.includes(PLAN_PRICE_PROMPT));
  });

  test('beads, other use, reserve and left unused sum to the week', () => {
    const [prev, last] = weekStatements(READINGS, RUNS, 10, NOW);
    for (const w of [prev, last]) {
      close(w.beads + w.otherUse + w.reserve + w.leftUnused, 100);
    }
    close(last.beads, 20);
    close(last.otherUse, 30);
    close(last.reserve, 10);
    close(last.leftUnused, 40);
    close(prev.beads, 0);
    close(prev.otherUse, 60);
    close(prev.leftUnused, 30);
  });

  test('a week that ate into the reserve still sums to 100 with nothing left unused', () => {
    const [w] = weekStatements([reading(20, 10, 96, WEEK_RESET)], [], 10, NOW);
    close(w.reserve, 4);
    close(w.leftUnused, 0);
    close(w.beads + w.otherUse + w.reserve + w.leftUnused, 100);
  });

  test('left unused never includes the reserve, whatever the reserve is', () => {
    for (const reserve of [0, 10, 25]) {
      const [, last] = weekStatements(READINGS, RUNS, reserve, NOW);
      close(last.leftUnused, 50 - reserve);
      close(last.reserve, reserve);
    }
  });

  test('dollars: unused share of the week times its price, and the complete weeks of the month summed', () => {
    const weekly = weeklyPlanPriceUsd(100);
    assert.ok(Math.abs(weekly - 23.01) < 0.01, `weekly ${weekly}`);
    const s = buildCapacityStatement(READINGS, RUNS, 10, 100, NOW)!;
    close(s.unusedUsd, 0.4 * weekly);
    close(s.monthToDateUsd, (0.4 + 0.3) * weekly);
    assert.strictEqual(s.row, 'Last week: 40% unused · about $9 of your plan');
  });

  test('opened, the statement adds exactly two lines; the unused percent and dollars are said once, in the row (bw-yhzq)', () => {
    const s = buildCapacityStatement(READINGS, RUNS, 10, 100, NOW)!;
    assert.deepStrictEqual(s.detail, ['20% beads · 30% other use · 10% reserve', 'This month: about $16 of your plan unused']);
    assert.deepStrictEqual(s.lines, [s.row, ...s.detail]);
    for (const l of s.detail) {
      assert.ok(!/40% unused|\$9\b/.test(l), l);
      assert.ok(!/^You\b/.test(l), l);
    }
    assert.ok(!s.row.includes('You'));
  });

  test('no price: the row is the percent only and the set-price prompt is an opened line, not in the row (bw-yhzq)', () => {
    const s = buildCapacityStatement(READINGS, RUNS, 10, undefined, NOW)!;
    assert.strictEqual(s.row, 'Last week: 40% unused');
    assert.ok(!s.row.includes('$'));
    assert.deepStrictEqual(s.detail, ['20% beads · 30% other use · 10% reserve', PLAN_PRICE_PROMPT]);
  });

  test('a running week: the row shows the percent so far and no dollars, even with a price (bw-yhzq)', () => {
    const s = buildCapacityStatement(READINGS.slice(1), RUNS, 10, 100, Date.parse('2026-10-22T00:00:00.000Z'))!;
    assert.strictEqual(s.row, 'This week so far: 40% unused');
    assert.ok(!s.row.includes('$'));
  });

  test('a week still running shows capacity only: no dollars, not in the month total', () => {
    const s = buildCapacityStatement(READINGS.slice(1), RUNS, 10, 100, Date.parse('2026-10-22T00:00:00.000Z'))!;
    assert.strictEqual(s.week.complete, false);
    assert.strictEqual(s.unusedUsd, undefined);
    assert.strictEqual(s.monthToDateUsd, undefined);
    assert.ok(!s.lines.some((l) => l.includes('$')), s.lines.join('\n'));
  });

  test('no week reading: no statement', () => {
    assert.strictEqual(buildCapacityStatement([], RUNS, 10, 100, NOW), undefined);
  });

  test('Beadweaver itself is its own part of the week, taken out of the beads share; the five still sum to the week (bw-stxq.7)', () => {
    const [, last] = weekStatements(READINGS, RUNS, 10, NOW, 0.25);
    close(last.beadweaver, 5); // a quarter of the beads' 20 points
    close(last.beads, 15);
    close(last.beads + last.beadweaver + last.otherUse + last.reserve + last.leftUnused, 100);
    assert.ok(last.beadweaver > 0);
  });

  test('the statement shows Beadweaver itself as a separate line from other use (bw-stxq.7)', () => {
    const s = buildCapacityStatement(READINGS, RUNS, 10, undefined, NOW, 0.25)!;
    assert.ok(s.lines.some((l) => /^Beadweaver itself: 5%/.test(l)), s.lines.join('\n'));
    assert.match(s.detail[0]!, /15% beads · 30% other use/);
  });

  test('with no Beadweaver share measured there is no such line and the beads share is unchanged', () => {
    const s = buildCapacityStatement(READINGS, RUNS, 10, undefined, NOW)!;
    assert.ok(!s.lines.some((l) => /Beadweaver itself/.test(l)));
    assert.strictEqual(s.week.beadweaver, 0);
    assert.match(s.detail[0]!, /20% beads/);
  });

  test('weekStatements stays fast on a long history: 6000 readings in one week under 250 ms, same figures (bw-caec)', () => {
    const base = Date.parse('2026-10-20T00:00:00.000Z');
    const many: CapacityReading[] = Array.from({ length: 6000 }, (_, i) => ({
      window: undefined,
      week: { utilization: Math.min(100, i / 60), resetsAt: WEEK_RESET },
      observedAt: new Date(base + i * 60_000).toISOString(),
      sessionId: 'probe',
    }));
    const started = Date.now();
    const out = weekStatements(many, [{ id: 'bw-a', startMs: base, endMs: base + 6000 * 60_000, tokens: 1 }], 10, NOW);
    const took = Date.now() - started;
    assert.strictEqual(out.length, 1);
    close(out[0]!.beads, 99.98333333333333);
    assert.ok(took < 250, `weekStatements took ${took} ms`);
  });
});
