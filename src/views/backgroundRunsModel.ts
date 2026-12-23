/**
 * The Background runs pane's model (bw-caxn): every test-slot run that is not a session's own -- shadow and post-merge
 * validations, the merge queue's rerun, verify, and the interval / cron / condition / manual validations -- as rows:
 * what kind, its bead, its tier or command, how long, what it waits behind when queued, and for a finished one its
 * result. A finished red run names each failing test as `already-red` (an open red-main bead names it, or the previous
 * run of that tier failed it too) or `new` (new with this bead); only a `new` failure raises a notification.
 * Pure, no `vscode` import, so it is unit-tested without a host.
 */

import type { Issue } from '../backend/types';
import type { FinishedRun, SlotEntry } from '../dispatch/backgroundRuns';
import { META_MERGED_COMMIT } from '../dispatch/conventions';
import { LIVE_RUN_MS, type RunRecord } from '../dispatch/runRecord';
import { runSteps, stepSummary, type RunStep } from '../dispatch/runSteps';
import { capFailedTests, logFailuresForStep, noResultsWords, type FailedTest } from '../dispatch/stepTests';
import { agentRunsOf, whatSessionSaw } from '../dispatch/sessionRuns';
import { SlotGroup, SlotPriority, testSlotWaitView } from './testSlotWaitView';

/** The class group a run waits in; mirrors scripts/test-slot.js `classGroup` (an unknown class is a session's). */
function classGroup(cls: string): SlotGroup {
  if (cls === 'queue' || cls === 'baseline') return 'merging';
  if (cls === 'shadow' || cls === 'interval' || cls === 'pass') return 'background';
  return 'sessions';
}

/** How long a finished run stays listed (settled at planning time, bw-caxn): six hours, newest first. */
export const FINISHED_RETENTION_MS = 6 * 60 * 60_000;

export type { FinishedRun, SlotEntry };

export type FailureStatus = 'already-red' | 'new';
export interface ClassifiedFailure {
  test: string;
  status: FailureStatus;
  /** The runner's message for the failure, when it recorded one. */
  message?: string;
  /** The first stack frames, and the assertion's expected and actual values, when the run log recorded them (bw-hxaa). */
  stack?: string;
  expected?: string;
  actual?: string;
  /** What the bead's agent session saw of this test (bw-dnek): "passed in the session at 14:02", "failed in the session too", "never run in the session". Absent when the session's logs cannot be read. */
  saw?: string;
}

/** `no-runner`: a GitHub CI run that is red only because GitHub had no runner for some of its jobs (bw-fkms). */
export type RunRowState = 'running' | 'waiting' | 'passed' | 'failed' | 'stopped' | 'no-runner';

export interface RunRow {
  id: string;
  state: RunRowState;
  /** The run's full log (bw-tbws), when it keeps one: what Open Log opens. */
  logPath?: string;
  kind: string;
  bead?: string;
  /** The tiers it ran, else the command. */
  what: string;
  /** Finished, with test results: the tiers in `what`, one each. */
  tiers?: string[];
  /** Epoch ms the run started or began waiting (finished: when it ended). */
  at: number;
  /** Running or waiting: how long so far. */
  elapsedMs?: number;
  /** Finished: how long it ran. */
  durationMs?: number;
  /** The date of a GitHub CI run from before today, "Dec 17" (bw-drtw): those rows stay for days. */
  ranOn?: string;
  /** Waiting: what it waits behind, and the rule that orders the queue. */
  waitingOn?: string;
  /** Finished red: each failing test and whether it was already red. */
  failures?: ClassifiedFailure[];
  /** The run's steps in order (bw-gtzc), from its record. */
  steps?: RunStep[];
  /** The failed tests under each failed step, by step number (bw-nabw). */
  stepTests?: Record<number, StepTests>;
  /** "step 3 of 5: npm test" while running; "failed at step 3 of 5: npm test" once failed. */
  stepWords?: string;
  /** Why the run's commands could not start: the row reads "could not run" with this, not "failed". */
  couldNotRun?: string;
  /** A GitHub CI run (bw-uwjy): its id and page on GitHub; the steps are its jobs. Open on GitHub and a job's Open Log read this. */
  ci?: { runId: number; url: string; branch: string; sha: string };
}

/** The failed tests under one step (bw-nabw): at most 20 shown, how many more, or why there is nothing to show. */
export interface StepTests {
  failures: ClassifiedFailure[];
  more: number;
  /** A failed step whose runner left no test-level results: says so. */
  noResults?: string;
}

