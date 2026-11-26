/**
 * The dispatch settings (docs/design/dispatch-views.md §4.7), read into the model's inputs. Pure:
 * the reader is a port (`beadweaver.<key>` in extension.ts), and an invalid value falls back to its
 * default rather than failing, so a bad setting never takes the cockpit down.
 */

import { BackendChoice, readBackendSetting } from '../backend/backendSelection';
import { CapacityReserve, DEFAULT_WEEK_RESERVE_PERCENT, DEFAULT_WINDOW_RESERVE_PERCENT } from './capacityOutlook';
import { readApiCost } from './apiBudget';
import { validPlanMonthlyPrice } from './capacityStatement';
import { isPlanPool } from './conventions';
import { DEFAULT_RANK_WEIGHTS, DEFAULT_WAIT_ALERT_MINUTES, DispatchPrefs, RANK_WEIGHT_PRESETS, RankPresetName, RankWeights } from './model/dispatch';

export type TerminalLocation = 'panel' | 'editor';

export interface Preferences extends DispatchPrefs {
  /** Where a session's terminal opens. */
  terminalLocation: TerminalLocation;
}

/** `key` is the setting name under `beadweaver.`, e.g. `lite.maxSessions`. */
export type SettingReader = (key: string) => unknown;

// bw-jbnb.7: was 30; claude launches hung for good at 15-25 sessions (bw-eptd.1 spike).
export const DEFAULT_MAX_SESSIONS = 8;
export const DEFAULT_GATE_LABELS: readonly string[] = ['needs-design', 'needs-decision'];
export const DEFAULT_STALE_AFTER_DAYS = 5;

/**
 * `beadweaver.pools`: resource pool name -> max concurrent beads (bw-hjrn.4, rule 4). Default
 * `{ sessions: cap }` -- the implicit whole-cockpit pool, kept readable alongside `lite.maxSessions`
 * until the user decides whether to rename it (docs/design/conventions.md#eligibility); a bead
 * never carries a `pool:sessions` label itself, so this entry never changes eligibility, only the
 * ledger's pools chip. An entry that is not a positive integer is dropped; an invalid setting value
 * (not an object) leaves only the default.
 *
 * A `plan-*` name (bw-sstr.1) defaults to size 1 when the setting does not declare it: `/plan-epic`
 * hands out `pool:plan-<epic>-<n>` labels without asking the user to also declare a size for each
 * one, sidestepping bw-sstr's open question of who declares a pool's size. A declared `plan-*` entry
 * still keeps its declared size; every other undeclared name stays unconstrained, same as before.
 * The default is a lookup-time fallback (a `Proxy` over the declared sizes), not a real entry: it
 * does not show up in `Object.keys()`, so the ledger's pools chip still lists only declared pools.
 */
