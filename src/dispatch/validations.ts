/**
 * Validations as one declared table (bw-djaj): a project names each validation, the commands it runs and the
 * trigger that starts it, in the project settings file (`validations`), instead of one bespoke key and one wiring per
 * trigger. Trigger names and fields follow Gas City's orders (docs.gascity.com/tutorials/07-orders.md): `cooldown`
 * (`interval`), `cron` (`schedule`), `condition` (`check`), `event` (`on`) and `manual`; the divergences, and the
 * alias mapping from the three older keys (`gateCommands`, `intervalCommands`/`intervalMinutes`, `shadowTiers`), are
 * in docs/design/conventions.md "Validations". Pure, no `vscode` import: extension.ts wires the clock, git and bd.
 */

import type { ShadowTier } from './shadowRuns';
import { failureTitles, filingRunOf, FilingRun, IntervalChecks, IntervalRun, IntervalState, IntervalStateStore, reachableSince } from './intervalChecks';

/** `pass` (bw-qhkb.6) is Beadweaver's own: a category of the one full pass (fullPass.ts), run in table order after merges. */
export type TriggerKind = 'cooldown' | 'cron' | 'condition' | 'event' | 'manual' | 'pass';

/** Beadweaver's event names for `event` triggers (the event log, bw-vayz.1). */
export const EVENT_MERGE_GATE = 'bead.merge-gate';
export const EVENT_MERGED = 'bead.merged';

export interface Validation {
  name: string;
  commands: string[];
  trigger: TriggerKind;
  /** cooldown: how often, `"30m"` / `"2h"` / `"1d"` (Gas City's spelling). */
  interval?: string;
  /** cron: five fields, minute hour day-of-month month day-of-week, local time. */
  schedule?: string;
  /** condition: a command; the validation fires when it exits 0. */
  check?: string;
  /** event: `bead.merge-gate` (the merge queue's rerun) or `bead.merged` (after each landed merge). */
  on?: string;
  /** event: path prefixes (a leading `!` excludes); the validation runs only when the change touches them. */
  paths?: string[];
  /** Where it runs (bw-tfwx.1): absent is this computer; `githubCi` is a GitHub CI workflow (and optionally one job) that Beadweaver reads, never runs. */
  runsOn?: 'githubCi';
  /** githubCi: the workflow file or name; absent only on the `githubCi` alias, which means any workflow. */
  workflow?: string;
  /** githubCi: one job of that workflow; absent means the whole workflow. */
  job?: string;
  /** githubCi: minutes a job may show no progress before Beadweaver cancels the run as stalled (bw-tfwx.5); absent means 60. */
  stallMinutes?: number;
  /** An agent may ask Beadweaver to run it, only when the project says so; absent means it may not. */
  agentMayRequest?: true;
}

/** Where a validation runs, in words for the `bw validations list` and the settings screens. */
export function whereItRuns(v: Validation): string {
  if (v.runsOn !== 'githubCi') {
    return 'this computer';
  }
  return `GitHub CI: ${v.workflow ?? 'any workflow'}${v.job ? `, job ${v.job}` : ''}`;
}

/** The validation `name` if an agent may ask for it (the project marked it `agentMayRequest`), else undefined. */
export function agentRequestable(table: readonly Validation[], name: string): Validation | undefined {
  return table.find((v) => v.name === name && v.agentMayRequest === true);
}

/** `bw validations list`: one line per validation, its name, where it runs and whether an agent may ask for it. */
export function formatValidationsList(table: readonly Validation[]): string {
  if (table.length === 0) {
    return 'no validations declared\n';
  }
  const width = Math.max(...table.map((v) => v.name.length));
  const where = Math.max(...table.map((v) => whereItRuns(v).length));
  return table.map((v) => `${v.name.padEnd(width)}  ${whereItRuns(v).padEnd(where)}  ${v.agentMayRequest ? 'agent may ask' : 'agent may not ask'}`).join('\n') + '\n';
}

const TRIGGERS: readonly TriggerKind[] = ['cooldown', 'cron', 'condition', 'event', 'manual', 'pass'];

