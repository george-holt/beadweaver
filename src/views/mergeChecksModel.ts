/**
 * The checks table on the Merge screen (bw-uerb, docs/design/checks.md "Merge screen"): each check of the Merge gate that
 * ran for the bead (Build and tests, Re-check) as one row with its state in words, its steps and its log, and a check that
 * did not run (a Re-check skipped for the same tree) as a row that says why. Pure, no `vscode` import.
 */

import type { CheckResult } from '../dispatch/verify';
import type { RunRecord } from '../dispatch/runRecord';
import { runSteps, RunStep, stepSummary } from '../dispatch/runSteps';
import { kindLabel } from './backgroundRunsModel';

/** The run records' `check` of the Merge gate's two checks: Build and tests, and Re-check (a batch's too). */
const BUILD_AND_TESTS = ['verify'];
const RE_CHECK = ['queue', 'batch'];

export type MergeCheckState = 'passed' | 'failed' | 'running' | 'stopped' | 'could not run' | 'skipped';

export interface MergeCheckRow {
  /** The name the user sees: Build and tests, Re-check. */
  name: string;
  state: MergeCheckState;
  /** The state in words: "passed", "failed at step 2 of 3: npm test", "skipped: same tree as Build and tests". */
  words: string;
  steps: RunStep[];
  /** The run's log, when it has one: the row's Open Log. */
  logPath?: string;
}

/** What the skipped Re-check says: the recorded reason names the tree "verify" passed, a word the user does not see. */
export function skippedWords(reason: string): string {
  return /is the tree verify already passed/.test(reason) ? 'skipped: same tree as Build and tests' : reason.replace(/\bverify\b/g, 'Build and tests');
}

function rowOf(record: RunRecord, now: number): MergeCheckRow {
  const steps = runSteps(record, now);
  const name = kindLabel(record.check);
  const state: MergeCheckState = record.couldNotRun !== undefined ? 'could not run' : record.state;
  const detail = state === 'could not run' ? `could not run: ${record.couldNotRun}` : (stepSummary(steps, record.state) ?? state);
  return { name, state, words: detail, steps, ...(record.log ? { logPath: record.log } : {}) };
}

const latest = (records: readonly RunRecord[], checks: readonly string[], bead: string): RunRecord | undefined =>
  records
    .filter((r) => checks.includes(r.check) && r.beads.includes(bead))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];

/**
 * One row per check of the Merge gate that ran for `bead`: the latest run of Build and tests, then of Re-check. A Re-check
 * that has no run but whose recorded result says it was skipped is a `skipped` row with the reason.
 */
export function mergeChecksOf(records: readonly RunRecord[], verifyChecks: readonly CheckResult[], bead: string, now = Date.now()): MergeCheckRow[] {
  const rows: MergeCheckRow[] = [];
  const build = latest(records, BUILD_AND_TESTS, bead);
  if (build) {
    rows.push(rowOf(build, now));
  }
  const recheck = latest(records, RE_CHECK, bead);
  if (recheck) {
    rows.push(rowOf(recheck, now));
  } else {
    const skipped = verifyChecks.find((c) => c.name === 'rerun' && c.skipped);
    if (skipped) {
      rows.push({ name: kindLabel('queue'), state: 'skipped', words: skippedWords(skipped.skipReason ?? skipped.detail), steps: [] });
    }
  }
  return rows;
}
