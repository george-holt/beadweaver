/**
 * What a bead costs in capacity (bw-hjrn.10): a typical bead's share of the 5-hour window and the 7-day week,
 * learned from the capacity reading history (capacityHistory.ts, bw-hjrn.8) against the `dispatch_usage` of the
 * beads that ran between those readings, so "would starting this bead run me out?" (bw-hjrn.11) and "how much do
 * I use myself?" (bw-hjrn.13) can be answered in the meters' own unit, not tokens or dollars.
 *
 * Per period, each pair of consecutive readings is an interval. One is skipped when either reading lacks the
 * period, the period reset between them (the earlier reading's `resetsAt` has passed by the later one), or
 * utilization went down. An interval that overlaps no bead's run (`dispatch_started_at` to `handoff_at`) is the
 * user's own use, never bead cost. An overlapped interval's utilization movement goes to beads, against each
 * overlapping bead's tokens prorated by how much of its run falls inside the interval (spend assumed even over
 * the run). Utilization per token is the bead movement over those tokens; a typical bead's share is that rate
 * times the median tokens of the beads sampled. Own use during a bead interval cannot be told apart from the
 * bead's, so it counts toward the bead.
 *
 * Every share carries its basis (how many beads it was learned from); under `MIN_CAPACITY_COST_SAMPLES` there is
 * no share at all, never a guessed one.
 */

import { Issue } from '../backend/types';
import type { CapacityReading, DispatchUsage } from './capacity';
import { billOf } from './bill';
import { META_BILLING_MODE, META_DISPATCH_STARTED_AT, META_HANDOFF_AT } from './conventions';

export type CapacityPeriod = 'window' | 'week';

/** Fewer sampled beads than this and a period has no basis yet. */
export const MIN_CAPACITY_COST_SAMPLES = 3;

/** Total tokens (input + output + both caches), matching the bead panel's Bill section (beadPanelHtml.ts). */
export function totalTokens(u: DispatchUsage): number {
  return u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;
}

/** One dispatched bead's run: when it ran and what it spent. */
export interface BeadRun {
  id: string;
  startMs: number;
  endMs: number;
  tokens: number;
}

/** Every bead in `issues` with a `dispatch_usage` and a run (start before handoff), merged or not: a failed bead spent capacity too. */
export function beadRunsOf(issues: readonly Issue[]): BeadRun[] {
  const runs: BeadRun[] = [];
  for (const issue of issues) {
    const usage = billOf(issue).usage;
    const startMs = Date.parse(String(issue.metadata?.[META_DISPATCH_STARTED_AT] ?? ''));
    const endMs = Date.parse(String(issue.metadata?.[META_HANDOFF_AT] ?? ''));
    if (usage && !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      runs.push({ id: issue.id, startMs, endMs, tokens: totalTokens(usage) });
    }
  }
  return runs;
}

/** What a typical bead cost in dollars (bw-stxq.5): the median `total_cost_usd` of the beads that have a `dispatch_usage`; undefined below the minimum sample count. */
export function typicalBeadCostUsd(issues: readonly Issue[], minSamples: number = MIN_CAPACITY_COST_SAMPLES): number | undefined {
  const costs = issues.flatMap((i) => {
    const usd = billOf(i).usage?.total_cost_usd;
    return usd !== undefined && usd > 0 ? [usd] : [];
  });
  return costs.length < minSamples ? undefined : median(costs);
}

export interface PeriodCost {
  /** How many beads the share below was learned from. */
  basisCount: number;
  /** Utilization points (0-100 scale) a typical bead moves; undefined below the minimum sample count. */
  typicalShare?: number;
  /** Utilization points per million tokens; undefined below the minimum sample count. */
  perMillionTokens?: number;
  /** Utilization points moved in intervals with no dispatched bead running: the user's own use. */
  ownUse: number;
  /** How many intervals `ownUse` is summed over. */
  ownUseIntervals: number;
}