/** The minutes an `interval` string names, or undefined when it is not `<n>m|h|d`. */
export function intervalMinutes(interval: string | undefined): number | undefined {
  const m = /^\s*(\d+)\s*([mhd])\s*$/.exec(interval ?? '');
  if (!m || Number(m[1]) < 1) {
    return undefined;
  }
  return Number(m[1]) * { m: 1, h: 60, d: 1440 }[m[2] as 'm' | 'h' | 'd'];
}

/** One entry of the table as written: the validation, or the reason it is not usable (never throws). */
export function checkValidation(raw: unknown): { ok: true; validation: Validation } | { ok: false; reason: string } {
  const bad = (reason: string) => ({ ok: false as const, reason });
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return bad('not an object');
  }
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
  const name = str(r.name);
  if (!name) {
    return bad('it has no name');
  }
  if (r.runsOn !== undefined && r.runsOn !== 'local' && r.runsOn !== 'githubCi') {
    return bad(`runsOn must be "local" or "githubCi", not ${JSON.stringify(r.runsOn)}`);
  }
  if (r.agentMayRequest !== undefined && typeof r.agentMayRequest !== 'boolean') {
    return bad(`agentMayRequest must be true or false, not ${JSON.stringify(r.agentMayRequest)}`);
  }
  const mark = r.agentMayRequest === true ? { agentMayRequest: true as const } : {};
  if (r.runsOn === 'githubCi') {
    const workflow = str(r.workflow);
    if (!workflow) {
      return bad('a githubCi validation must name its workflow');
    }
    const job = str(r.job);
    if (r.stallMinutes !== undefined && !(typeof r.stallMinutes === 'number' && r.stallMinutes >= 1)) {
      return bad(`stallMinutes must be a number of minutes, 1 or more, not ${JSON.stringify(r.stallMinutes)}`);
    }
    const t = r.trigger === undefined ? 'manual' : TRIGGERS.find((x) => x === r.trigger);
    if (!t) {
      return bad(`trigger ${JSON.stringify(r.trigger)} is not one of ${TRIGGERS.join(', ')}`);
    }
    // bw-tfwx.12: a GitHub CI validation can be required at the merge gate (`event` on `bead.merge-gate`); the queue never runs
    // it, it counts it when it passed on the bead branch's current tip.
    const named = t === 'event' ? str(r.on) : undefined;
    const on = named === EVENT_MERGE_GATE || named === EVENT_MERGED ? named : undefined;
    return { ok: true, validation: { name, commands: [], trigger: t, ...(on ? { on } : {}), runsOn: 'githubCi', workflow, ...(job ? { job } : {}), ...(typeof r.stallMinutes === 'number' ? { stallMinutes: r.stallMinutes } : {}), ...mark } };
  }
  const trigger = TRIGGERS.find((t) => t === r.trigger);
  if (!trigger) {
    return bad(`trigger ${JSON.stringify(r.trigger)} is not one of ${TRIGGERS.join(', ')}`);
  }
  const commands = Array.isArray(r.commands) ? r.commands.filter((c): c is string => typeof c === 'string' && c.trim() !== '') : [];
  if (commands.length === 0) {
    return bad('it has no commands');
  }
  const v: Validation = { name, commands, trigger, ...mark };
  if (trigger === 'cooldown') {
    if (intervalMinutes(str(r.interval)) === undefined) {
      return bad('interval must be like "30m", "2h" or "1d"');
    }
    v.interval = str(r.interval);
  } else if (trigger === 'cron') {
    if (!parseCron(str(r.schedule))) {
      return bad('schedule must be five cron fields');
    }
    v.schedule = str(r.schedule);
  } else if (trigger === 'condition') {
    const check = str(r.check);
    if (!check) {
      return bad('a condition needs a check command');
    }
    v.check = check;
  } else if (trigger === 'event') {
    const on = str(r.on);
    if (on !== EVENT_MERGE_GATE && on !== EVENT_MERGED) {
      return bad(`on must be ${EVENT_MERGE_GATE} or ${EVENT_MERGED}`);
    }
    v.on = on;
    if (Array.isArray(r.paths)) {
      const paths = r.paths.filter((p): p is string => typeof p === 'string' && p.trim() !== '');
      if (paths.length > 0) {
        v.paths = paths;
      }
    }
  }
  return { ok: true, validation: v };
}

