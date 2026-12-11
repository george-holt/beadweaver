/**
 * The writer behind the whole "Set Up Validations..." walkthrough (bw-smtx, docs/design/conventions.md "Validations"): the setup
 * session agrees the project's validations table with the user, step by step, then writes all of it here and nowhere else. It
 * extends the gate-only writer (`setGateCommands.ts`, bw-thax.3). No `vscode` import: `scripts/set-gate-commands.js` runs it under
 * plain node.
 *
 * The input is the whole table the user agreed, not a patch: a key it leaves out is written as its default (removed from the
 * file), which is how "skip this step" and "go back to the default" both work. Every entry is checked against the parsing the
 * runtime uses (`parseValidation`, `INERT`) before anything is written, so a value the runtime would misread or drop is refused
 * with the reason and the file is left as it was.
 */

import * as fs from 'fs';
import * as path from 'path';
import { INERT } from '../dispatch/permissions';
import { EVENT_MERGE_GATE, EVENT_MERGED, gateCommandsOf, parseCron, parseValidation, resolveValidations, type Validation } from '../dispatch/validations';
import { projectSettingsPath, readProjectSettings, validationsOf, type PostMergeFailure, type QueueRerun } from './projectSettings';

/** What the session hands the writer, and what `currentTable` shows it: the table's six steps (the gate counts as the first). */
export interface ValidationTableInput {
  /** The `bead.merge-gate` commands: the gate. Never empty. */
  gateCommands: string[];
  /** Step 1: `{ "<a gate command>": ["kit/", "!kit/test/"] }`; a gate command not named always runs. */
  gatePaths?: Record<string, string[]>;
  /** Steps 2 and 3: after-merge tiers (`event` / `bead.merged`, `paths`) and scheduled runs (`cooldown`, `cron`; also `condition`, `manual`). */
  validations?: Validation[];
  /** Step 3: local-time `"22:00-06:00"` windows in which a cron or condition run never starts. */
  quietWindows?: string[];
  /** Step 4: `revert` (default) or `fixForward`. */
  onPostMergeFailure?: PostMergeFailure;
  /** Step 5: `whenChanged` (default), `always`, or `never` (which needs `onPostMergeFailure` set). */
  queueRerun?: QueueRerun;
  /** Step 6: extra commands a dispatched session may run for red/green TDD. */
  allowedCommands?: string[];
}

export type SetTableResult = { ok: true; table: Validation[]; file: string } | { ok: false; error: string };

const QUIET_WINDOW = /^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/;

function refusedCommands(commands: readonly string[]): string[] {
  return commands.filter((c) => !INERT.test(c) || c.startsWith('-'));
}

const REFUSED = (what: string, bad: readonly string[]) =>
  `${what}: refused (only letters, digits, spaces and . _ : / = @ + - are allowed, and no leading -): ${bad.join(' | ')}`;

const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string' && s.trim() !== '');

/** One table entry, or the reason it cannot be written. Stricter than `parseValidation`, which drops silently. */
function checkEntry(raw: unknown): { entry: Validation } | { error: string } {
  const name = raw !== null && typeof raw === 'object' ? (raw as { name?: unknown }).name : undefined;
  const label = typeof name === 'string' && name.trim() !== '' ? `validation "${name}"` : 'a validation';
  const r = (raw ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string' || name.trim() === '') {
    return { error: `${label} needs a name` };
  }
  if (name === 'gate') {
    return { error: `${label}: "gate" is the name of gateCommands; put the gate commands in gateCommands` };
  }
  if (!isStringList(r.commands) || r.commands.length === 0) {
    return { error: `${label} needs at least one command, none of them blank` };
  }
  const refused = refusedCommands(r.commands);
  if (refused.length > 0) {
    return { error: REFUSED(label, refused) };
  }
  switch (r.trigger) {
    case 'cooldown':
      break;
    case 'cron':
      if (typeof r.schedule !== 'string' || !parseCron(r.schedule)) {
        return { error: `${label}: a cron schedule is five fields (minute hour day-of-month month day-of-week), got ${JSON.stringify(r.schedule)}` };
      }
      break;
    case 'condition':
      if (typeof r.check !== 'string' || refusedCommands([r.check]).length > 0 || r.check.trim() === '') {
        return { error: REFUSED(`${label} check`, [String(r.check)]) };
      }
      break;
    case 'event':
      if (r.on !== EVENT_MERGED) {
        return { error: `${label}: an event here is "${EVENT_MERGED}" (after each landed merge); the merge gate is gateCommands, got ${JSON.stringify(r.on)}` };
      }
      break;
    case 'manual':
      break;
    default:
      return { error: `${label}: unknown trigger ${JSON.stringify(r.trigger)} (use cooldown, cron, condition, event or manual)` };
  }
  if (r.trigger === 'cooldown' && typeof r.interval !== 'string') {
    return { error: `${label}: a cooldown needs an interval like "30m", "2h" or "1d"` };
  }
  const entry = parseValidation(r);
  return entry ? { entry } : { error: `${label}: not a usable entry (a cooldown's interval is <n>m, <n>h or <n>d, got ${JSON.stringify(r.interval)})` };
}

