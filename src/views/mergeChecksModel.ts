/**
 * The checks on the Merge screen (bw-uerb, bw-xyyk, docs/design/checks.md "Merge screen"): every attempt of the Merge gate's
 * two checks (Build and tests, Re-check) that ran for the bead, oldest first, each as a row with its state in words, when it
 * ran, the commit it ran on, how long it took, whether the branch has moved since, its steps, its failing tests and its log.
 * The newest non-skipped attempt is the one that counts (`verdictOf`); a check that did not run (a Re-check skipped for the
 * same tree) is a row that says why. Pure, no `vscode` import.
 */

import type { CheckResult } from '../dispatch/verify';
import { STALLED_RUN_MS, type RunRecord } from '../dispatch/runRecord';
import { runSteps, RunStep, stepSummary } from '../dispatch/runSteps';
import { reusedByWords } from '../dispatch/validationReuse';
import { kindLabel } from './backgroundRunsModel';

/** The run records' `check` of the Merge gate's two checks: Build and tests, and Re-check (a batch's too). */
const BUILD_AND_TESTS = ['verify'];
const RE_CHECK = ['queue', 'batch'];

export type MergeCheckState = 'passed' | 'failed' | 'running' | 'stopped' | 'could not run' | 'skipped';

/** One failing test of a run: its name, and the first line of its assertion message when the runner wrote one. */
export interface FailingTest {
  name: string;
  line?: string;
}

export interface MergeCheckRow {
  /** The run's id (absent on a skipped row): the page anchors the row on it so evidence can link here. */
  id?: string;
  /** The name the user sees: Build and tests, Re-check. */
  name: string;
  state: MergeCheckState;
  /** The state in words: "passed", "failed at step 2 of 3: run-selected.js host (22 files)", "skipped: same tree as Build and tests". */
  words: string;
  steps: RunStep[];
  /** The run's log, when it has one: the row's Open Log. */
  logPath?: string;
  /** Epoch ms the run started (absent on a skipped row). */
  at?: number;
  /** The commit the run ran on, shortened: the branch tip it tested, else the commit of the checkout it ran in. */
  commit?: string;
  durationMs?: number;
  /** The branch has a different tip now than the one this run tested (only known when both are). */
  stale?: boolean;
  /** The tests the failed step's runner named as failing, with the first assertion line of each. */
  failing: FailingTest[];
  /** The newest attempt of its check; an earlier one was followed by another attempt of the same check. */
  latestOfCheck: boolean;
  /** The one attempt that counts now: the newest non-skipped attempt of either check. */
  counts: boolean;
}

/** What the skipped Re-check says: the recorded reason names the tree "verify" passed, a word the user does not see. */
export function skippedWords(reason: string): string {
  return /is the tree verify already passed/.test(reason) ? 'skipped: same tree as Build and tests' : reason.replace(/\bverify\b/g, 'Build and tests');
}

const SOURCE_FILE = /[\\/].*\.[cm]?[jt]sx?$/;

/**
 * A step's command as the page shows it (bw-xyyk): the script's file name and its words without the file paths, then the
 * number of files ("run-selected.js host (22 files)"); a command with fewer than two file arguments is shown as it is.
 */
export function collapseCommand(command: string): string {
  const tokens = command.trim().split(/\s+/);
  // The first path-like token after `node` is the script itself, never counted as a file under test.
  const script = tokens.findIndex((t, i) => i > 0 && tokens[0] === 'node' && SOURCE_FILE.test(t));
  const isFile = (t: string, i: number): boolean => i !== script && SOURCE_FILE.test(t);
  const files = tokens.filter(isFile).length;
  if (files < 2) {
    return command.trim();
  }
  const shown = tokens.filter((t, i) => !isFile(t, i) && !(i === 0 && t === 'node')).map((t, i) => (i === 0 && script >= 0 ? (t.split(/[\\/]/).pop() ?? t) : t));
  return `${shown.join(' ')} (${files} files)`;
}

const firstLine = (s: string | undefined): string | undefined => {
  const line = (s ?? '').split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '');
  return line === undefined ? undefined : line.length > 200 ? `${line.slice(0, 197)}...` : line;
};

function failingOf(steps: readonly RunStep[]): FailingTest[] {
  const failed = steps.find((s) => s.state === 'failed');
  return (failed?.failedTests ?? []).slice(0, 5).map((t) => {
    const line = firstLine(t.message);
    return { name: t.name, ...(line !== undefined ? { line } : {}) };
  });
}