/** One entry of the table as written, or undefined when it is not a usable validation (never throws). */
export function parseValidation(raw: unknown): Validation | undefined {
  const r = checkValidation(raw);
  return r.ok ? r.validation : undefined;
}

/** The legacy keys of a project file, as the table entries they stand for (docs/design/conventions.md, "Validations"). */
export interface LegacyKeys {
  gateCommands: readonly string[];
  intervalCommands: readonly string[];
  intervalMinutes: number;
  shadowTiers: readonly ShadowTier[];
  /** The older `githubCi: true` switch, listed as one validation that runs on GitHub CI (bw-tfwx.1). */
  githubCi?: boolean;
}

export function legacyValidations(k: LegacyKeys): Validation[] {
  const out: Validation[] = [];
  if (k.gateCommands.length > 0) {
    out.push({ name: 'gate', commands: [...k.gateCommands], trigger: 'event', on: EVENT_MERGE_GATE });
  }
  if (k.intervalCommands.length > 0) {
    out.push({ name: 'interval', commands: [...k.intervalCommands], trigger: 'cooldown', interval: `${k.intervalMinutes}m` });
  }
  for (const t of k.shadowTiers) {
    out.push({ name: t.tier, commands: [t.command], trigger: 'event', on: EVENT_MERGED, ...(t.paths.length > 0 ? { paths: [...t.paths] } : {}) });
  }
  if (k.githubCi === true) {
    out.push({ name: 'githubCi', commands: [], trigger: 'manual', runsOn: 'githubCi' });
  }
  return out;
}

/**
 * The effective table: the legacy keys read as aliases, then the explicit `validations`; an explicit entry replaces
 * an alias of the same name, so a project can migrate one validation at a time. Nothing declared, nothing runs.
 */
export function resolveValidations(settings: LegacyKeys & { validations: readonly Validation[] }): Validation[] {
  const explicit = new Set(settings.validations.map((v) => v.name));
  return [...legacyValidations(settings).filter((v) => !explicit.has(v.name)), ...settings.validations];
}

/** The commands the merge queue's re-verify runs: every `bead.merge-gate` validation, in table order. */
export function gateCommandsOf(table: readonly Validation[]): string[] {
  return table.filter((v) => v.trigger === 'event' && v.on === EVENT_MERGE_GATE).flatMap((v) => v.commands);
}

/** Each `bead.merged` validation as the shadow tier it is. */
export function mergedTiersOf(table: readonly Validation[]): ShadowTier[] {
  return table.filter((v) => v.trigger === 'event' && v.on === EVENT_MERGED).map((v) => ({ tier: v.name, command: v.commands.join(' && '), paths: v.paths ?? [] }));
}

// --- cron -------------------------------------------------------------------------------------------------------

interface Cron {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domStar: boolean;
  dowStar: boolean;
}

function field(text: string, min: number, max: number): Set<number> | undefined {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) {
      return undefined;
    }
    const step = m[2] === undefined ? 1 : Number(m[2]);
    let lo = min;
    let hi = max;
    if (m[1] !== '*') {
      const [a, b] = m[1].split('-').map(Number);
      lo = a;
      hi = b ?? (m[2] === undefined ? a : max);
    }
    if (step < 1 || lo < min || hi > max || lo > hi) {
      return undefined;
    }
    for (let i = lo; i <= hi; i += step) {
      out.add(i);
    }
  }
  return out;
}

/** A five-field cron schedule, or undefined when it is not one. Day-of-week 7 is Sunday, as in cron. */
export function parseCron(schedule: string | undefined): Cron | undefined {
  const f = (schedule ?? '').trim().split(/\s+/);
  if (f.length !== 5) {
    return undefined;
  }
  const [minute, hour, dom, month, dow] = [field(f[0], 0, 59), field(f[1], 0, 23), field(f[2], 1, 31), field(f[3], 1, 12), field(f[4], 0, 7)];
  if (!minute || !hour || !dom || !month || !dow) {
    return undefined;
  }
  if (dow.has(7)) {
    dow.add(0);
  }
  return { minute, hour, dom, month, dow, domStar: f[2].startsWith('*'), dowStar: f[4].startsWith('*') };
}

