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
    log.write(`[verb] ${line()}`);
  }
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
