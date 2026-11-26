/**
 * API-mode costs (bw-stxq.8): in API billing a dollar figure is a real charge, so it is labelled as one, scaled by
 * `beadweaver.cost.priceMultiplier` (a discounted or Bedrock/Vertex rate), and set against an optional
 * `beadweaver.cost.apiMonthlyBudget`. Unspent budget does not expire, so the meter shows pace (spent to date,
 * projected month-end) and the reserve, not use-it-or-lose-it. Pure, no `vscode` import. Beadweaver never asks for an
 * admin key and does not reconcile invoices.
 */

import type { Issue } from '../backend/types';
import type { BillingMode } from './billingMode';
import { isBillingMode } from './billingMode';
import { billOf } from './bill';
import { META_BILLING_MODE, META_DISPATCH_STARTED_AT } from './conventions';

export interface ApiCostPrefs {
  /** `beadweaver.cost.priceMultiplier`: 1 is list price. */
  priceMultiplier: number;
  /** `beadweaver.cost.apiMonthlyBudget` in dollars; undefined when not set. */
  monthlyBudgetUsd?: number;
  /** `beadweaver.cost.apiBudgetReservePercent`: the share of the budget kept back, 0 up to (not including) 100. */
  reservePercent: number;
}

export const DEFAULT_PRICE_MULTIPLIER = 1;
export const DEFAULT_API_BUDGET_RESERVE_PERCENT = 10;
export const DEFAULT_API_COST: ApiCostPrefs = { priceMultiplier: DEFAULT_PRICE_MULTIPLIER, reservePercent: DEFAULT_API_BUDGET_RESERVE_PERCENT };

/** A multiplier must be a positive finite number; anything else is list price. */
export function validPriceMultiplier(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : DEFAULT_PRICE_MULTIPLIER;
}

/** Reads the `cost.*` settings (keys under `beadweaver.`). */
export function readApiCost(read: (key: string) => unknown): ApiCostPrefs {
  const budget = read('cost.apiMonthlyBudget');
  const reserve = read('cost.apiBudgetReservePercent');
  return {
    priceMultiplier: validPriceMultiplier(read('cost.priceMultiplier')),
    ...(typeof budget === 'number' && Number.isFinite(budget) && budget > 0 ? { monthlyBudgetUsd: budget } : {}),
    reservePercent: typeof reserve === 'number' && Number.isFinite(reserve) && reserve >= 0 && reserve < 100 ? reserve : DEFAULT_API_BUDGET_RESERVE_PERCENT,
  };
}

/** A list-price dollar figure as the user is charged. */
export function applyPriceMultiplier(listUsd: number, multiplier: number): number {
  return listUsd * validPriceMultiplier(multiplier);
}

const usd = (n: number): string => `$${n.toFixed(2)}`;

export type ApiBudgetView =
  | {
      kind: 'meter';
      budgetUsd: number;
      spentUsd: number;
      /** Spent to date extrapolated to month-end; absent in the first days of the month (too early to project). */
      projectedUsd?: number;
      /** The part of the budget kept back. */
      reserveUsd: number;
      /** Projected (or, before a projection exists, spent) is past the budget less its reserve. */
      overPace: boolean;
      spentLabel: string;
      projectedLabel: string;
      reserveLabel: string;
    }
  | { kind: 'hint'; text: string };

/** Days of the month that must have passed before spend is extrapolated. */
const PROJECTION_MIN_DAYS = 3;

export const NO_BUDGET_HINT = 'No monthly budget set. Set beadweaver.cost.apiMonthlyBudget to see spend against pace.';

/** The budget meter for API mode, or the one-line hint when no budget is set. `spentUsd` is already multiplied. */
export function buildApiBudget(cost: ApiCostPrefs, spentUsd: number, now: number): ApiBudgetView {
  if (cost.monthlyBudgetUsd === undefined) {
    return { kind: 'hint', text: NO_BUDGET_HINT };
  }
  const d = new Date(now);
  const dayMs = 24 * 60 * 60 * 1000;
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const monthEnd = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  const elapsed = now - monthStart;
  const projectedUsd = elapsed >= PROJECTION_MIN_DAYS * dayMs ? (spentUsd * (monthEnd - monthStart)) / elapsed : undefined;
  const reserveUsd = (cost.monthlyBudgetUsd * cost.reservePercent) / 100;
  const spendable = cost.monthlyBudgetUsd - reserveUsd;
  return {
    kind: 'meter',
    budgetUsd: cost.monthlyBudgetUsd,
    spentUsd,
    ...(projectedUsd !== undefined ? { projectedUsd } : {}),
    reserveUsd,
    overPace: (projectedUsd ?? spentUsd) > spendable,
    spentLabel: `${usd(spentUsd)} of ${usd(cost.monthlyBudgetUsd)} spent`,
    projectedLabel: projectedUsd !== undefined ? `${usd(projectedUsd)} projected by month-end` : 'Too early in the month to project',
    reserveLabel: `${usd(reserveUsd)} reserve (${cost.reservePercent}%), unspent budget does not expire`,
  };
}

const startOf = (i: Issue): number => {
  const v = i.metadata?.[META_DISPATCH_STARTED_AT];
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? -Infinity : t;
};

/** The billing mode of the bead most recently started (what a session launched now is likely billed as); undefined when none recorded one. */
export function latestBillingMode(issues: readonly Issue[]): BillingMode | undefined {
  let best: { at: number; mode: BillingMode } | undefined;
  for (const i of issues) {
    const m = i.metadata?.[META_BILLING_MODE];
    if (isBillingMode(m) && (!best || startOf(i) >= best.at)) {
      best = { at: startOf(i), mode: m };
    }
  }
  return best?.mode;
}

/** Charges (list price times the multiplier) of API-billed beads started this calendar month (UTC). */
export function apiSpendThisMonth(issues: readonly Issue[], multiplier: number, now: number): number {
  const d = new Date(now);
  const from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const to = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  let sum = 0;
  for (const i of issues) {
    const at = startOf(i);
    const cost = billOf(i).usage?.total_cost_usd;
    if (i.metadata?.[META_BILLING_MODE] === 'api' && cost !== undefined && at >= from && at < to) {
      sum += cost;
    }
  }
  return applyPriceMultiplier(sum, multiplier);
}