/** The settings-file keys the table owns, built from `input`, or the reason the input is refused. Nothing is written here. */
function plan(input: unknown): { keys: Record<string, unknown>; entries: Validation[] } | { error: string } {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'the table must be a JSON object' };
  }
  const t = input as Record<string, unknown>;
  const gate = Array.isArray(t.gateCommands) ? t.gateCommands.map((c) => (typeof c === 'string' ? c.trim() : '')) : [];
  if (gate.length === 0 || gate.some((c) => c === '')) {
    return { error: 'give at least one gate command, none of them blank (gateCommands)' };
  }
  const badGate = refusedCommands(gate);
  if (badGate.length > 0) {
    return { error: REFUSED('gateCommands', badGate) };
  }
  const gatePaths: Record<string, string[]> = {};
  if (t.gatePaths !== undefined) {
    if (t.gatePaths === null || typeof t.gatePaths !== 'object' || Array.isArray(t.gatePaths)) {
      return { error: 'gatePaths must be { "<gate command>": ["path/", "!excluded/"] }' };
    }
    for (const [command, paths] of Object.entries(t.gatePaths)) {
      if (!gate.includes(command)) {
        return { error: `gatePaths names "${command}", which is not one of gateCommands (${gate.join(' | ')})` };
      }
      if (!isStringList(paths) || paths.length === 0) {
        return { error: `gatePaths for "${command}" must be a list of paths, none blank` };
      }
      gatePaths[command] = paths;
    }
  }
  const allowed = t.allowedCommands === undefined ? [] : t.allowedCommands;
  if (!isStringList(allowed)) {
    return { error: 'allowedCommands must be a list of commands, none blank' };
  }
  const badAllowed = refusedCommands(allowed);
  if (badAllowed.length > 0) {
    return { error: REFUSED('allowedCommands', badAllowed) };
  }
  const windows = t.quietWindows === undefined ? [] : t.quietWindows;
  if (!isStringList(windows) || windows.some((w) => !QUIET_WINDOW.test(w.trim()))) {
    return { error: `a quiet window is "HH:MM-HH:MM" in local time, got ${JSON.stringify(t.quietWindows)}` };
  }
  if (t.onPostMergeFailure !== undefined && t.onPostMergeFailure !== 'revert' && t.onPostMergeFailure !== 'fixForward') {
    return { error: `onPostMergeFailure is revert or fixForward, got ${JSON.stringify(t.onPostMergeFailure)}` };
  }
  if (t.queueRerun !== undefined && t.queueRerun !== 'whenChanged' && t.queueRerun !== 'always' && t.queueRerun !== 'never') {
    return { error: `queueRerun is whenChanged, always or never, got ${JSON.stringify(t.queueRerun)}` };
  }
  if (t.queueRerun === 'never' && t.onPostMergeFailure === undefined) {
    return { error: 'queueRerun never needs onPostMergeFailure set (revert or fixForward): with no rerun, a red main must already have a chosen response' };
  }
  const rawEntries = t.validations === undefined ? [] : t.validations;
  if (!Array.isArray(rawEntries)) {
    return { error: 'validations must be a list of entries' };
  }
  const entries: Validation[] = [];
  for (const raw of rawEntries) {
    const checked = checkEntry(raw);
    if ('error' in checked) {
      return checked;
    }
    if (entries.some((e) => e.name === checked.entry.name)) {
      return { error: `validation "${checked.entry.name}" is listed twice` };
    }
    entries.push(checked.entry);
  }
  const keys: Record<string, unknown> = { gateCommands: gate, allowedCommands: allowed, validations: entries, quietWindows: windows.map((w) => w.trim()), gatePaths };
  if (t.onPostMergeFailure !== undefined) {
    keys.onPostMergeFailure = t.onPostMergeFailure;
  }
  if (t.queueRerun !== undefined && t.queueRerun !== 'whenChanged') {
    keys.queueRerun = t.queueRerun;
  }
  return { keys, entries };
}