const MINUTE = 60_000;

function matches(c: Cron, at: number): boolean {
  const d = new Date(at);
  const day = c.domStar || c.dowStar ? c.dom.has(d.getDate()) && c.dow.has(d.getDay()) : c.dom.has(d.getDate()) || c.dow.has(d.getDay());
  return c.minute.has(d.getMinutes()) && c.hour.has(d.getHours()) && c.month.has(d.getMonth() + 1) && day;
}

/**
 * Whether a `cron` validation is due at `now`, as Gas City's cron does: the matched minute fires once; a scheduled
 * minute missed since `lastRunAt` (the host was asleep, a quiet window) is caught up once, however many were missed;
 * one that has never run is never backfilled, only a match of the current minute fires. At most a year back.
 */
export function cronDue(schedule: string, lastRunAt: number | undefined, now: number): boolean {
  const c = parseCron(schedule);
  if (!c) {
    return false;
  }
  const thisMinute = Math.floor(now / MINUTE) * MINUTE;
  if (lastRunAt === undefined) {
    return matches(c, thisMinute);
  }
  const floor = Math.max(Math.floor(lastRunAt / MINUTE) * MINUTE, thisMinute - 366 * 1440 * MINUTE);
  for (let at = thisMinute; at > floor; at -= MINUTE) {
    if (matches(c, at)) {
      return true;
    }
  }
  return false;
}

/** Whether `at` is inside one of `windows`, each `"HH:MM-HH:MM"` in local time; a window may wrap midnight. */
export function inQuietWindow(windows: readonly string[], at: number): boolean {
  const d = new Date(at);
  const now = d.getHours() * 60 + d.getMinutes();
  return windows.some((w) => {
    const m = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(w);
    if (!m) {
      return false;
    }
    const from = Number(m[1]) * 60 + Number(m[2]);
    const to = Number(m[3]) * 60 + Number(m[4]);
    return from <= to ? now >= from && now < to : now >= from || now < to;
  });
}

// --- the runner -------------------------------------------------------------------------------------------------

export interface ValidationsDeps {
  /** The effective table, read fresh each tick. */
  table(): readonly Validation[];
  /** Quiet windows, read fresh each tick: a cron or condition run never starts inside one. */
  quietWindows(): readonly string[];
  mainTip(): Promise<string | undefined>;
  /** Whether `commit` is an ancestor of `tip` (bw-wxjn); see `IntervalChecksDeps.onMain`. */
  onMain?(commit: string, tip: string): Promise<boolean>;
  /** Runs `v.commands` against `sha` in a clean checkout; `source` tags the run log (`interval`, `cron`, `manual`). */
  run(sha: string, v: Validation, source: string): Promise<IntervalRun>;
  /** Files or updates one red-main bead per title (the same key interval checks use) and responds to it. */
  file(titles: readonly string[], sha: string, since: string | undefined, v: Validation, run?: FilingRun): Promise<void>;
  /** Every finished run of `v`, green or red (bw-xbqv): closes the red-main beads of `v` the run shows fixed. */
  settle?(run: IntervalRun, sha: string, v: Validation, source: string): Promise<void>;
  /** A condition's check command: its exit code. */
  check(command: string): Promise<number>;
  /** One state store per validation name. */
  state(name: string): IntervalStateStore;
  now(): number;
  report?(message: string): void;
}

export type ValidationTick =
  | { name: string; kind: 'green' | 'red' | 'unchanged' | 'skipped' | 'not-due' | 'busy' | 'no-main' | 'off'; sha?: string; titles?: string[] };

export class Validations {
  private readonly cooldowns = new Map<string, IntervalChecks>();
  private readonly running = new Set<string>();

  constructor(private readonly deps: ValidationsDeps) {}

