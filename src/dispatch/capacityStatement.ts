/**
 * The weekly capacity statement (bw-stxq.3): for one 7-day week of a plan, what the beads used, what the user used
 * otherwise, the reserve kept back, and what was left unused, in the plan's own unit (utilization points, 0-100).
 * The four lines sum to the week (100).
 *
 * - **Beads**: utilization that moved between two consecutive readings of the week while a dispatched bead was running
 *   (same attribution rule as capacityCost.ts: a bead interval's movement goes to beads).
 * - **Other use**: the week's total minus beads (own use, and movement before the first kept reading).
 * - **Reserve**: `beadweaver.capacity.weekReservePercent`, neutral: kept back on purpose, never called waste. If use went
 *   into the reserve it shrinks to what was left.
 * - **Left unused**: what is neither used nor reserve. Never includes the reserve.
 *
 * Shown as one collapsed row (the week's unused percent and, with a price, its dollars) that opens to two lines (bw-yhzq).
 * Dollars appear only on left unused: its share times the weekly plan price (`beadweaver.capacity.planMonthlyPrice`,
 * the usage response carries neither plan nor price), and every dollar string says "of your plan": it is not a charge.
 * A complete week (its reset has passed) carries the dollars and counts toward the month-to-date total; the week still
 * running shows capacity only. The one other dollar line is extra usage this month against `monthly_limit` (or "no cap"):
 * real money, so it does not say "of your plan" (bw-stxq.4). Pure, no `vscode` import.
 */

import type { CapacityReading } from './capacity';
import type { BeadRun } from './capacityCost';
import { SDK_UNIT_NOTE } from './extraUsage';

/** Average weeks in a month: the monthly price divided by this is the price of one week. */
const WEEKS_PER_MONTH = 365 / 12 / 7;

/** What a week of the plan costs, from its monthly price. */
export const weeklyPlanPriceUsd = (monthlyUsd: number): number => monthlyUsd / WEEKS_PER_MONTH;

/** `beadweaver.capacity.planMonthlyPrice` in dollars: a positive finite number, else undefined (unset). */
export function validPlanMonthlyPrice(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
}

export const PLAN_PRICE_PROMPT = 'Set beadweaver.capacity.planMonthlyPrice to see the unused share as dollars of your plan.';

export interface WeekStatement {
  /** ISO time the week resets (its end). */
  resetsAt: string;
  /** The reset has passed: the week is over and its figures are final. */
  complete: boolean;
  /** Utilization points; beads + otherUse + reserve + leftUnused is 100. */
  beads: number;
  /** Beadweaver's own use (its session overhead, close-out agents, /explain-cost), carved out of `beads`; 0 when not measured (bw-stxq.7). */
  beadweaver: number;
  otherUse: number;
  reserve: number;
  leftUnused: number;
}

const minuteOf = (iso: string): number => Math.round(Date.parse(iso) / 60_000);

/** The statement of each week the readings (oldest first) cover, oldest first. A week with a single reading has no beads attributed beyond zero. */
export function weekStatements(
  readings: readonly CapacityReading[],
  runs: readonly BeadRun[],
  reservePercent: number,
  now: number,
  beadweaverShare = 0,
): WeekStatement[] {
  const share = Number.isFinite(beadweaverShare) ? Math.min(1, Math.max(0, beadweaverShare)) : 0;
  const groups = new Map<number, CapacityReading[]>();
  for (const r of readings) {
    if (r.week && !Number.isNaN(Date.parse(r.week.resetsAt))) {
      const key = minuteOf(r.week.resetsAt);
      const group = groups.get(key);
      if (group) {
        group.push(r);
      } else {
        groups.set(key, [r]);
      }
    }
  }
  const out: WeekStatement[] = [];
  for (const [, rs] of [...groups].sort((a, b) => a[0] - b[0])) {
    let beadMoved = 0;
    for (let i = 1; i < rs.length; i++) {
      const fromMs = Date.parse(rs[i - 1]!.observedAt);
      const toMs = Date.parse(rs[i]!.observedAt);
      const moved = rs[i]!.week!.utilization - rs[i - 1]!.week!.utilization;
      if (moved > 0 && toMs > fromMs && runs.some((r) => r.startMs < toMs && r.endMs > fromMs)) {
        beadMoved += moved;
      }
    }
    const resetsAt = rs[rs.length - 1]!.week!.resetsAt;
    const total = Math.min(100, Math.max(0, rs[rs.length - 1]!.week!.utilization));
    const beads = Math.min(total, beadMoved);
    const reserve = Math.min(Math.max(0, reservePercent), 100 - total);
    out.push({
      resetsAt,
      complete: Date.parse(resetsAt) <= now,
      beads: beads * (1 - share),
      beadweaver: beads * share,
      otherUse: total - beads,
      reserve,
      leftUnused: 100 - total - reserve,
    });
  }
  return out;
}

export interface CapacityStatement {
  week: WeekStatement;
  /** Dollars of the plan the week's unused share equals; only for a complete week with a price set. */
  unusedUsd?: number;
  /** The same, summed over this calendar month's (UTC) complete weeks; only with a price set. */
  monthToDateUsd?: number;
  /** No price set: the statement is capacity only and carries `PLAN_PRICE_PROMPT`. */
  priceUnset: boolean;
  /** Extra usage this month, in real dollars, from the latest reading with extra usage switched on (bw-stxq.4). */
  extraUsage?: ExtraUsageMonth;
  /** The always-visible collapsed row (see `statementRow`). */
  row: string;
  /** The lines shown when opened (see `statementDetail`). */
  detail: string[];
  /** Row then detail: every rendered line. */
  lines: string[];
}