/** What a step's failed-test rows and "N more" row read. */
export const moreFailedWords = (more: number): string => `and ${more} more failed ${more === 1 ? 'test' : 'tests'}`;

/**
 * The failed tests under each failed step: the JUnit results its runner wrote (kept on the record), else this repo's run log
 * lines for the step; each marked new with this bead or already red on main (named by an open red-main bead).
 */
export function stepTestsFor(rec: RunRecord, steps: readonly RunStep[], finished: readonly FinishedRun[], redMainTests: ReadonlySet<string>): Record<number, StepTests> {
  const out: Record<number, StepTests> = {};
  for (const step of steps) {
    if (step.state !== 'failed') {
      continue;
    }
    const tests: FailedTest[] = step.failedTests && step.failedTests.length > 0 ? step.failedTests : logFailuresForStep(step, rec.source, finished);
    if (tests.length === 0) {
      out[step.n] = { failures: [], more: 0, noResults: noResultsWords(step.command) };
      continue;
    }
    const { shown, more } = capFailedTests(tests);
    out[step.n] = { failures: shown.map((t) => ({ test: t.name, status: redMainTests.has(t.name) ? 'already-red' : 'new', ...(t.message ? { message: t.message } : {}), ...(t.stack ? { stack: t.stack } : {}), ...(t.expected !== undefined && t.actual !== undefined ? { expected: t.expected, actual: t.actual } : {}) })), more };
  }
  return out;
}

/** What a run's record adds to its row: log, steps, step words and a could-not-run reason. */
function fromRecord(rec: RunRecord | undefined, now: number, ctx?: { finished: readonly FinishedRun[]; redMainTests: ReadonlySet<string> }): Partial<RunRow> {
  if (!rec) {
    return {};
  }
  const steps = runSteps(rec, now);
  const words = stepSummary(steps, rec.state);
  const tests = ctx ? stepTestsFor(rec, steps, ctx.finished, ctx.redMainTests) : {};
  return {
    logPath: rec.log,
    ...(steps.length > 0 ? { steps } : {}),
    ...(Object.keys(tests).length > 0 ? { stepTests: tests } : {}),
    ...(words ? { stepWords: words } : {}),
    ...(rec.couldNotRun ? { couldNotRun: rec.couldNotRun } : {}),
  };
}

export interface BackgroundRunsInput {
  now: number;
  slots: readonly SlotEntry[];
  finished: readonly FinishedRun[];
  /** Test titles named by an open red-main bead's `red_main_test`. */
  redMainTests: ReadonlySet<string>;
  priority: SlotPriority;
  /** The run records (bw-tbws): they give a row its log, and a run that failed before any test ran its only row. */
  records?: readonly RunRecord[];
  /** GitHub CI runs as rows (bw-uwjy, `githubCiRows`): listed beside Beadweaver's own. */
  ciRows?: readonly RunRow[];
  /** The text of an agent run's log (bw-dnek), by path: what lets a failed test say what the session saw. Absent: nothing is said. */
  readSessionLog?: (logPath: string) => string | undefined;
}

/**
 * The names the user sees (docs/design/checks.md "Words", bw-ubrt): Build and tests, Re-check, Scheduled check,
 * Post-merge check, Main baseline. The keys are the run tag's source, which is also the run record's `check`.
 */
const KINDS: Record<string, string> = {
  shadow: 'Post-merge check',
  'post-merge': 'Post-merge check',
  queue: 'Re-check',
  batch: 'Re-check',
  baseline: 'Main baseline',
  culprit: 'Culprit search',
  verify: 'Build and tests',
  interval: 'Scheduled check',
  cooldown: 'Scheduled check',
  cron: 'Scheduled check',
  condition: 'Scheduled check',
  manual: 'Scheduled check',
  pass: 'Scheduled check', // bw-hmmn: listed, and waits as a background run
  session: 'Session run',
};

export const kindLabel = (cls: string): string => KINDS[cls] ?? cls;

/**
 * bw-qhkb.1: the name a run shows: one of three categories, with a subdivision for integration.
 * The run log's tier ids are historical (`script` is the tooling tests that start processes, `integration` the
 * git/bd tests, `unit` also the extension-host half until bw-qhkb.2, told apart by its command), so old lines
 * read under the new names without being rewritten. An unknown tier or a bare command is shown as it is.
 */
export function tierLabel(tier: string | undefined, command?: string): string {
  switch (tier) {
    case 'unit': return /test:integration-host|--tier=unit/.test(command ?? '') ? 'integration (host)' : 'unit';
    case 'integration-host': case 'host': return 'integration (host)';
    case 'integration': case 'integration-git-bd': return 'integration (git-bd)';
    case 'script': case 'integration-tooling': return 'integration (tooling)';
    case 'kit': case 'integration-kit': return 'integration (kit)';
    case 'e2e': case 'clean-install': return 'e2e';
    default: return tier || command || '';
  }
}

