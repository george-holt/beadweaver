import { AsyncLocalStorage } from 'node:async_hooks';
import * as vscode from 'vscode';

/**
 * Opt-in verb logging (bw-estf): why a verb on a bead fell through to the "which bead?" QuickPick. When
 * `beadweaver.log.verbs` is on, each verb invocation writes one line to the Beadweaver output channel; off, nothing
 * is formatted or written. docs/design/verb-log.md.
 */
export const VERB_LOG_SETTING = 'log.verbs';

/** The sink a verb path writes to. `enabled` is read at each call, so a toggle needs no reload. */
export interface VerbLog {
  enabled(): boolean;
  write(line: string): void;
}

/** A verb path's optional log: callers do `log?.enabled() && ...` so off costs one property read. */
export type MaybeVerbLog = VerbLog | undefined;

/** Write one line, formatting it only when logging is on. */
export function logVerb(log: MaybeVerbLog, line: () => string): void {
  if (log?.enabled()) {
    const inv = invocation.getStore();
    log.write(`[verb] ${inv === undefined ? '' : `#${inv} `}${line()}`);
  }
}

/** The command invocation the running code belongs to (bw-bscm AC5): `logVerb` tags its lines `#n`, matching the command's own lines. */
const invocation = new AsyncLocalStorage<number>();
let nextInvocation = 1;

/** The one log `activate` wires for the command wrapper and the webview hooks, which have no `deps` to carry it. */
let active: MaybeVerbLog;
export function setActiveVerbLog(log: MaybeVerbLog): void {
  active = log;
}

/** The invocation's outcome: `ok`, `failed` (it resolved `{ ok: false }`) or `threw`. */
function outcomeOf(result: unknown): string {
  return result && typeof result === 'object' && (result as { ok?: unknown }).ok === false ? 'failed' : 'ok';
}

/**
 * Wrap a command handler so it writes one line on invocation and one on completion with a shared `#n` (bw-bscm AC1).
 * Arguments are shown only through `describeArg`. Off, it is the bare call: nothing formatted, no id taken.
 */
export function loggedCommand<A extends unknown[], R>(command: string, fn: (...args: A) => R): (...args: A) => R | Promise<Awaited<R>> {
  return (...args: A) => {
    const log = active;
    if (!log?.enabled()) {
      return fn(...args);
    }
    const id = nextInvocation++;
    const started = Date.now();
    log.write(`[verb] #${id} ${command} start arg=${args.length === 0 ? 'none' : args.map(describeArg).join(' | ')}`);
    const done = (outcome: string) => log.write(`[verb] #${id} ${command} ${outcome} ${Date.now() - started}ms`);
    return invocation.run(id, () => {
      try {
        const r = fn(...args);
        if (r && typeof (r as { then?: unknown }).then === 'function') {
          return (r as unknown as Promise<Awaited<R>>).then(
            (v) => (done(outcomeOf(v)), v),
            (e) => (done('threw'), Promise.reject(e)),
          );
        }
        done(outcomeOf(r));
        return r;
      } catch (e) {
        done('threw');
        throw e;
      }
    });
  };
}

/** `vscode.commands.registerCommand` with the action log: every Beadweaver command registers through this. */
export function registerLoggedCommand(command: string, fn: (...args: any[]) => unknown): vscode.Disposable {
  return vscode.commands.registerCommand(command, loggedCommand(command, fn));
}

/**
 * A webview message a panel handled (bw-bscm AC2): the panel, the message `type` and the bead id when present.
 * Only id-shaped values are written (`describeArg`'s rule); every other field of the payload is ignored.
 */
export function logWebviewMessage(panel: string, message: unknown): void {
  logVerb(active, () => {
    const m = message && typeof message === 'object' ? (message as Record<string, unknown>) : {};
    const bead = [m.id, m.beadId, (m.issue as { id?: unknown } | undefined)?.id].find((v) => typeof v === 'string' && /^bw-/.test(v));
    return `webview ${panel} type=${safe(m.type)}${bead ? ` bead=${safe(bead)}` : ''}`;
  });
}

/** The VS Code setting, cached and kept current by `onDidChangeConfiguration`; dispose to stop listening. */
export function vscodeVerbLog(write: (line: string) => void): VerbLog & vscode.Disposable {
  const read = () => vscode.workspace.getConfiguration('beadweaver').get<boolean>(VERB_LOG_SETTING, false) === true;
  let on = read();
  const sub = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration(`beadweaver.${VERB_LOG_SETTING}`)) {
      on = read();
    }
  });
  return { enabled: () => on, write, dispose: () => sub.dispose() };
}

/** Only things that look like ids or short enum words are ever logged as values; anything else is its length. */
const SAFE_VALUE = /^[A-Za-z0-9_.:-]{1,64}$/;
const safe = (v: unknown): string => (typeof v === 'string' ? (SAFE_VALUE.test(v) ? v : `<string len ${v.length}>`) : typeof v);
const MAX_KEYS = 12;

/**
 * An argument's shape for the log (AC3, AC5): its `typeof`, its top-level key names, and the id-ish fields
 * (`id`, `issue.id`, `beadState`, `type`, `kind`). Never a description, title or other free text.
 */
export function describeArg(arg: unknown): string {
  if (arg === undefined) {
    return 'undefined';
  }
  if (arg === null) {
    return 'null';
  }
  if (typeof arg === 'string') {
    return `string ${safe(arg)}`;
  }
  if (typeof arg !== 'object') {
    return typeof arg;
  }
  const o = arg as Record<string, unknown>;
  const keys = Object.keys(o);
  const shown = keys.slice(0, MAX_KEYS).map((k) => (SAFE_VALUE.test(k) ? k : '<key>'));
  const parts = [`object keys=[${shown.join(',')}${keys.length > MAX_KEYS ? `,+${keys.length - MAX_KEYS}` : ''}]`];
  for (const k of ['id', 'beadState', 'type', 'kind']) {
    if (k in o) {
      parts.push(`${k}=${safe(o[k])}`);
    }
  }
  const issue = o.issue;
  if (issue && typeof issue === 'object') {
    parts.push(`issue.id=${'id' in issue ? safe((issue as { id?: unknown }).id) : 'absent'}`);
  } else if ('issue' in o) {
    parts.push(`issue=${typeof issue}`);
  }
  return parts.join(' ');
}