/** Keys that are removed from the file rather than written empty, so "the default" is the absence of the key. */
const DEFAULT_WHEN_ABSENT = ['gatePaths', 'allowedCommands', 'validations', 'quietWindows', 'onPostMergeFailure', 'queueRerun'] as const;

/**
 * Writes `input` as the project's whole validations table in `home` (other keys kept), then reads it back through
 * `readProjectSettings` and `validationsOf` and compares. A refusal writes nothing, not even an empty file.
 */
export function setValidationTable(home: string, name: string, input: unknown): SetTableResult {
  const planned = plan(input);
  if ('error' in planned) {
    return { ok: false, error: planned.error };
  }
  const dest = projectSettingsPath(home, name);
  let existing: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(fs.readFileSync(dest, 'utf8')) as unknown;
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      existing = raw as Record<string, unknown>;
    }
  } catch {
    // no file yet, or an unreadable one: only the table's own keys are written
  }
  const next: Record<string, unknown> = { ...existing };
  for (const k of DEFAULT_WHEN_ABSENT) {
    delete next[k];
  }
  for (const [k, v] of Object.entries(planned.keys)) {
    const empty = Array.isArray(v) ? v.length === 0 : v !== null && typeof v === 'object' && Object.keys(v).length === 0;
    if (!empty) {
      next[k] = v;
    }
  }
  next.gateCommands = planned.keys.gateCommands;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, JSON.stringify(next, null, 2) + '\n');

  const back = readProjectSettings(home, name);
  const table = validationsOf(back);
  const want = resolveValidations({ ...back, gateCommands: planned.keys.gateCommands as string[], validations: planned.entries });
  if (JSON.stringify(table) !== JSON.stringify(want) || JSON.stringify(gateCommandsOf(table)) !== JSON.stringify(planned.keys.gateCommands)) {
    return { ok: false, error: `wrote ${dest} but read back ${JSON.stringify(table)}` };
  }
  return { ok: true, table, file: dest };
}

/**
 * The project's table as the writer takes it (and so as the setup session starts from it): the effective table, with the aliases
 * (`intervalCommands`, `shadowTiers`) shown as the entries they stand for. Writing it back unchanged leaves the file as it is.
 */
export function currentTable(home: string, name: string): ValidationTableInput {
  const s = readProjectSettings(home, name);
  const table = validationsOf(s);
  const out: ValidationTableInput = { gateCommands: gateCommandsOf(table) };
  const rest = table.filter((v) => !(v.trigger === 'event' && v.on === EVENT_MERGE_GATE));
  if (Object.keys(s.gatePaths).length > 0) {
    out.gatePaths = s.gatePaths;
  }
  if (rest.length > 0) {
    out.validations = rest;
  }
  if (s.quietWindows.length > 0) {
    out.quietWindows = s.quietWindows;
  }
  if (s.onPostMergeFailureSet) {
    out.onPostMergeFailure = s.onPostMergeFailure;
  }
  if (s.queueRerun !== 'whenChanged') {
    out.queueRerun = s.queueRerun;
  }
  if (s.allowedCommands.length > 0) {
    out.allowedCommands = s.allowedCommands;
  }
  return out;
}
