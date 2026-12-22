/**
 * The steps of a run (bw-gtzc, docs/design/checks.md): each command a run runs is a step, listed in order with its state
 * and duration. Pure, no `vscode` import. A step is `done` (exit 0), `failed`, `running` (its command has started and the
 * run is live), `waiting` (planned, not yet started, run live) or `not-run` (the run ended without reaching it).
 * A GitHub CI job cancelled after it started is `cancelled` (bw-xqev).
 */

import { LIVE_RUN_MS, type RunRecord } from './runRecord';

export type StepState = 'done' | 'running' | 'waiting' | 'failed' | 'not-run' | 'cancelled';

export interface RunStep {
  /** 1-based position in the run. */
  n: number;
  command: string;
  state: StepState;
  durationMs?: number;
  /** 1-based line of the run log where the step starts, when it started. */
  logLine?: number;
  /** Epoch ms the step's command started and ended, when it did (bw-nabw: matches the step to run-log lines). */
  startedAt?: number;
  endedAt?: number;
  /** The failed tests the step's runner wrote to a JUnit file, as the record kept them (bw-nabw). */
  failedTests?: Array<{ name: string; message?: string }>;
}

export function runSteps(record: RunRecord, now: number): RunStep[] {
  const live = record.state === 'running';
  // Planned commands are matched to the commands that ran by name, in order: one the run skipped (a result reused from an
  // interrupted run) has no entry and stays unstarted, without shifting the ones after it.
  let next = 0;
  const names = record.planned ?? record.commands.map((c) => c.command);
  return names.map((command, i): RunStep => {
    const at = record.commands.findIndex((c, j) => j >= next && c.command === command);
    const entry = at >= 0 ? record.commands[at] : undefined;
    if (at >= 0) {
      next = at + 1;
    }
    const n = i + 1;
    if (!entry) {
      return { n, command, state: live ? 'waiting' : 'not-run' };
    }
    const base = {
      n,
      command: entry.command,
      startedAt: Date.parse(entry.startedAt),
      ...(entry.endedAt !== undefined ? { endedAt: Date.parse(entry.endedAt) } : {}),
      ...(entry.logLine !== undefined ? { logLine: entry.logLine } : {}),
      ...(entry.failedTests && entry.failedTests.length > 0 ? { failedTests: entry.failedTests } : {}),
    };
    if (entry.endedAt === undefined) {
      return live
        ? { ...base, state: 'running', durationMs: Math.max(0, now - Date.parse(entry.startedAt)) }
        : { ...base, state: 'failed', durationMs: Math.max(0, Date.parse(record.endedAt ?? entry.startedAt) - Date.parse(entry.startedAt)) };
    }
    return { ...base, state: entry.exitCode === 0 ? 'done' : 'failed', durationMs: Math.max(0, Date.parse(entry.endedAt) - Date.parse(entry.startedAt)) };
  });
}

/** The sources of Build and tests (`verify`) and Re-check (`queue`): the runs a bead's card says the step of (bw-wrwc). */
const CARD_RUN_SOURCES: ReadonlySet<string> = new Set(['verify', 'queue']);

/**
 * The step each bead's live Build and tests or Re-check is on, by bead id, as the card, tree row and strip say it ("step 2 of 3:
 * npm test", bw-wrwc). One place builds the words, so the three screens cannot disagree. A bead with several live runs gets the
 * newest. A run abandoned past `LIVE_RUN_MS` is not live.
 */
export function liveRunStepWords(records: readonly RunRecord[], now: number): Map<string, string> {
  const words = new Map<string, string>();
  const live = records
    .filter((r) => r.state === 'running' && CARD_RUN_SOURCES.has(r.source) && now - Date.parse(r.startedAt) < LIVE_RUN_MS)
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  for (const r of live) {
    const word = stepSummary(runSteps(r, now), r.state);
    if (word) {
      for (const bead of r.beads) {
        words.set(bead, word);
      }
    }
  }
  return words;
}

/** The words after `step` on a row: "step 3 of 5: npm test" while running, "failed at step 3 of 5: npm test" once it failed. */
export function stepSummary(steps: readonly RunStep[], state: RunRecord['state']): string | undefined {
  if (steps.length === 0) {
    return undefined;
  }
  if (state === 'running') {
    const current = steps.find((s) => s.state === 'running') ?? steps.find((s) => s.state === 'waiting');
    return current ? `step ${current.n} of ${steps.length}: ${current.command}` : undefined;
  }
  const failed = steps.find((s) => s.state === 'failed');
  return failed && state === 'failed' ? `failed at step ${failed.n} of ${steps.length}: ${failed.command}` : undefined;
}