/** A session's own run belongs to the session, not the background pane. */
const isBackground = (cls: string): boolean => cls !== 'session' && KINDS[cls] !== undefined;

const describe = (cls: string, beads: readonly string[]): string => `${kindLabel(cls)}${beads.length > 0 ? ` for ${beads.join(', ')}` : ''}`;

/** The failing tests of `run`, each marked already red (named by an open red-main bead, or failing in `previous`) or new. */
export function classifyFailures(run: FinishedRun, previous: FinishedRun | undefined, redMainTests: ReadonlySet<string>): ClassifiedFailure[] {
  const before = new Set(previous?.failingTests ?? []);
  return run.failingTests.map((test) => ({ test, status: redMainTests.has(test) || before.has(test) ? 'already-red' : 'new' }));
}

/** Each failure of one of Beadweaver's runs, with what the bead's agent session saw of that test (bw-dnek). A reading only: it changes no verdict. */
function withSessionSaw(failures: ClassifiedFailure[], bead: string | undefined, input: BackgroundRunsInput): ClassifiedFailure[] {
  if (!input.readSessionLog || bead === undefined) {
    return failures;
  }
  const runs = agentRunsOf(input.records ?? [], bead, input.now);
  return failures.map((f) => ({ ...f, saw: whatSessionSaw(f.test, runs, input.readSessionLog!).words }));
}

/** How long after a record ends its test results may still be written to the run log and be read as the same run. */
const RESULT_SLACK_MS = 15_000;