export interface CapacityCost {
  window: PeriodCost;
  week: PeriodCost;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function periodCost(readings: readonly CapacityReading[], runs: readonly BeadRun[], period: CapacityPeriod, minSamples: number): PeriodCost {
  let ownUse = 0;
  let ownUseIntervals = 0;
  let beadMoved = 0;
  let beadTokens = 0;
  const sampled = new Map<string, BeadRun>();
  for (let i = 1; i < readings.length; i++) {
    const a = readings[i - 1]!;
    const b = readings[i]!;
    const wa = a[period];
    const wb = b[period];
    const fromMs = Date.parse(a.observedAt);
    const toMs = Date.parse(b.observedAt);
    if (!wa || !wb || !(toMs > fromMs) || !(Date.parse(wa.resetsAt) > toMs)) {
      continue;
    }
    const moved = wb.utilization - wa.utilization;
    if (moved < 0) {
      continue;
    }
    const overlapping = runs.filter((r) => r.startMs < toMs && r.endMs > fromMs);
    if (overlapping.length === 0) {
      ownUse += moved;
      ownUseIntervals++;
      continue;
    }
    beadMoved += moved;
    for (const r of overlapping) {
      const inside = Math.min(r.endMs, toMs) - Math.max(r.startMs, fromMs);
      beadTokens += (r.tokens * inside) / (r.endMs - r.startMs);
      sampled.set(r.id, r);
    }
  }
  const basisCount = sampled.size;
  if (basisCount < minSamples || beadTokens <= 0) {
    return { basisCount, ownUse, ownUseIntervals };
  }
  const perToken = beadMoved / beadTokens;
  return {
    basisCount,
    typicalShare: perToken * median([...sampled.values()].map((r) => r.tokens)),
    perMillionTokens: perToken * 1_000_000,
    ownUse,
    ownUseIntervals,
  };
}

/** A typical bead's share of each period, learned from `readings` (oldest first) against `runs`; see the file comment. */
export function capacityCostOf(readings: readonly CapacityReading[], runs: readonly BeadRun[], minSamples: number = MIN_CAPACITY_COST_SAMPLES): CapacityCost {
  return { window: periodCost(readings, runs, 'window', minSamples), week: periodCost(readings, runs, 'week', minSamples) };
}

/** A plan-only bead (bw-stxq.1's `billing_mode`): what it used is capacity, not a dollar charge. */
export const isPlanOnly = (issue: Issue): boolean => issue.metadata?.[META_BILLING_MODE] === 'plan';

/** Appended to a dollar figure's label in a plan-only bead's Why section (bw-stxq.2). */
export const PLAN_PRICE_LABEL = ' at API rates, not what you pay';

/** The Why section's note for a plan-only bead: the dollars are call evidence only. */
export const PLAN_PRICE_NOTE =
  'Dollar figures here are at API rates, not what you pay. On a Pro/Max plan a bead spends the 5-hour/7-day window (the capacity meters), shown in the Bill as its share.';

/** One bead's attributed share of a period (bw-stxq.2): its tokens at the learned rate; `share` is undefined below the minimum sample count. */
export interface BeadPeriodShare {
  /** Utilization points (0-100 scale) the bead is attributed. */
  share?: number;
  /** How many beads the rate was learned from. */
  basisCount: number;
}

/** The bead's share of a period: split by token share, i.e. its tokens times the period's utilization points per token. */
export function beadShareOf(tokens: number, cost: PeriodCost): BeadPeriodShare {
  return cost.perMillionTokens === undefined
    ? { basisCount: cost.basisCount }
    : { share: (cost.perMillionTokens * tokens) / 1_000_000, basisCount: cost.basisCount };
}

/** "about 4% (based on 5 beads)", "under 1% (...)", or "not enough readings (2 of 3 beads)". */
export function beadShareText(s: BeadPeriodShare, minSamples: number = MIN_CAPACITY_COST_SAMPLES): string {
  if (s.share === undefined) {
    return `not enough readings (${s.basisCount} of ${minSamples} beads)`;
  }
  const pct = s.share < 1 ? 'under 1%' : `about ${Math.round(s.share)}%`;
  return `${pct} (based on ${s.basisCount} bead${s.basisCount === 1 ? '' : 's'})`;
}

/** A plan-only bead's Bill rows (bw-stxq.2): its share of the week and of the 5-hour window, never a dollar charge. `cost` undefined (no readings kept) reads as not enough readings. */
export function planShareRows(tokens: number, cost: CapacityCost | undefined): Array<[string, string]> {
  const none: PeriodCost = { basisCount: 0, ownUse: 0, ownUseIntervals: 0 };
  return [
    ['Share of the week', beadShareText(beadShareOf(tokens, cost?.week ?? none))],
    ['Share of the 5-hour window', beadShareText(beadShareOf(tokens, cost?.window ?? none))],
  ];
}

/** "a typical bead uses about 4% of a window (based on 5 beads)", or "no basis yet (2 of 3 beads)" below the minimum. */
export function capacityShareText(cost: PeriodCost, period: CapacityPeriod, minSamples: number = MIN_CAPACITY_COST_SAMPLES): string {
  const name = period === 'window' ? 'a window' : 'a week';
  if (cost.typicalShare === undefined) {
    return `no basis yet for ${name} (${cost.basisCount} of ${minSamples} beads)`;
  }
  const pct = cost.typicalShare < 1 ? 'under 1%' : `about ${Math.round(cost.typicalShare)}%`;
  return `a typical bead uses ${pct} of ${name} (based on ${cost.basisCount} bead${cost.basisCount === 1 ? '' : 's'})`;
}
