/**
 * Where each capacity period is heading (bw-hjrn.7): one pure answer, from a `CapacityReading` (capacity.ts), the
 * reserve settings and now, that every capacity warning, ask and suggestion in bw-hjrn reads, so they never
 * disagree with each other or with the ledger's meters. The projection helpers the meters draw from
 * (`projectedUtilization`, `PROJECTION_MIN_ELAPSED`, the two period lengths) live here too, moved from
 * views/dispatchPanelModel.ts, which re-exports them.
 *
 * Nothing acts on the outlook in this file: it warns and asks elsewhere (bw-hjrn.9, .11, .12), never holds work
 * by itself. No `vscode` import.
 */

import type { CapacityReading, CapacityWindow } from './capacity';

export const WINDOW_DURATION_MS = 5 * 60 * 60 * 1000;
export const WEEK_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

/** No projection before this much of the period has elapsed: one reading is too noisy to extrapolate from. */
export const PROJECTION_MIN_ELAPSED = 0.05;

/**
 * The fraction of `durationMs` already elapsed, inferred from `resetsAt` alone: the SDK's experimental usage
 * probe (capacity.ts) reports only the reset time and the current utilization, not when the rolling window
 * itself opened, so a fixed-length window is assumed. 0 right after it opens, 1 at (or past) `resetsAt`. An
 * unparsable `resetsAt` returns 1 (treat it as fully elapsed, so the projection below falls back to `used`).
 */
export function elapsedFraction(resetsAt: string, durationMs: number, now: number): number {
  const resetMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetMs)) {
    return 1;
  }
  return Math.min(1, Math.max(0, (durationMs - (resetMs - now)) / durationMs));
}

/**
 * The utilization a window is on pace to reach by its own reset, assuming the burn rate since it opened holds
 * steady: one reading is all there is (no sampled history), so this is a linear extrapolation, always labelled
 * "estimated" where it is shown. Unclamped above 100 (bw-rnhf): the pace-projection meter needs to tell over
 * pace from under pace, which a clamp to 100 would erase. Never below what is already used; a window at its
 * very start (elapsed ~0) projects to its own `utilization` rather than spiking on a near-zero divisor.
 */
export function projectedUtilization(w: CapacityWindow, durationMs: number, now: number): number {
  const used = Math.max(0, Math.min(100, w.utilization));
  const frac = elapsedFraction(w.resetsAt, durationMs, now);
  if (frac <= 0) {
    return used;
  }
  return Math.max(used, used / frac);
}

/** `beadweaver.capacity.windowReservePercent` / `weekReservePercent` (preferences.ts `capacityReserve`): the share of each period kept for the user's own use. */
export interface CapacityReserve {
  windowPercent: number;
  weekPercent: number;
}

/** README section 6's recommended defaults (docs/design/source/dispatch-views-rev4/README.md): 15% of each window, a 10% weekly floor. */
export const DEFAULT_WINDOW_RESERVE_PERCENT = 15;
export const DEFAULT_WEEK_RESERVE_PERCENT = 10;

/** Both defaults, for a reader with no settings of its own (a `DispatchModel` built without `capacityReserve`). */
export const DEFAULT_CAPACITY_RESERVE: CapacityReserve = { windowPercent: DEFAULT_WINDOW_RESERVE_PERCENT, weekPercent: DEFAULT_WEEK_RESERVE_PERCENT };

/**
 * A period is going unused once its projection at reset falls this many points short of where the reserve
 * starts -- the same margin the status bar's going-unused warning uses below 100% (needsYouModel.ts), so noise
 * around an essentially-full period does not flap the state.
 */
export const GOING_UNUSED_MARGIN_PCT = 5;

/**
 * - `in-reserve`: already at or past where the reserve starts.
 * - `will-run-out`: on pace to cross into the reserve before the period resets.
 * - `going-unused`: on pace to reset with room to spare short of the reserve.
 * - `ok`: none of these, or too early in the period to project.
 */
export type OutlookState = 'ok' | 'will-run-out' | 'in-reserve' | 'going-unused';

export interface PeriodOutlook {
  /** Percentage of the period used, 0-100. */
  used: number;
  /** Projected utilization at reset (unclamped above 100); undefined before `PROJECTION_MIN_ELAPSED` of the period. */
  projected: number | undefined;
  /** Utilization where the user's reserve begins: 100 minus the reserve percent. */
  reserveStart: number;
  /** Epoch ms the period resets. */
  resetsAt: number;
  /** Epoch ms the period reaches `reserveStart` at the current pace; only when that is after now and before reset. */
  reachesReserveAt?: number;
  /** Epoch ms the period reaches 100% at the current pace; only when that is before reset. */
  runsOutAt?: number;
  state: OutlookState;
}

/** The two periods' outlooks; a period the reading does not report (or no reading at all) is undefined, never a zero. */
export interface CapacityOutlook {
  window: PeriodOutlook | undefined;
  week: PeriodOutlook | undefined;
}

function periodOutlook(w: CapacityWindow | undefined, durationMs: number, reservePercent: number, now: number): PeriodOutlook | undefined {
  if (!w) {
    return undefined;
  }
  const used = Math.max(0, Math.min(100, w.utilization));
  const reserveStart = 100 - reservePercent;
  const frac = elapsedFraction(w.resetsAt, durationMs, now);
  const resetsAt = Number.isFinite(Date.parse(w.resetsAt)) ? Date.parse(w.resetsAt) : now;
  const projected = frac >= PROJECTION_MIN_ELAPSED ? projectedUtilization(w, durationMs, now) : undefined;

  // Linear pace since the period opened (the same assumption `projectedUtilization` makes), in % per ms.
  const rate = projected !== undefined && used > 0 ? used / (frac * durationMs) : 0;
  const reachAt = (pct: number): number | undefined => {
    if (rate <= 0 || used >= pct) {
      return undefined;
    }
    const at = now + (pct - used) / rate;
    return at < resetsAt ? at : undefined;
  };

  let state: OutlookState;
  if (used >= reserveStart) {
    state = 'in-reserve';
  } else if (projected === undefined) {
    state = 'ok';
  } else if (projected > reserveStart) {
    state = 'will-run-out';
  } else if (projected <= reserveStart - GOING_UNUSED_MARGIN_PCT) {
    state = 'going-unused';
  } else {
    state = 'ok';
  }

  const reachesReserveAt = reachAt(reserveStart);
  const runsOutAt = reachAt(100);
  return {
    used,
    projected,
    reserveStart,
    resetsAt,
    ...(reachesReserveAt !== undefined ? { reachesReserveAt } : {}),
    ...(runsOutAt !== undefined ? { runsOutAt } : {}),
    state,
  };
}

/** Where the window and the week are each heading, as of `now` (epoch ms). */
export function capacityOutlook(reading: CapacityReading | undefined, reserve: CapacityReserve, now: number): CapacityOutlook {
  return {
    window: periodOutlook(reading?.window, WINDOW_DURATION_MS, reserve.windowPercent, now),
    week: periodOutlook(reading?.week, WEEK_DURATION_MS, reserve.weekPercent, now),
  };
}