export function backgroundRunRows(input: BackgroundRunsInput): RunRow[] {
  const ctx = { finished: input.finished, redMainTests: input.redMainTests };
  const holders = input.slots.filter((s) => s.state === 'running');
  const records = (input.records ?? []).filter((r) => isBackground(r.source) || isBackground(r.check));
  const usedRecords = new Set<string>();
  const startOf = (r: RunRecord): number => Date.parse(r.startedAt);
  const endOf = (r: RunRecord): number => (r.endedAt ? Date.parse(r.endedAt) : input.now);
  const live: RunRow[] = input.slots
    .filter((s) => isBackground(s.class))
    .map((s): RunRow => {
      // A running slot is the same run as the live record its command started: same source and bead, started after the slot was taken.
      const rec =
        s.state === 'running'
          ? records
              .filter((r) => r.state === 'running' && r.source === s.class && r.beads[0] === s.beads[0] && startOf(r) >= s.at - 2000 && !usedRecords.has(r.id))
              .sort((a, b) => startOf(b) - startOf(a))[0]
          : undefined;
      if (rec) {
        usedRecords.add(rec.id);
      }
      const row: RunRow = {
        id: `slot:${s.token}`,
        state: s.state,
        kind: kindLabel(s.class),
        ...fromRecord(rec, input.now, ctx),
        ...(s.beads[0] !== undefined ? { bead: s.beads[0] } : {}),
        what: tierLabel(s.tier, s.command),
        at: s.at,
        elapsedMs: Math.max(0, input.now - s.at),
      };
      if (s.state === 'waiting') {
        const behind = holders.map((h) => describe(h.class, h.beads));
        row.waitingOn = `${behind.length > 0 ? `behind ${behind.join(', ')}; ` : ''}${testSlotWaitView({ group: classGroup(s.class), priority: input.priority, since: s.at })}`;
      }
      return row;
    })
    .sort((a, b) => (a.state === b.state ? a.at - b.at : a.state === 'running' ? -1 : 1));

  const tierHistory = [...input.finished].sort((a, b) => a.endedAt - b.endedAt);
  const searches = records.filter((c) => c.source === 'culprit');
  // One run writes a result line per test command, so the lines are grouped by the record of the run that wrote them
  // (bw-vdam): the same source and bead, the line written while it ran. A line no record covers is a group of its own.
  const recordOf = (r: FinishedRun): RunRecord | undefined =>
    records
      .filter(
        (c) =>
          (c.state !== 'running' || input.now - startOf(c) < LIVE_RUN_MS) &&
          c.source === r.source &&
          (c.beads.length === 0 || r.beads.length === 0 || r.beads.some((b) => c.beads.includes(b))) &&
          r.endedAt >= startOf(c) &&
          r.endedAt <= endOf(c) + RESULT_SLACK_MS,
      )
      .sort((a, b) => Math.abs(endOf(a) - r.endedAt) - Math.abs(endOf(b) - r.endedAt))[0];
  const groups = new Map<string, { rec?: RunRecord; lines: FinishedRun[] }>();
  for (const r of tierHistory) {
    if (!isBackground(r.source) || input.now - r.endedAt > FINISHED_RETENTION_MS) {
      continue;
    }
    const rec = recordOf(r);
    // A commit the culprit search tested (bw-dtux): the search is one run with one step per commit, so its result lines are not rows.
    if (!rec && searches.some((s) => r.endedAt >= startOf(s) && r.endedAt <= endOf(s) + RESULT_SLACK_MS)) {
      continue;
    }
    // A run still going has its own running row, so a test command it has finished is not a row yet.
    if (rec?.state === 'running') {
      continue;
    }
    const key = rec ? `record:${rec.id}` : `run:${r.id}`;
    const group = groups.get(key) ?? { ...(rec ? { rec } : {}), lines: [] };
    group.lines.push(r);
    groups.set(key, group);
  }
  const done: RunRow[] = [...groups].map(([id, { rec, lines }]): RunRow => {
    const first = lines[0];
    if (rec) {
      usedRecords.add(rec.id);
    }
    // With a record, the run's verdict and times are the record's, so they agree with its steps.
    const state: RunRowState = rec && rec.state !== 'running' ? rec.state : first.failed > 0 ? 'failed' : 'passed';
    const bead = first.beads[0] ?? rec?.beads[0];
    const tiers = [...new Set(lines.map((l) => tierLabel(l.tier, l.command)))];
    const failures = new Map<string, ClassifiedFailure>();
    for (const l of lines.filter((l) => l.failed > 0)) {
      const tier = tierLabel(l.tier, l.command);
      const previous = [...tierHistory].reverse().find((p) => !lines.includes(p) && p.endedAt < l.endedAt && tierLabel(p.tier, p.command) === tier);
      for (const f of classifyFailures(l, previous, input.redMainTests)) {
        failures.set(f.test, f);
      }
    }
    return {
      id,
      state,
      ...fromRecord(rec, input.now, ctx),
      kind: kindLabel(first.source),
      ...(bead !== undefined ? { bead } : {}),
      what: tiers.join(', '),
      tiers,
      at: rec ? endOf(rec) : first.endedAt,
      durationMs: rec ? Math.max(0, endOf(rec) - startOf(rec)) : first.durationMs,
      ...(state === 'failed' && failures.size > 0 ? { failures: withSessionSaw([...failures.values()], bead, input) } : {}),
    };
  });

  // A record no test result line matched: a run that failed before any test ran (a compile error), or one still going
  // that holds no slot. It is a row of its own, so such a run is never missing from the view.
  const fromRecords: RunRow[] = records
    .filter((r) => !usedRecords.has(r.id) && (r.state === 'running' ? input.now - startOf(r) < LIVE_RUN_MS : input.now - endOf(r) <= FINISHED_RETENTION_MS))
    .map((r): RunRow => {
      const command = r.commands[0]?.command;
      const what = tierLabel(undefined, command);
      return {
        id: `record:${r.id}`,
        state: r.state,
        kind: kindLabel(isBackground(r.source) ? r.source : r.check),
        ...fromRecord(r, input.now, ctx),
        ...(r.beads[0] !== undefined ? { bead: r.beads[0] } : {}),
        what,
        at: r.state === 'running' ? startOf(r) : endOf(r),
        ...(r.state === 'running' ? { elapsedMs: Math.max(0, input.now - startOf(r)) } : { durationMs: Math.max(0, endOf(r) - startOf(r)) }),
      };
    });
  const ci = input.ciRows ?? [];
  const finishedRows = [...done, ...fromRecords.filter((r) => r.state !== 'running'), ...ci.filter((r) => r.state !== 'running' && r.state !== 'waiting')].sort((a, b) => b.at - a.at);
  return [...live, ...fromRecords.filter((r) => r.state === 'running'), ...ci.filter((r) => r.state === 'running' || r.state === 'waiting'), ...finishedRows];
}

/**
 * The beads that are merged or closed, for `splitFailed`. It takes `getAll` alone: `get()` leaves the closed beads out
 * on the snapshot-file path, and the merge queue closes a bead as it merges it (bw-ycwh).
 */
export async function settledBeadsOf(source: { getAll(): Promise<Issue[]> }): Promise<Set<string>> {
  return new Set((await source.getAll()).filter((i) => i.status === 'closed' || typeof i.metadata?.[META_MERGED_COMMIT] === 'string').map((i) => i.id));
}

