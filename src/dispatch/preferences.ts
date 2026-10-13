/**
 * The dispatch settings (docs/design/dispatch-views.md §4.7), read into the model's inputs. Pure:
 * the reader is a port (`beadweaver.<key>` in extension.ts), and an invalid value falls back to its
 * default rather than failing, so a bad setting never takes the cockpit down.
 */

import { DEFAULT_WAIT_ALERT_MINUTES, DispatchPrefs } from './model/dispatch';

export type TerminalLocation = 'panel' | 'editor';

export interface Preferences extends DispatchPrefs {
  /** Where a session's terminal opens. */
  terminalLocation: TerminalLocation;
}

/** `key` is the setting name under `beadweaver.`, e.g. `lite.maxSessions`. */
export type SettingReader = (key: string) => unknown;

export const DEFAULT_MAX_SESSIONS = 30;
export const DEFAULT_GATE_LABELS: readonly string[] = ['needs-design', 'needs-decision'];
export const DEFAULT_STALE_AFTER_DAYS = 5;

const positiveInt = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : fallback);

export function readPreferences(read: SettingReader): Preferences {
  const labels = read('dispatch.gateLabels');
  const location = read('sessions.terminalLocation');
  return {
    rankMode: read('ranking.epicMode') === 'priorityFirst' ? 'priority' : 'epic',
    cap: positiveInt(read('lite.maxSessions'), DEFAULT_MAX_SESSIONS),
    gateLabels: Array.isArray(labels) ? labels.filter((l): l is string => typeof l === 'string' && l.trim() !== '') : [...DEFAULT_GATE_LABELS],
    staleAfterDays: positiveInt(read('dispatch.staleAfterDays'), DEFAULT_STALE_AFTER_DAYS),
    waitAlertMinutes: positiveInt(read('dispatch.waitAlertMinutes'), DEFAULT_WAIT_ALERT_MINUTES),
    retryBudget: verifyRetries(read),
    terminalLocation: location === 'editor' ? 'editor' : 'panel',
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

export const DEFAULT_ASK_TIMEOUT_SECONDS = 120;

/** `beadweaver.lite.askTimeoutSeconds`: how long a dispatched session's pending ask waits for VS Code to come back (a reload, a quit) before it is denied (bw-qjxw.1). */
export function askTimeoutSeconds(read: SettingReader): number {
  const v = read('lite.askTimeoutSeconds');
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : DEFAULT_ASK_TIMEOUT_SECONDS;
}