export function readPools(read: SettingReader, cap: number): Readonly<Record<string, number>> {
  const sizes: Record<string, number> = { sessions: cap };
  const raw = read('pools');
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isInteger(value) && value >= 1) {
        sizes[name] = value;
      }
    }
  }
  return new Proxy(sizes, {
    get(target, prop, receiver): unknown {
      if (typeof prop === 'string' && !(prop in target) && isPlanPool(prop)) {
        return 1;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

const positiveInt = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : fallback);

/**
 * A reader that answers `ranking.epicMode` from the project file's `rankMode` when it has one (bw-dfsv.3: Stealth keeps the
 * choice under ~/.beadweaver instead of in the repo's settings), and every other key from `read`.
 */
export function withProjectRankMode(read: SettingReader, rankMode: 'epicFirst' | 'priorityFirst' | undefined): SettingReader {
  return rankMode === undefined ? read : (key) => (key === 'ranking.epicMode' ? rankMode : read(key));
}

/** What `WorkspaceConfiguration.inspect(key)` returns, the scopes this module cares about. */
export type SettingInspector = (key: string) => { globalValue?: unknown; defaultValue?: unknown } | undefined;

/**
 * A reader that answers `lite.maxSessions` from the user (global) scope only -- the value in VS Code Settings, else the
 * declared default -- and every other key from `read` (bw-yava, amending bw-zeev). A repo's committed `.vscode/settings.json`
 * is workspace scope and never reaches the cap, so the tool/workpiece rule holds: a bead cannot raise the machine's concurrency.
 */
export function withUserScopeCap(read: SettingReader, inspect: SettingInspector): SettingReader {
  return (key) => {
    if (key !== 'lite.maxSessions') {
      return read(key);
    }
    const found = inspect(key);
    return found?.globalValue ?? found?.defaultValue;
  };
}

/** The cap is `lite.maxSessions` (VS Code Settings, user scope, via `withUserScopeCap`); 8 when unset (bw-yava). */
export function readPreferences(read: SettingReader): Preferences {
  const labels = read('dispatch.gateLabels');
  const location = read('lite.terminalLocation');
  const cap = positiveInt(read('lite.maxSessions'), DEFAULT_MAX_SESSIONS);
  return {
    rankMode: read('ranking.epicMode') === 'priorityFirst' ? 'priority' : 'epic',
    cap,
    gateLabels: Array.isArray(labels) ? labels.filter((l): l is string => typeof l === 'string' && l.trim() !== '') : [...DEFAULT_GATE_LABELS],
    staleAfterDays: positiveInt(read('dispatch.staleAfterDays'), DEFAULT_STALE_AFTER_DAYS),
    waitAlertMinutes: positiveInt(read('dispatch.waitAlertMinutes'), DEFAULT_WAIT_ALERT_MINUTES),
    retryBudget: verifyRetries(read),
    mergeFixBudget: mergeFixRetries(read),
    terminalLocation: location === 'editor' ? 'editor' : 'panel',
    pools: readPools(read, cap),
    capacityReserve: capacityReserve(read),
    rankWeights: readRankWeights(read),
    apiCost: readApiCost(read),
    ...(planMonthlyPrice(read) !== undefined ? { planMonthlyPrice: planMonthlyPrice(read) } : {}),
  };
}

/**
 * `beadweaver.ranking.weights` (bw-1wr.14): a preset name (`value-first`, `equal`, `unblock-first`) or an object
 * `{ value, flywheel, unblocks, inflight, age }` of non-negative numbers. An object may name only some keys (the rest
 * keep the default's); a bad name, a non-object or a bad number falls back to the default (Value-first).
 */
export function readRankWeights(read: SettingReader): RankWeights {
  const raw = read('ranking.weights');
  if (typeof raw === 'string') {
    return RANK_WEIGHT_PRESETS[raw as RankPresetName] ?? DEFAULT_RANK_WEIGHTS;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return DEFAULT_RANK_WEIGHTS;
  }
  const o = raw as Record<string, unknown>;
  const w = (k: keyof RankWeights): number => (typeof o[k] === 'number' && Number.isFinite(o[k]) && (o[k] as number) >= 0 ? (o[k] as number) : DEFAULT_RANK_WEIGHTS[k]);
  return { value: w('value'), flywheel: w('flywheel'), unblocks: w('unblocks'), inflight: w('inflight'), age: w('age') };
}

/** The `ranking.epicMode` value Toggle Ranking Mode writes: the opposite of what the setting reads as now. */
export function toggledRankSetting(read: SettingReader): 'epicFirst' | 'priorityFirst' {
  return readPreferences(read).rankMode === 'epic' ? 'priorityFirst' : 'epicFirst';
}

/** `beadweaver.lite.sessionCommand`: a command line that replaces the launched `claude` session, `{id}` substituted; undefined (the default) when unset or blank. */
export function sessionCommandOverride(read: SettingReader): string | undefined {
  const v = read('lite.sessionCommand');
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

export const DEFAULT_VERIFY_RETRIES = 1;

/** `beadweaver.lite.verifyRetries`: how many times a failed verify goes back to its session before the bead is Stuck. */
export function verifyRetries(read: SettingReader): number {
  const v = read('lite.verifyRetries');
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : DEFAULT_VERIFY_RETRIES;
}

export const DEFAULT_VERIFY_START_SECONDS = 60;

/**
 * `beadweaver.lite.verifyStartSeconds` in ms (bw-xncg.2): how long another window's `verify_claim` holds a verify back
 * before this window's reconciler takes it over. The claiming window refreshes its claim at half this while its verify
 * runs. At least 1 second (a value under that falls back to the default).
 */
export function verifyStartMs(read: SettingReader): number {
  return positiveInt(read('lite.verifyStartSeconds'), DEFAULT_VERIFY_START_SECONDS) * 1000;
}

/** `beadweaver.backend` (bw-hs8.6): which backend a sling right now goes to. Read fresh at each sling, so Switch takes effect on the next dispatch only; a bead already running keeps the backend it was launched with (its own `dispatch_backend` metadata, not this). */
export function currentBackend(read: SettingReader): BackendChoice {
  return readBackendSetting(read);
}

export const DEFAULT_MERGE_LAND_RETRIES = 3;

/**
 * `beadweaver.lite.mergeLandRetries`: how many times the merge queue retries a land rejected because `main` moved
 * between its fetch and its push (bw-hvjk) -- re-fetching, re-squashing and re-pushing from scratch each time --
 * before the bead goes Stuck with the final reason. At least 1 (a value under that falls back to the default).
 */
export function mergeLandRetries(read: SettingReader): number {
  return positiveInt(read('lite.mergeLandRetries'), DEFAULT_MERGE_LAND_RETRIES);
}

export const DEFAULT_MERGE_BATCH_SIZE = 1;

/**
 * `beadweaver.lite.mergeBatchSize` (bw-vvke): how many ready beads the merge queue checks together as one batch.
 * 1 (the default, and any invalid value) merges every bead alone, as before batching existed.
 */
export function mergeBatchSize(read: SettingReader): number {
  return positiveInt(read('lite.mergeBatchSize'), DEFAULT_MERGE_BATCH_SIZE);
}

export const DEFAULT_MERGE_FIX_RETRIES = 2;

/**
 * `beadweaver.lite.mergeFixRetries`: how many times the merge queue sends a merge conflict or a test failing after
 * the merge back to the bead's own session (bw-eptd.8) before the bead waits on the human. 0 turns it off.
 */
export function mergeFixRetries(read: SettingReader): number {
  const v = read('lite.mergeFixRetries');
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : DEFAULT_MERGE_FIX_RETRIES;
}

/** `beadweaver.capacity.planMonthlyPrice` (bw-stxq.3): the plan's monthly price in dollars; undefined when unset (0 or invalid). */
export function planMonthlyPrice(read: SettingReader): number | undefined {
  return validPlanMonthlyPrice(read('capacity.planMonthlyPrice'));
}

/** A reserve percent from 0 up to (not including) 100; anything else falls back to its default. */
const reservePercent = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 100 ? v : fallback);

/**
 * `beadweaver.capacity.windowReservePercent` and `weekReservePercent` (bw-hjrn.7): the share of each period kept
 * for the user's own use, read into the capacity outlook (capacityOutlook.ts). README section 6's recommended
 * defaults, 15 and 10. A setting only: nothing holds work on it (bw-hjrn's warn-and-ask re-plan).
 */
export function capacityReserve(read: SettingReader): CapacityReserve {
  return {
    windowPercent: reservePercent(read('capacity.windowReservePercent'), DEFAULT_WINDOW_RESERVE_PERCENT),
    weekPercent: reservePercent(read('capacity.weekReservePercent'), DEFAULT_WEEK_RESERVE_PERCENT),
  };
}