  /** Called often (extension.ts: every minute); runs whichever cooldown, cron and condition validations are due. */
  async tick(): Promise<ValidationTick[]> {
    const out: ValidationTick[] = [];
    for (const v of this.deps.table()) {
      try {
        if (v.trigger === 'cooldown') {
          out.push(await this.cooldown(v));
        } else if (v.trigger === 'cron') {
          out.push(await this.scheduled(v, 'cron'));
        } else if (v.trigger === 'condition') {
          out.push(await this.scheduled(v, 'condition'));
        }
      } catch (e) {
        this.deps.report?.(`validation ${v.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return out;
  }

  /** The cockpit verb: runs the `manual` validation `name` now, on main's tip, with the same filing. */
  async runManual(name: string): Promise<ValidationTick | { name: string; kind: 'unknown' | 'not-manual' }> {
    const v = this.deps.table().find((t) => t.name === name);
    if (!v) {
      return { name, kind: 'unknown' };
    }
    if (v.trigger !== 'manual' || v.runsOn === 'githubCi') {
      return { name, kind: 'not-manual' };
    }
    return this.go(v, 'manual');
  }

  private cooldown(v: Validation): Promise<ValidationTick> {
    let checks = this.cooldowns.get(v.name);
    if (!checks) {
      checks = new IntervalChecks({
        commands: () => this.deps.table().find((t) => t.name === v.name)?.commands ?? [],
        intervalMinutes: () => intervalMinutes(this.deps.table().find((t) => t.name === v.name)?.interval) ?? 30,
        mainTip: () => this.deps.mainTip(),
        ...(this.deps.onMain ? { onMain: this.deps.onMain } : {}),
        run: (sha) => this.deps.run(sha, v, 'interval'),
        file: (titles, sha, since, run) => this.deps.file(titles, sha, since, v, run),
        settle: (run, sha) => this.deps.settle?.(run, sha, v, 'interval') ?? Promise.resolve(),
        state: this.deps.state(v.name),
        now: () => this.deps.now(),
      });
      this.cooldowns.set(v.name, checks);
    }
    return checks.tick().then((t) => ({ name: v.name, kind: t.kind, ...('sha' in t ? { sha: t.sha } : {}), ...('titles' in t ? { titles: t.titles } : {}) }));
  }

  private async scheduled(v: Validation, source: string): Promise<ValidationTick> {
    const now = this.deps.now();
    if (inQuietWindow(this.deps.quietWindows(), now)) {
      return { name: v.name, kind: 'skipped' };
    }
    const state = await this.deps.state(v.name).get();
    if (v.trigger === 'cron') {
      if (!cronDue(v.schedule ?? '', state.lastCheckAt, now)) {
        return { name: v.name, kind: 'not-due' };
      }
    } else if ((await this.deps.check(v.check ?? 'exit 1')) !== 0) {
      return { name: v.name, kind: 'not-due' };
    }
    return this.go(v, source);
  }

  /** One run of `v` on main's tip. A condition runs once per tip; cron and manual run whether or not main moved. */
  private async go(v: Validation, source: string): Promise<ValidationTick> {
    if (this.running.has(v.name)) {
      return { name: v.name, kind: 'busy' };
    }
    this.running.add(v.name);
    try {
      const store = this.deps.state(v.name);
      const state: IntervalState = await store.get();
      const sha = await this.deps.mainTip();
      if (!sha) {
        return { name: v.name, kind: 'no-main' };
      }
      if (v.trigger === 'condition' && sha === state.lastRunSha) {
        return { name: v.name, kind: 'unchanged', sha };
      }
      // Recorded before the run, so a run that throws is not retried every tick.
      await store.set({ ...state, lastRunSha: sha, lastCheckAt: this.deps.now() });
      const result = await this.deps.run(sha, v, source);
      const titles = failureTitles(result);
      await this.deps.settle?.(result, sha, v, source);
      if (titles.length === 0) {
        await store.set({ ...state, lastRunSha: sha, lastCheckAt: this.deps.now(), lastGreenSha: sha });
        return { name: v.name, kind: 'green', sha };
      }
      await this.deps.file(titles, sha, await reachableSince(state.lastGreenSha, sha, this.deps.onMain), v, filingRunOf(result));
      return { name: v.name, kind: 'red', sha, titles };
    } finally {
      this.running.delete(v.name);
    }
  }
}
