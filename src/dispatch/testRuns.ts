/**
 * A bead's own entries from the shared test-run log (`scripts/test-log.js`'s `runs.jsonl`,
 * bw-auda.5), as observed test-pass entries for the progress timeline (bw-ajwn.4). Reads the file
 * fresh on every call -- no watcher, no cache -- since the timeline is assembled on demand, the
 * same way `src/dispatch/model/timeline.ts` reads the bead's events.
 */

import * as fs from 'fs';
import type { TestProgress } from './model/dispatch';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const testLog = require('../../scripts/test-log.js') as {
  sharedLogFile(cwd?: string): string;
  appendRun(entry: Record<string, unknown>, opts?: { cwd?: string; logFile?: string }): unknown;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const testProgress = require('../../scripts/test-progress.js') as {
  progressDirFor(logFile: string): string;
  readProgress(dir: string): Map<string, TestProgress>;
};

/** The shared `runs.jsonl` of the repo at `cwd` (scripts/test-log.js sharedLogFile). */
export function runLogFile(cwd?: string): string {
  return testLog.sharedLogFile(cwd);
}

/**
 * Test runs in progress right now, by bead id (bw-awcj): the progress files the runners write beside the
 * shared log (`scripts/test-progress.js`). Read fresh on every call; a dead or quiet run is dropped.
 */
export function liveTestProgress(opts: { cwd?: string; logFile?: string } = {}): Map<string, TestProgress> {
  const file = opts.logFile ?? testLog.sharedLogFile(opts.cwd);
  return testProgress.readProgress(testProgress.progressDirFor(file));
}

/**
 * One `runs.jsonl` line for a merge-queue rerun that was skipped (bw-unfy.1): nothing ran (zero counts, zero duration),
 * `rerunSkipped` is the reason, and the line is tagged as the queue's own for `bead`. `cwd` is the repo, `logFile` a test seam.
 */
export function appendSkippedRun(entry: { bead: string; commands: readonly string[]; reason: string }, opts: { cwd?: string; logFile?: string } = {}): void {
  testLog.appendRun(
    { tier: 'unit', command: entry.commands.join(' && '), passed: 0, failed: 0, skipped: 0, failingTests: [], durationMs: 0, rerunSkipped: entry.reason, tag: { source: 'queue', beads: [entry.bead] } },
    opts,
  );
}

/** The grep/filter and file list a run was narrowed to (`scripts/test-log.js`); absent when the run covered the whole suite. */
export interface TestRunScope {
  grep?: string;
  files?: string[];
}

/** One failure's error, as `scripts/test-log.js`'s `failureDetail` records it (bw-xscq). */
export interface TestFailure {
  test: string;
  message: string;
  /** The first `at ...` frames of the stack; absent when what was thrown had none. */
  stack?: string;
}

/** One line of `runs.jsonl` belonging to this bead. */
export interface TestRun {
  at: string;
  tier: string;
  command: string;
  scope?: TestRunScope;
  passed: number;
  failed: number;
  skipped: number;
  failingTests: string[];
  /** Absent on lines from before bw-xscq, which kept titles only. */
  failures?: TestFailure[];
  durationMs: number;
}

function toTestRun(raw: unknown, beadId: string): TestRun | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const r = raw as Record<string, unknown>;
  if (r.bead !== beadId) {
    return undefined;
  }
  if (typeof r.at !== 'string' || typeof r.tier !== 'string' || typeof r.command !== 'string') {
    return undefined;
  }
  if (typeof r.passed !== 'number' || typeof r.failed !== 'number' || typeof r.skipped !== 'number' || typeof r.durationMs !== 'number') {
    return undefined;
  }
  if (!Array.isArray(r.failingTests) || !r.failingTests.every((t) => typeof t === 'string')) {
    return undefined;
  }
  const scope = scopeOf(r);
  const failures = failuresOf(r);
  return {
    at: r.at,
    tier: r.tier,
    command: r.command,
    passed: r.passed,
    failed: r.failed,
    skipped: r.skipped,
    failingTests: r.failingTests as string[],
    durationMs: r.durationMs,
    ...(scope !== undefined ? { scope } : {}),
    ...(failures !== undefined ? { failures } : {}),
  };
}

/**
 * The line's failure details (bw-xscq), or undefined for a line without a `failures` list (older lines).
 * A malformed entry is dropped rather than discarding the run: the detail is diagnostic, not the result.
 */
function failuresOf(r: Record<string, unknown>): TestFailure[] | undefined {
  if (!Array.isArray(r.failures)) {
    return undefined;
  }
  return r.failures.flatMap((f: unknown): TestFailure[] => {
    const e = f as Record<string, unknown> | null;
    if (typeof e !== 'object' || e === null || typeof e.test !== 'string' || typeof e.message !== 'string' || (e.stack !== undefined && typeof e.stack !== 'string')) {
      return [];
    }
    return [{ test: e.test, message: e.message, ...(typeof e.stack === 'string' ? { stack: e.stack } : {}) }];
  });
}

/**
 * The filter a line was narrowed to, or undefined for a whole-suite run. Since bw-eawb a line says
 * `scope: "full"` or `scope: "narrowed"` with the filter in `filter`; lines before it carry the filter
 * object itself as `scope`, or nothing for a full run.
 */
function scopeOf(r: Record<string, unknown>): TestRunScope | undefined {
  if (r.scope === 'full') {
    return undefined;
  }
  if (r.scope === 'narrowed') {
    return typeof r.filter === 'object' && r.filter !== null ? (r.filter as TestRunScope) : {};
  }
  return typeof r.scope === 'object' && r.scope !== null ? (r.scope as TestRunScope) : undefined;
}

/**
 * This bead's own entries from the shared log, oldest first. A malformed line (bad JSON, or missing
 * or mistyped fields) is skipped rather than thrown on -- the log is appended to by many runners
 * across many machines, and one bad line must not blank out the whole timeline. A missing log file
 * (nothing has run yet against this checkout) yields `[]`.
 */
export function testRunsFor(beadId: string, opts: { cwd?: string; logFile?: string } = {}): TestRun[] {
  const file = opts.logFile ?? testLog.sharedLogFile(opts.cwd);
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const runs: TestRun[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const run = toTestRun(raw, beadId);
    if (run) {
      runs.push(run);
    }
  }
  return runs;
}
