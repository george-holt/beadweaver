/**
 * The kept capacity rate (bw-erbt): the last meter-points-per-million-tokens rate `periodCost` learned from
 * `MIN_CAPACITY_COST_SAMPLES` or more beads, per period, in a small JSON file in the extension's global storage beside
 * `capacity-history.jsonl` (one writer per VS Code profile). When the recent readings give no rate (a new project, a
 * quiet week, a demo source that keeps no history) the kept one stands in, so a plan Bill has a figure most of the time.
 * A newer learned rate always replaces it: that is how a plan or limit change is followed, with no detection of the change.
 *
 * No `vscode` import.
 */

import * as fs from 'fs';
import type { CapacityCost, CapacityPeriod, PeriodCost } from './capacityCost';

export const KEPT_RATE_FILE = 'kept-rate.json';

export interface PeriodRate {
  /** Utilization points (0-100 scale) per million tokens. */
  perMillionTokens: number;
  /** How many beads the rate was learned from. */
  basisCount: number;
  learnedAt: string;
}

export type KeptRate = Partial<Record<CapacityPeriod, PeriodRate>>;

export interface KeptRateStore {
  /** The kept rates; `{}` when there is no file or it cannot be read. */
  read(): KeptRate;
  write(rate: KeptRate): void;
}

const PERIODS: readonly CapacityPeriod[] = ['window', 'week'];

function parsePeriodRate(v: unknown): PeriodRate | undefined {
  const r = v as Partial<PeriodRate> | null;
  return r && typeof r === 'object' && typeof r.perMillionTokens === 'number' && Number.isFinite(r.perMillionTokens) && r.perMillionTokens > 0 && typeof r.basisCount === 'number'
    ? { perMillionTokens: r.perMillionTokens, basisCount: r.basisCount, learnedAt: typeof r.learnedAt === 'string' ? r.learnedAt : '' }
    : undefined;
}

/** The kept rates in a file's text; anything unreadable is "none kept" for that period. */
export function parseKeptRate(text: string): KeptRate {
  try {
    const doc = JSON.parse(text) as Record<string, unknown> | null;
    const kept: KeptRate = {};
    for (const p of PERIODS) {
      const r = parsePeriodRate(doc?.[p]);
      if (r) {
        kept[p] = r;
      }
    }
    return kept;
  } catch {
    return {};
  }
}

export function fileKeptRateStore(file: string): KeptRateStore {
  return {
    read: () => {
      try {
        return parseKeptRate(fs.readFileSync(file, 'utf8'));
      } catch {
        return {};
      }
    },
    write: (rate) => {
      try {
        fs.writeFileSync(file, JSON.stringify(rate, null, 2));
      } catch {
        // A rate that cannot be kept is relearned next time; never fail a render over it.
      }
    },
  };
}

/**
 * `learned` (from the recent readings; undefined when none are kept) with the kept rate filled in where a period has
 * none, and any newly learned positive rate written to the store. A zero rate says the meter did not move, not that
 * beads are free, so it is shown but never kept.
 */
export function resolveCapacityCost(learned: CapacityCost | undefined, store: KeptRateStore, now: () => Date = () => new Date()): CapacityCost {
  const kept = store.read();
  const next: KeptRate = { ...kept };
  let changed = false;
  const resolved = {} as CapacityCost;
  for (const p of PERIODS) {
    const own: PeriodCost = learned?.[p] ?? { basisCount: 0, ownUse: 0, ownUseIntervals: 0 };
    if (own.perMillionTokens !== undefined) {
      const k = kept[p];
      if (own.perMillionTokens > 0 && (k?.perMillionTokens !== own.perMillionTokens || k.basisCount !== own.basisCount)) {
        next[p] = { perMillionTokens: own.perMillionTokens, basisCount: own.basisCount, learnedAt: now().toISOString() };
        changed = true;
      }
      resolved[p] = own;
    } else {
      const k = kept[p];
      resolved[p] = k ? { ...own, perMillionTokens: k.perMillionTokens, basisCount: k.basisCount } : own;
    }
  }
  if (changed) {
    store.write(next);
  }
  return resolved;
}
