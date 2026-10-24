/**
 * The dispatch settings (docs/design/dispatch-views.md §4.7), read into the model's inputs. Pure:
 * the reader is a port (`beadweaver.<key>` in extension.ts), and an invalid value falls back to its
 * default rather than failing, so a bad setting never takes the cockpit down.
 */

import { BackendChoice, readBackendSetting } from '../backend/backendSelection';
import { CapacityReserve, DEFAULT_WEEK_RESERVE_PERCENT, DEFAULT_WINDOW_RESERVE_PERCENT } from './capacityOutlook';
import { isPlanPool } from './conventions';
import { DEFAULT_WAIT_ALERT_MINUTES, DispatchPrefs } from './model/dispatch';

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
    terminalLocation: location === 'editor' ? 'editor' : 'panel',
    pools: readPools(read, cap),
  };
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

/** Where a dispatched session runs (bw-zfkb.2): a visible interactive terminal, or the headless `claude -p` process. */
export type SessionMode = 'terminal' | 'background';

/** `beadweaver.lite.sessionMode`: `terminal` (the default, and for any unknown value) or `background`. */
export function sessionMode(read: SettingReader): SessionMode {
  return read('lite.sessionMode') === 'background' ? 'background' : 'terminal';
}

export const DEFAULT_VERIFY_RETRIES = 1;

/** `beadweaver.lite.verifyRetries`: how many times a failed verify goes back to its session before the bead is Stuck. */
export function verifyRetries(read: SettingReader): number {
  const v = read('lite.verifyRetries');
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : DEFAULT_VERIFY_RETRIES;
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

export const DEFAULT_MERGE_FIX_RETRIES = 2;

/**
 * `beadweaver.lite.mergeFixRetries`: how many times the merge queue sends a rebase conflict or a test failing after
 * the rebase back to the bead's own session (bw-eptd.8) before the bead waits on the human. 0 turns it off.
 */
export function mergeFixRetries(read: SettingReader): number {
  const v = read('lite.mergeFixRetries');
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : DEFAULT_MERGE_FIX_RETRIES;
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

export const DEFAULT_ASK_TIMEOUT_SECONDS = 120;

/** `beadweaver.lite.askTimeoutSeconds`: how long a dispatched session's pending ask waits for VS Code to come back (a reload, a quit) before it is denied (bw-qjxw.1). */
export function askTimeoutSeconds(read: SettingReader): number {
  const v = read('lite.askTimeoutSeconds');
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : DEFAULT_ASK_TIMEOUT_SECONDS;
}
