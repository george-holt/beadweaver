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

/**
 * Job size 1-5 from an API-rate cost in dollars, on the fixed doubling bands the human chose (bw-1wr.13,
 * docs/design/conventions.md "Judgment keys"): under 1.50 is 1, under 3 is 2, under 6 is 3, under 12 is 4, else 5.
 * The cost is an input to the size only; it is never shown as money.
 */
export function sizeOfCost(usd: number): number {
  return usd < 1.5 ? 1 : usd < 3 ? 2 : usd < 6 ? 3 : usd < 12 ? 4 : 5;
}

/** The size a bead takes when nothing measured exists either (the middle of the scale, as a missing judgment is). */
export const DEFAULT_SIZE = 3;

/** The merged beads' median API-rate cost (`dispatch_usage.total_cost_usd`); undefined when none carries a bill. */
function medianCostOf(merged: readonly Issue[]): number | undefined {
  return median(defined(merged.map((i) => billOf(i).usage?.total_cost_usd)));
}

/**
 * The measured default for `rank_size` (bw-1wr.14): the band of the median cost over the epic's merged children,
 * else over every merged bead in the project, else 3. A size a human set never reaches here (the reader's own or
 * inherited value wins first). `epicOf` maps a bead to its epic id, as the model resolves it.
 */
export function measuredSizeOf(issues: readonly Issue[], epicId: string | undefined, epicOf: (i: Issue) => string | undefined): number {
  const merged = issues.filter(isMerged);
  const own = epicId === undefined ? undefined : medianCostOf(merged.filter((i) => epicOf(i) === epicId));
  const cost = own ?? medianCostOf(merged);
  return cost === undefined ? DEFAULT_SIZE : sizeOfCost(cost);
}

/** Merged peers needed before a bead is judged against them: below this the figures are shown and nothing is called an outlier (bw-stxq.6). */
export const MIN_PEERS = 10;

/** `beadweaver.cost.outlierMedianMultiple` and `beadweaver.cost.outlierPercentile`: the two thresholds a bead must be above to be an outlier. */
export interface OutlierPrefs {
  medianMultiple: number;
  percentile: number;
}

export const DEFAULT_OUTLIER_PREFS: OutlierPrefs = { medianMultiple: 3, percentile: 90 };

/** Reads `cost.outlierMedianMultiple` and `cost.outlierPercentile` (keys under `beadweaver.`); anything not in range falls back to the default. */
export function readOutlierPrefs(read: (key: string) => unknown): OutlierPrefs {
  const m = read('cost.outlierMedianMultiple');
  const p = read('cost.outlierPercentile');
  return {
    medianMultiple: typeof m === 'number' && Number.isFinite(m) && m > 1 ? m : DEFAULT_OUTLIER_PREFS.medianMultiple,
    percentile: typeof p === 'number' && Number.isFinite(p) && p > 0 && p < 100 ? p : DEFAULT_OUTLIER_PREFS.percentile,
  };
}

/** The nearest-rank percentile (1-100) of `values`; undefined when empty. */
function percentileOf(values: readonly number[], p: number): number | undefined {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1]!;
}

/** What beads of one issue type usually cost: list-price dollars over the merged peers that recorded a bill. */
export interface PeerBaseline {
  issueType: string;
  /** Peers the figures are drawn from. */
  basisCount: number;
  medianUsd?: number;
  /** The `percentile`th percentile of the peers' cost. */
  percentileUsd?: number;
  percentile: number;
  /** At least {@link MIN_PEERS} peers: only then may a bead be called an outlier. */
  judged: boolean;
}

/**
 * The peer baseline for `issueType` (bw-stxq.6): median and percentile over merged beads of that type with a recorded
 * cost, leaving out `excludeId` (the bead being judged is not its own peer).
 */
export function peerBaselineOf(issues: readonly Issue[], issueType: string, percentile: number = DEFAULT_OUTLIER_PREFS.percentile, excludeId?: string): PeerBaseline {
  const costs = defined(
    issues.filter((i) => i.issueType === issueType && i.id !== excludeId && isMerged(i)).map((i) => billOf(i).usage?.total_cost_usd),
  );
  return {
    issueType,
    basisCount: costs.length,
    medianUsd: median(costs),
    percentileUsd: percentileOf(costs, percentile),
    percentile,
    judged: costs.length >= MIN_PEERS,
  };
}

export interface OutlierVerdict {
  /** The bead's cost as a multiple of the peers' median. */
  multiple: number;
  outlier: boolean;
}

/**
 * How far `costUsd` is above its peers, or undefined when it cannot be judged (fewer than {@link MIN_PEERS} peers).
 * An outlier is above both `medianMultiple` times the median and the percentile: a heavy-tailed type is not flagged for
 * an ordinary tail bead.
 */
export function outlierOf(costUsd: number, baseline: PeerBaseline, prefs: OutlierPrefs): OutlierVerdict | undefined {
  if (!baseline.judged || baseline.medianUsd === undefined || baseline.medianUsd <= 0 || baseline.percentileUsd === undefined) {
    return undefined;
  }
  return {
    multiple: costUsd / baseline.medianUsd,
    outlier: costUsd > prefs.medianMultiple * baseline.medianUsd && costUsd > baseline.percentileUsd,
  };
}

/** The estimate's basis, stated plainly: "based on 12 merged beads", or "no history yet" with none. */
export function estimateBasisText(estimate: Estimate): string {
  return estimate.basisCount === 0 ? 'no history yet' : `based on ${estimate.basisCount} merged bead${estimate.basisCount === 1 ? '' : 's'}`;
}