function rowOf(record: RunRecord, now: number, tip: string | undefined): MergeCheckRow {
  const steps = runSteps(record, now);
  const name = kindLabel(record.check);
  const at = Date.parse(record.startedAt);
  const stalled = record.state === 'running' && now - at >= STALLED_RUN_MS;
  const state: MergeCheckState = record.couldNotRun !== undefined ? 'could not run' : stalled ? 'stopped' : record.state;
  const summary = stepSummary(steps, record.state);
  const shown = summary === undefined ? undefined : summary.replace(/: (.*)$/, (_m, c: string) => `: ${collapseCommand(c)}`);
  const detail =
    state === 'could not run'
      ? `could not run: ${record.couldNotRun}`
      : state === 'stopped'
        ? `stopped responding (started ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}, no end recorded)`
        : (shown ?? state);
  const end = record.endedAt ? Date.parse(record.endedAt) : undefined;
  const sha = record.head ?? record.commit;
  return {
    ...(record.id ? { id: record.id } : {}),
    name,
    state,
    words: detail,
    steps,
    ...(record.log ? { logPath: record.log } : {}),
    at,
    ...(sha ? { commit: sha.slice(0, 9) } : {}),
    ...(end !== undefined ? { durationMs: Math.max(0, end - at) } : {}),
    ...(tip !== undefined && record.head !== undefined ? { stale: record.head !== tip } : {}),
    failing: failingOf(steps),
    latestOfCheck: false,
    counts: false,
  };
}

/**
 * One row per attempt of the Merge gate's checks that ran for `bead`, oldest first: every Build and tests run, then every
 * Re-check run, interleaved by start time. The newest attempt of each check is `latestOfCheck`; the newest non-skipped one
 * overall is the one that `counts`. A Re-check that has no run but whose recorded result says it was skipped is a `skipped`
 * row with the reason. `tip` is the bead branch's tip now, for the stale mark.
 */
export function mergeChecksOf(records: readonly RunRecord[], verifyChecks: readonly CheckResult[], bead: string, now = Date.now(), tip?: string): MergeCheckRow[] {
  const mine = records.filter((r) => r.beads.includes(bead) && (BUILD_AND_TESTS.includes(r.check) || RE_CHECK.includes(r.check))).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const rows = mine.map((r) => rowOf(r, now, tip));
  for (const check of [BUILD_AND_TESTS, RE_CHECK]) {
    const last = [...mine.keys()].filter((i) => check.includes(mine[i].check)).pop();
    if (last !== undefined) {
      rows[last].latestOfCheck = true;
    }
  }
  if (rows.length > 0) {
    rows[rows.length - 1].counts = true;
  }
  if (!mine.some((r) => RE_CHECK.includes(r.check))) {
    const skipped = verifyChecks.find((c) => c.name === 'rerun' && c.skipped);
    if (skipped) {
      rows.push({ name: kindLabel('queue'), state: 'skipped', words: skippedWords(skipped.skipReason ?? skipped.detail), steps: [], failing: [], latestOfCheck: true, counts: false });
    }
  }
  // bw-tfwx.10: a validation not run again because it already passed on this code is a passed row of its own, saying who asked
  // and where it passed, with the log of the run that did it.
  for (const r of verifyChecks.find((c) => c.name === 'rerun')?.reusedResults ?? []) {
    rows.push({
      name: r.name,
      state: 'passed',
      words: `reused, passed on ${r.on}, ${reusedByWords(r.by)}`,
      steps: [],
      ...(r.logPath ? { logPath: r.logPath } : {}),
      ...(r.commit ? { commit: r.commit.slice(0, 9) } : {}),
      failing: [],
      latestOfCheck: true,
      counts: false,
    });
  }
  return rows;
}

/** The one line the Merge form opens with (bw-xyyk): the check that counts, its state, when it ran and the commit it ran on. */
export interface Verdict {
  row: MergeCheckRow;
  /** "Re-check failed at step 3 of 3: run-selected.js host (22 files), 2026-12-10 05:15, commit abc1234". */
  text: string;
  failed: boolean;
}

/** "2026-12-10 05:15": the date and the time in the user's own zone, since a check can be days old. */
export function dateTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function verdictOf(rows: readonly MergeCheckRow[]): Verdict | undefined {
  const row = rows.find((r) => r.counts);
  if (!row) {
    return undefined;
  }
  const failed = row.state === 'failed' || row.state === 'could not run' || row.state === 'stopped';
  const when = row.at !== undefined ? `, ${dateTime(row.at)}` : '';
  const commit = row.commit ? `, commit ${row.commit}` : '';
  const stale = row.stale ? ' (the branch has moved since)' : '';
  return { row, failed, text: `${row.name} ${row.words}${when}${commit}${stale}` };
}
