import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { beadweaverHome } from '../settings/projectSettings';
import { formatDuration } from './dispatchGraphModel';
import { registerLoggedCommand } from './verbLog';

/** The click action's command id -- registered by {@link registerMetricsStatus} itself, the same way the
 * bare `npm run metrics` CLI is the only other way to see this file's contents (bw-mqwq, epic bw-zttx). */
export const METRICS_STATUS_COMMAND = 'beadweaver.metrics.run';

/** A breach, as `scripts/metrics/alerts.js`'s `writeBreaches` writes it. */
export interface Breach {
  metric: string;
  value: number;
  threshold: { min?: number; max?: number };
}

/** `<home>/metrics/breaches.json`, parsed. */
export interface BreachesFile {
  as_of: string;
  breaches: Breach[];
}

export function breachesPath(home: string): string {
  return path.join(home, 'metrics', 'breaches.json');
}

/**
 * `breachesPath(home)`, parsed: `undefined` when the file is missing, unreadable, or not the shape
 * `writeBreaches` writes -- a bad read never takes the status bar down (same contract as
 * `readToolVersionGap`). `home` defaults to `BEADWEAVER_HOME`, else `~/.beadweaver`, matching
 * `scripts/metrics/alerts.js`'s own convention.
 */
export function readBreaches(home: string = beadweaverHome()): BreachesFile | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(breachesPath(home), 'utf8'));
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.as_of !== 'string' || !Array.isArray(obj.breaches)) {
    return undefined;
  }
  return { as_of: obj.as_of, breaches: obj.breaches as Breach[] };
}

const boundText = (t: { min?: number; max?: number }): string => (typeof t.min === 'number' ? `>= ${t.min}` : `<= ${t.max}`);

/**
 * The status bar item's text, or `undefined` to hide the item: hidden with no breaches file at all,
 * or a file whose `breaches` list is empty ("checked, found nothing" -- scripts/metrics/alerts.js's own
 * distinction from "never checked"). Otherwise an icon, the count, and -- once the file is older than
 * `staleAfterMs` -- that age in words, since colour (the caller's `warningBackground`) is never the only
 * signal that the count might be out of date.
 */
export function metricsStatusText(file: BreachesFile | undefined, now: number, staleAfterMs: number): string | undefined {
  if (!file || file.breaches.length === 0) {
    return undefined;
  }
  const n = file.breaches.length;
  const base = `$(warning) ${n} metric alert${n === 1 ? '' : 's'}`;
  const age = now - Date.parse(file.as_of);
  return Number.isFinite(age) && age >= staleAfterMs ? `${base} (${formatDuration(age)} old)` : base;
}

/** The click action's terminal command for `repo`: `scripts/metrics/report.js` prints only its usage line
 * without a repo argument (bw-jqem), and the scripts are the workspace's own, as guardFriction.ts's are. */
export function metricsReportCommand(repo: string): string {
  return `npm run metrics -- "${repo}"`;
}

/** The tooltip: every breach, then how to act on it. */
export function metricsStatusTooltip(file: BreachesFile): string {
  const lines = file.breaches.map((b) => `${b.metric}: ${b.value} (threshold ${boundText(b.threshold)})`);
  return `${lines.join('\n')}\n\nClick to run npm run metrics.`;
}

export interface MetricsStatusDeps {
  /** The current breaches.json, read at whatever cadence the caller polls at (extension.ts, the same
   * pattern as the tool-version gap) -- this module never schedules its own poll or file watch. */
  breaches(): BreachesFile | undefined;
  now?(): number;
  /** How old `as_of` must be before the item adds its age in words and warns by colour. Default: 24h. */
  staleAfterMs?: number;
  /** `npm run metrics`, in a terminal -- the click action. */
  runReport(): void;
  /** Fires whenever `breaches()`'s value might have changed, so the item re-renders. */
  onDidChange(cb: () => void): vscode.Disposable;
  /** The command id this call registers and binds the item to. Defaults to {@link METRICS_STATUS_COMMAND};
   * a test overrides it so a second call in the same process (beside the real extension's own activation,
   * which already owns the default id) does not collide with an already-registered command. */
  commandId?: string;
}

const DEFAULT_STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/** The status bar item for delivery-metric breaches (bw-mqwq, epic bw-zttx): hidden until
 * `breaches.json` lists any, then an icon, the count, and (past staleness) the file's own age in words. */
export function registerMetricsStatus(deps: MetricsStatusDeps): vscode.Disposable {
  const now = deps.now ?? Date.now;
  const staleAfterMs = deps.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  const commandId = deps.commandId ?? METRICS_STATUS_COMMAND;
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
  item.command = commandId;
  const cmd = registerLoggedCommand(commandId, () => deps.runReport());

  const render = (): void => {
    const file = deps.breaches();
    const text = metricsStatusText(file, now(), staleAfterMs);
    if (!text || !file) {
      item.hide();
      return;
    }
    item.text = text;
    item.tooltip = metricsStatusTooltip(file);
    const age = now() - Date.parse(file.as_of);
    item.backgroundColor = Number.isFinite(age) && age >= staleAfterMs ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    item.show();
  };

  const sub = deps.onDidChange(render);
  render();
  return new vscode.Disposable(() => {
    sub.dispose();
    cmd.dispose();
    item.dispose();
  });
}