/** Extra usage so far this month against the cap the user set; `limitUsd` is undefined when there is no cap. */
export interface ExtraUsageMonth {
  usedUsd: number;
  limitUsd?: number;
}

/**
 * The month's extra usage from the latest reading that carries it (bw-stxq.4); undefined when extra usage is off or no
 * reading says. `used_credits` and `monthly_limit` are in minor units (cents for USD); an absent limit is no cap.
 */
export function extraUsageMonthOf(readings: readonly CapacityReading[]): ExtraUsageMonth | undefined {
  const e = [...readings].reverse().find((r) => r.extraUsage !== undefined)?.extraUsage;
  if (!e || !e.isEnabled || e.usedCredits === undefined) {
    return undefined;
  }
  return { usedUsd: e.usedCredits / 100, ...(e.monthlyLimit !== undefined && e.monthlyLimit > 0 ? { limitUsd: e.monthlyLimit / 100 } : {}) };
}

const money = (n: number): string => `$${n.toFixed(2)}`;
const pct = (n: number): string => `${Math.round(n)}%`;

/** Whole dollars: these are estimates already labelled "about". */
const wholeUsd = (n: number): string => `$${Math.round(n)} of your plan`;

/**
 * The collapsed row (bw-yhzq): the week and its unused percent, plus the unused dollars when the week is complete and a
 * price is set. The one place the week's unused share is said; nothing opened repeats it.
 */
export function statementRow(s: Omit<CapacityStatement, 'lines' | 'row' | 'detail'>): string {
  const w = s.week;
  const head = `${w.complete ? 'Last week' : 'This week so far'}: ${pct(w.leftUnused)} unused`;
  return s.unusedUsd !== undefined ? `${head} · about ${wholeUsd(s.unusedUsd)}` : head;
}

/**
 * The lines shown when the row is opened: the beads / other use / reserve percents, the month-to-date unused dollars,
 * then (only when they apply) Beadweaver itself, extra usage and the set-price prompt. Every plan dollar ends "of your plan".
 */
export function statementDetail(s: Omit<CapacityStatement, 'lines' | 'row' | 'detail'>): string[] {
  const w = s.week;
  const detail = [`${pct(w.beads)} beads · ${pct(w.otherUse)} other use · ${pct(w.reserve)} reserve`];
  if (w.beadweaver > 0) {
    detail.push(`Beadweaver itself: ${pct(w.beadweaver)} (its session overhead, close-out agents and cost explanations), counted apart from the beads' own work`);
  }
  if (s.monthToDateUsd !== undefined) {
    detail.push(`This month: about ${wholeUsd(s.monthToDateUsd)} unused`);
  }
  if (s.extraUsage) {
    // Real money, not a share of the plan: the one dollar line here that is a charge.
    detail.push(`Extra usage this month: ${money(s.extraUsage.usedUsd)} ${s.extraUsage.limitUsd === undefined ? '(no cap)' : `of your ${money(s.extraUsage.limitUsd)} monthly limit`} (${SDK_UNIT_NOTE})`);
  }
  if (s.priceUnset) {
    detail.push(PLAN_PRICE_PROMPT);
  }
  return detail;
}

/**
 * The statement of the latest complete week, else of the week still running; undefined with no week reading at all.
 * `planMonthlyUsd` unset means capacity only plus the one prompt to set it.
 */
export function buildCapacityStatement(
  readings: readonly CapacityReading[],
  runs: readonly BeadRun[],
  reservePercent: number,
  planMonthlyUsd: number | undefined,
  now: number,
  /** Beadweaver's share (0-1) of the beads' use, from scripts/metrics/efficiency.js; unset means not measured. */
  beadweaverShare?: number,
): CapacityStatement | undefined {
  const weeks = weekStatements(readings, runs, reservePercent, now, beadweaverShare);
  const week = [...weeks].reverse().find((w) => w.complete) ?? weeks[weeks.length - 1];
  if (!week) {
    return undefined;
  }
  const price = validPlanMonthlyPrice(planMonthlyUsd);
  const extraUsage = extraUsageMonthOf(readings);
  const base: Omit<CapacityStatement, 'lines' | 'row' | 'detail'> ={ week, priceUnset: price === undefined, ...(extraUsage ? { extraUsage } : {}) };
  if (price !== undefined) {
    const weekly = weeklyPlanPriceUsd(price);
    const d = new Date(now);
    const from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const to = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const unusedUsd = (w: WeekStatement): number => (w.leftUnused / 100) * weekly;
    const inMonth = weeks.filter((w) => w.complete && Date.parse(w.resetsAt) >= from && Date.parse(w.resetsAt) < to);
    return finish({
      ...base,
      ...(week.complete ? { unusedUsd: unusedUsd(week) } : {}),
      ...(inMonth.length > 0 ? { monthToDateUsd: inMonth.reduce((sum, w) => sum + unusedUsd(w), 0) } : {}),
    });
  }
  return finish(base);
}

function finish(s: Omit<CapacityStatement, 'lines' | 'row' | 'detail'>): CapacityStatement {
  const row = statementRow(s);
  const detail = statementDetail(s);
  return { ...s, row, detail, lines: [row, ...detail] };
}