/**
 * The Failed group (bw-dtux): a failed run stays in it while it is still wrong, and leaves when a later run of the same
 * check on the same target passes, or when its bead is merged or closed. The same check is the same kind and the same
 * tiers or command (a pass that ran more tiers counts); the target is the bead, or main for a run with none. Rows that
 * leave stay in `rest` (Recent).
 */
export function splitFailed(rows: readonly RunRow[], settledBeads: ReadonlySet<string> = new Set()): { failed: RunRow[]; rest: RunRow[] } {
  const failed: RunRow[] = [];
  const rest: RunRow[] = [];
  const ranAgain = (later: RunRow, r: RunRow): boolean => later.what === r.what || (r.tiers?.every((t) => later.tiers?.includes(t)) ?? false);
  for (const r of rows) {
    const stillWrong =
      r.state === 'failed' &&
      !(r.bead !== undefined && settledBeads.has(r.bead)) &&
      !rows.some((later) => later.state === 'passed' && later.at > r.at && later.kind === r.kind && ranAgain(later, r) && later.bead === r.bead);
    (stillWrong ? failed : rest).push(r);
  }
  return { failed, rest };
}

/** The one notification a finished run raises: its bead and first new failing test; none when every failure was already red. */
export function notificationFor(row: RunRow): string | undefined {
  const fresh = (row.failures ?? []).filter((f) => f.status === 'new');
  if (row.state !== 'failed' || row.bead === undefined || fresh.length === 0) {
    return undefined;
  }
  const more = fresh.length > 1 ? ` (and ${fresh.length - 1} more)` : '';
  return `${row.kind} for ${row.bead} found a new failure: ${fresh[0].test}${more}`;
}

/** `45s`, `3m`, `1h 05m`: coarse on purpose, the pane is read at a glance. */
export function formatDuration(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** The right-hand text of a row: what it runs and where it stands, e.g. `integration · running 3m`. */
export function rowDescription(row: RunRow): string {
  const state =
    row.state === 'running' ? `running ${formatDuration(row.elapsedMs ?? 0)}`
    : row.state === 'waiting' ? `waiting ${formatDuration(row.elapsedMs ?? 0)}`
    : row.state === 'no-runner' ? 'no runner'
    : row.couldNotRun !== undefined && row.state === 'failed' ? `could not run: ${row.couldNotRun}`
    : `${row.state} in ${formatDuration(row.durationMs ?? 0)}`;
  return [row.what, state, row.ranOn ?? '', row.couldNotRun !== undefined ? '' : (row.stepWords ?? '')].filter((p) => p !== '').join(' · ');
}

/** What a step row says after its command: its state in words, then how long it took. */
export function stepDescription(step: RunStep): string {
  const state = step.state === 'not-run' ? 'not run' : step.state;
  return step.durationMs !== undefined ? `${state} · ${formatDuration(step.durationMs)}` : state;
}

/** One run Open Log can offer when it is run without a Checks row (the overflow menus, the Dispatch view's icon row, the palette). */
export interface RunLogPick {
  label: string;
  description: string;
  logPath: string;
}

/** The runs that keep a log, newest first, labelled as the Checks view labels its rows (bw-tcqa). */
export function runLogPicks(rows: readonly RunRow[]): RunLogPick[] {
  return rows
    .filter((r): r is RunRow & { logPath: string } => typeof r.logPath === 'string' && r.logPath !== '')
    .sort((a, b) => b.at - a.at)
    .map((r) => ({ label: r.bead ? `${r.kind} · ${r.bead}` : r.kind, description: rowDescription(r), logPath: r.logPath }));
}

/** The text of a failing test's child row. */
export function failureLabel(f: ClassifiedFailure): string {
  return `${f.test} — ${f.status === 'already-red' ? 'already red on main' : 'new with this bead'}${f.saw ? ` · ${f.saw}` : ''}`;
}

/** Raises each finished run's notification once. The first look only records what had already finished, so opening the window is silent. */
export class RunFailureNotifier {
  private seen: Set<string> | undefined;

  next(rows: readonly RunRow[]): string[] {
    const finished = rows.filter((r) => r.state === 'passed' || r.state === 'failed');
    if (!this.seen) {
      this.seen = new Set(finished.map((r) => r.id));
      return [];
    }
    const out: string[] = [];
    for (const r of finished) {
      if (this.seen.has(r.id)) {
        continue;
      }
      this.seen.add(r.id);
      const msg = notificationFor(r);
      if (msg) {
        out.push(msg);
      }
    }
    return out;
  }
}
