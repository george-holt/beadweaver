/**
 * The sling preview's estimate (bw-jmqz.1): medians over this project's own merged beads' bills
 * (bill.ts) -- wall-clock, retries, tokens and dollars -- stated with their exact basis (how many
 * merged beads they are drawn from) so the preview never fakes precision. Zero merged beads is
 * "no history yet": `basisCount` is 0 and every median is undefined, never a guessed number.
 */

import { Issue } from '../backend/types';
import { billOf } from './bill';
import type { CapacityReading } from './capacity';
import { beadRunsOf, CapacityCost, capacityCostOf, totalTokens } from './capacityCost';
import { META_MERGED_COMMIT } from './conventions';

export interface Estimate {
  /** How many merged beads the medians below are drawn from; 0 means no history. */
  basisCount: number;
  medianWallClockMs?: number;
  medianRetries?: number;
  /** Total tokens (input + output + both caches), matching the bead panel's Bill section (beadPanelHtml.ts). */
  medianTokens?: number;
  medianDollars?: number;
  /** A typical bead's share of the window and week (capacityCost.ts, bw-hjrn.10); present only when readings were given. */
  capacity?: CapacityCost;
}

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

const defined = (values: readonly (number | undefined)[]): number[] => values.filter((v): v is number => v !== undefined);

function isMerged(issue: Issue): boolean {
  const v = issue.metadata?.[META_MERGED_COMMIT];
  return typeof v === 'string' && v.trim() !== '';
}

/**
 * The estimate for a Sling Epic preview: medians over every merged bead in `issues`, with their count as the
 * stated basis. Given the capacity reading history (oldest first), also each period's capacity cost, learned from
 * every bead in `issues` that ran (merged or not), with its own basis.
 */
export function estimateOf(issues: readonly Issue[], readings?: readonly CapacityReading[]): Estimate {
  const bills = issues.filter(isMerged).map(billOf);
  return {
    basisCount: bills.length,
    medianWallClockMs: median(defined(bills.map((b) => b.wallClockMs))),
    medianRetries: median(defined(bills.map((b) => b.retries))),
    medianTokens: median(defined(bills.map((b) => (b.usage ? totalTokens(b.usage) : undefined)))),
    medianDollars: median(defined(bills.map((b) => b.usage?.total_cost_usd))),
    ...(readings ? { capacity: capacityCostOf(readings, beadRunsOf(issues)) } : {}),
  };
}

/** The estimate's basis, stated plainly: "based on 12 merged beads", or "no history yet" with none. */
export function estimateBasisText(estimate: Estimate): string {
  return estimate.basisCount === 0 ? 'no history yet' : `based on ${estimate.basisCount} merged bead${estimate.basisCount === 1 ? '' : 's'}`;
}
