import * as assert from 'assert';
import { NO_BUDGET_HINT, apiSpendThisMonth, buildApiBudget, readApiCost, validPriceMultiplier } from '../../../dispatch/apiBudget';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { LIVE_SESSIONS, NOW, bead } from './model/fixture';

const USAGE = (usd: number) => JSON.stringify({ total_cost_usd: usd, input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });
const apiBead = (id: string, usd: number, startedAt = '2026-10-02T00:00:00Z') =>
  bead(id, { status: 'closed', metadata: { billing_mode: 'api', dispatch_started_at: startedAt, dispatch_usage: USAGE(usd) } });
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 8, gateLabels: [], staleAfterDays: 5, waitAlertMinutes: 30, retryBudget: 1, mergeFixBudget: 2 } as DispatchPrefs;
const viewOf = (issues = [apiBead('bw-a', 2), apiBead('bw-b', 3)], over: Partial<DispatchPrefs> = {}) =>
  buildDispatchView(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, { ...PREFS, ...over }), undefined, undefined, NOW);

suite('apiBudget', () => {
  test('settings: multiplier defaults to 1, a bad one is list price, a budget must be positive', () => {
    assert.strictEqual(readApiCost(() => undefined).priceMultiplier, 1);
    assert.strictEqual(validPriceMultiplier(-2), 1);
    assert.strictEqual(validPriceMultiplier(0.8), 0.8);
    assert.strictEqual(readApiCost((k) => (k === 'cost.apiMonthlyBudget' ? 0 : undefined)).monthlyBudgetUsd, undefined);
    assert.strictEqual(readApiCost((k) => (k === 'cost.apiMonthlyBudget' ? 100 : undefined)).monthlyBudgetUsd, 100);
  });

  test('with a budget the meter shows spent to date, projected month-end and the reserve', () => {
    // 2026-10-10: 9 of 31 days elapsed, so $10 spent projects to 10 * 31 / 9.
    const v = buildApiBudget({ priceMultiplier: 1, monthlyBudgetUsd: 100, reservePercent: 10 }, 10, NOW);
    assert.strictEqual(v.kind, 'meter');
    if (v.kind !== 'meter') {
      return;
    }
    assert.strictEqual(v.spentLabel, '$10.00 of $100.00 spent');
    assert.strictEqual(v.projectedLabel, '$34.44 projected by month-end');
    assert.match(v.reserveLabel, /^\$10\.00 reserve \(10%\)/);
    assert.strictEqual(v.overPace, false);
  });

  test('a projection past the budget less its reserve is over pace', () => {
    const v = buildApiBudget({ priceMultiplier: 1, monthlyBudgetUsd: 30, reservePercent: 10 }, 10, NOW);
    assert.ok(v.kind === 'meter' && v.overPace);
  });

  test('the first days of a month do not project', () => {
    const v = buildApiBudget({ priceMultiplier: 1, monthlyBudgetUsd: 100, reservePercent: 10 }, 1, Date.parse('2026-10-02T00:00:00Z'));
    assert.ok(v.kind === 'meter' && v.projectedUsd === undefined && /too early/i.test(v.projectedLabel));
  });

  test('the ledger view carries the meter, spend scaled by the multiplier and only this month\'s API beads', () => {
    const issues = [apiBead('bw-a', 2), apiBead('bw-b', 3), apiBead('bw-old', 50, '2026-09-20T00:00:00Z')];
    assert.strictEqual(apiSpendThisMonth(issues, 2, NOW), 10);
    const v = viewOf(issues, { apiCost: { priceMultiplier: 2, monthlyBudgetUsd: 100, reservePercent: 10 } }).apiBudget;
    assert.ok(v && v.kind === 'meter');
    assert.strictEqual(v.kind === 'meter' && v.spentUsd, 10);
  });

  test('with no budget set there is no meter, only a one-line hint', () => {
    const v = viewOf().apiBudget;
    assert.deepStrictEqual(v, { kind: 'hint', text: NO_BUDGET_HINT });
    assert.ok(!NO_BUDGET_HINT.includes('\n'));
  });
});
