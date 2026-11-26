/**
 * Extra usage as real money (bw-stxq.4). Past a plan limit with extra usage switched on, a bead's calls bill at API
 * rates. A bead's extra cost is the list-price cost of its calls made once extra usage was in use; the probe's
 * `used_credits` is authoritative, and any difference from the attributed sum is shown as unattributed. Pure, no
 * `vscode` import.
 *
 * When extra usage began is read from the capacity readings (capacity.ts `ExtraUsage`), never assumed: the reading
 * where `used_credits` first rose (the call that raised it happened after the reading before), or the first reading
 * with the window or the week at 100% while extra usage is enabled, whichever is earlier. A bead whose span has neither
 * never crossed, and has no extra cost at all (not $0).
 *
 * `used_credits` is in minor units of its currency (cents for USD), documented rather than observed on a live response
 * (docs/design/conventions.md "Extra usage: used_credits").
 */

import { Issue } from '../backend/types';
import type { CapacityReading } from './capacity';
import { META_DISPATCH_STARTED_AT, META_HANDOFF_AT } from './conventions';
import type { CostTimelineEntry, CostTimelineResult } from './costTimeline';

/** A difference under half a cent is rounding, not unattributed spend. */
const UNATTRIBUTED_TOLERANCE_USD = 0.005;

export interface ExtraUsageCost {
  /** ISO time from which the bead's calls count as extra usage. */
  beganAt: string;
  /** List-price cost of the bead's priced calls at or after {@link beganAt}. */
  attributedUsd: number;
  /** The change in `used_credits` over the bead's span, in dollars; undefined when the readings do not carry it. */
  usedCreditsUsd?: number;
  /** The figure to show: `used_credits` when it rose, else the attributed sum. */
  shownUsd: number;
  /** `shownUsd` minus the attributed sum when they differ by more than rounding, else 0. */
  unattributedUsd: number;
}

const minorToUsd = (minor: number): number => minor / 100;

/** The window or the week is at 100% with extra usage on: the next call bills as extra usage. */
const exhaustedAt = (r: CapacityReading): boolean => r.extraUsage?.isEnabled === true && ((r.window?.utilization ?? 0) >= 100 || (r.week?.utilization ?? 0) >= 100);

/** When extra usage began within [fromMs, toMs], from `readings` (oldest first); undefined when it did not. */
export function extraUsageBeganMs(readings: readonly CapacityReading[], fromMs: number, toMs: number): number | undefined {
  let prev: CapacityReading | undefined;
  let seenInSpan = false;
  for (const r of readings) {
    const at = Date.parse(r.observedAt);
    if (Number.isNaN(at)) {
      continue;
    }
    if (at < fromMs) {
      prev = r;
      continue;
    }
    if (at > toMs) {
      break;
    }
    if (prev && exhaustedAt(prev) && !seenInSpan) {
      return fromMs; // the bead started with the plan already used up
    }
    seenInSpan = true;
    const e = r.extraUsage;
    const exhausted = exhaustedAt(r);
    const before = prev?.extraUsage?.usedCredits;
    const rose = e?.usedCredits !== undefined && before !== undefined && e.usedCredits > before;
    if (exhausted || rose) {
      // The call that raised `used_credits` came after the previous reading, so that is the earliest it can have begun.
      const riseAt = prev ? Math.max(fromMs, Date.parse(prev.observedAt)) : at;
      return rose ? Math.min(riseAt, at) : at;
    }
    prev = r;
  }
  return undefined;
}

/** `used_credits` change over the span: the last reading in or before it, against the last one before it began. */
function usedCreditsChange(readings: readonly CapacityReading[], fromMs: number, toMs: number): number | undefined {
  let base: number | undefined;
  let last: number | undefined;
  for (const r of readings) {
    const at = Date.parse(r.observedAt);
    const credits = r.extraUsage?.usedCredits;
    if (Number.isNaN(at) || credits === undefined) {
      continue;
    }
    if (at <= fromMs) {
      base = credits;
    } else if (at <= toMs) {
      base ??= credits;
      last = credits;
    }
  }
  return base === undefined || last === undefined ? undefined : minorToUsd(last - base);
}

/**
 * The bead's extra usage cost over [fromMs, toMs] given its calls and the readings; undefined when it never crossed
 * (no reading shows extra usage in use during the span).
 */
export function extraUsageCostOf(entries: readonly CostTimelineEntry[], readings: readonly CapacityReading[], fromMs: number, toMs: number): ExtraUsageCost | undefined {
  const began = extraUsageBeganMs(readings, fromMs, toMs);
  if (began === undefined) {
    return undefined;
  }
  const attributedUsd = entries.reduce((sum, e) => (e.costUsd !== undefined && Date.parse(e.timestamp) >= began ? sum + e.costUsd : sum), 0);
  const usedCreditsUsd = usedCreditsChange(readings, fromMs, toMs);
  const authoritative = usedCreditsUsd !== undefined && usedCreditsUsd > 0;
  const shownUsd = authoritative ? usedCreditsUsd : attributedUsd;
  const diff = shownUsd - attributedUsd;
  return {
    beganAt: new Date(began).toISOString(),
    attributedUsd,
    ...(usedCreditsUsd !== undefined ? { usedCreditsUsd } : {}),
    shownUsd,
    unattributedUsd: Math.abs(diff) >= UNATTRIBUTED_TOLERANCE_USD ? diff : 0,
  };
}

/** {@link extraUsageCostOf} for one bead: its run (start to handoff, or `now` while running) and its sessions' timelines. */
export function extraUsageOfIssue(
  issue: Issue,
  readings: readonly CapacityReading[] | undefined,
  timelines: readonly CostTimelineResult[] | undefined,
  now: number = Date.now(),
): ExtraUsageCost | undefined {
  const fromMs = Date.parse(String(issue.metadata?.[META_DISPATCH_STARTED_AT] ?? ''));
  const handoffMs = Date.parse(String(issue.metadata?.[META_HANDOFF_AT] ?? ''));
  if (!readings || Number.isNaN(fromMs)) {
    return undefined;
  }
  const entries = (timelines ?? []).flatMap((t) => (t.kind === 'ok' ? t.entries : []));
  return extraUsageCostOf(entries, readings, fromMs, Number.isNaN(handoffMs) ? now : handoffMs);
}

const usd = (n: number): string => `$${n.toFixed(2)}`;

/** The Bill's "Extra usage" value: the figure, and the unattributed part named when there is one. */
export function extraUsageText(e: ExtraUsageCost): string {
  // A figure read from `used_credits` carries the unit caveat until a live payload confirms it (conventions.md "Extra usage").
  const notes = [
    ...(e.usedCreditsUsd !== undefined && e.shownUsd === e.usedCreditsUsd ? [SDK_UNIT_NOTE] : []),
    ...(e.unattributedUsd === 0 ? [] : [`${usd(Math.abs(e.unattributedUsd))} ${e.unattributedUsd > 0 ? 'unattributed' : 'more than its calls add up to'}`]),
  ];
  return notes.length === 0 ? usd(e.shownUsd) : `${usd(e.shownUsd)} (${notes.join('; ')})`;
}

/** Said beside every dollar figure read from `used_credits`: its unit is documented, not observed. */
export const SDK_UNIT_NOTE = 'per the SDK documentation';
