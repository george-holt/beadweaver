/**
 * A bead's own entries from the shared test-run log (`scripts/test-log.js`'s `runs.jsonl`,
 * bw-auda.5), as observed test-pass entries for the progress timeline (bw-ajwn.4). Read in the
 * background and incrementally (bw-szyr.4): the extension host's one thread never waits on the file.
 */

import { promises as fsp } from 'fs';
import * as path from 'path';
import type { TestProgress } from './model/dispatch';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const testLog = require('../../scripts/test-log.js') as {
  sharedLogFile(cwd?: string): string;
  isRotatedLogName(name: string): boolean;
  appendUnmeasuredRun(entry: Record<string, unknown>, opts?: { cwd?: string; logFile?: string }): Promise<unknown>;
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
export async function appendSkippedRun(entry: { bead: string; commands: readonly string[]; reason: string }, opts: { cwd?: string; logFile?: string } = {}): Promise<void> {
  await testLog.appendUnmeasuredRun(
    { tier: 'unit', command: entry.commands.join(' && '), passed: 0, failed: 0, skipped: 0, failingTests: [], durationMs: 0, rerunSkipped: entry.reason, tag: { source: 'queue', beads: [entry.bead] } },
    opts,
  );
}

/**
 * One `runs.jsonl` line for a scheduled check that was stopped because a bead landed on the target (bw-jxjg.2): zero counts and
 * `stopped: true`, so the run log shows it as stopped, never as failed. `cwd` is the repo, `logFile` a test seam.
 */
export async function appendStoppedRun(entry: { source: string; commands: readonly string[]; durationMs: number }, opts: { cwd?: string; logFile?: string } = {}): Promise<void> {
  await testLog.appendUnmeasuredRun(
    { tier: 'pass', command: entry.commands.join(' && '), passed: 0, failed: 0, skipped: 0, failingTests: [], durationMs: entry.durationMs, stopped: true, tag: { source: entry.source, beads: [] } },
    opts,
  );
}

/**
 * Every run of the log at `logFile` that had failing tests, oldest first, as the command and the failing titles
 * (bw-bvud: which validation ran a test that an unstamped red-main bead names). An unreadable file is no history.
 * The rotated logs beside it are read too (bw-ghwn): a bead can outlive the live file's span.
 */
export async function readFailingHistory(logFile: string): Promise<{ command: string; failingTests: string[] }[]> {
  const dir = path.dirname(logFile);
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  const out: { at: string; command: string; failingTests: string[] }[] = [];
  for (const file of [...names.filter((n) => testLog.isRotatedLogName(n)).map((n) => path.join(dir, n)), logFile]) {
    const text = await fsp.readFile(file, 'utf8').catch(() => '');
    for (const line of text.split('\n')) {
      try {
        const r = JSON.parse(line) as Record<string, unknown>;
        if (typeof r.command === 'string' && Array.isArray(r.failingTests) && r.failingTests.length > 0 && r.failingTests.every((t) => typeof t === 'string')) {
          out.push({ at: typeof r.at === 'string' ? r.at : '', command: r.command, failingTests: r.failingTests as string[] });
        }
      } catch {
        // a blank or torn line
      }
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at)).map(({ command, failingTests }) => ({ command, failingTests }));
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
  /** A scheduled check stopped for a landing bead (bw-jxjg.2): not a pass, not a failure. */
  stopped?: true;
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
    ...(r.stopped === true ? { stopped: true as const } : {}),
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

/** How much of a log is read, decoded and filtered per step; between steps the event loop is free (bw-szyr.4). */
const CHUNK_BYTES = 1 << 20;

/** What has been read of one log file for one bead: its runs so far, and the byte offset they are complete up to. */
interface FileScan {
  offset: number;
  ino?: number;
  runs: TestRun[];
  /** Serializes scans of the same file and bead, so two renders at once do not both append the same lines. */
  pending: Promise<unknown>;
}
const scans = new Map<string, FileScan>();

/** Reads `file` from the scan's offset to its current end, in chunks, keeping only this bead's lines. */
async function scanFile(file: string, beadId: string, scan: FileScan): Promise<void> {
  let handle: fsp.FileHandle;
  try {
    handle = await fsp.open(file, 'r');
  } catch {
    scan.offset = 0;
    scan.runs = [];
    return;
  }
  try {
    const { size, ino } = await handle.stat();
    if (size < scan.offset || (scan.ino !== undefined && scan.ino !== ino)) {
      // The file was replaced (rotated, or cleared): what was read of it no longer describes it.
      scan.offset = 0;
      scan.runs = [];
    }
    scan.ino = ino;
    // A bead's lines carry `"bead":"<id>"`; every other line is skipped on a substring test, never parsed.
    const needle = `"bead":${JSON.stringify(beadId)}`;
    let chunkBytes = CHUNK_BYTES;
    while (scan.offset < size) {
      const buf = Buffer.allocUnsafe(Math.min(chunkBytes, size - scan.offset));
      const { bytesRead } = await handle.read(buf, 0, buf.length, scan.offset);
      const cut = buf.lastIndexOf(0x0a, bytesRead - 1);
      if (cut < 0) {
        // No whole line in the window: widen it, or stop at a final line still being written.
        if (scan.offset + bytesRead >= size) {
          return;
        }
        chunkBytes *= 2;
        continue;
      }
      chunkBytes = CHUNK_BYTES;
      const text = buf.toString('utf8', 0, cut);
      scan.offset += cut + 1;
      if (!text.includes(needle)) {
        continue;
      }
      for (const line of text.split('\n')) {
        if (!line.includes(needle)) {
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
          scan.runs.push(run);
        }
      }
    }
  } finally {
    await handle.close();
  }
}

/** The shared log's dated, rotated files (`scripts/test-log.js` rotateLogIfLarge), oldest first, then the live log. */
async function logFilesOf(file: string): Promise<string[]> {
  const dir = path.dirname(file);
  let names: string[] = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    // no log directory yet: nothing has run
  }
  const rotated = names.filter((n) => testLog.isRotatedLogName(n)).sort();
  return [...rotated.map((n) => path.join(dir, n)), file];
}

/**
 * This bead's own entries from the shared log and its rotated, dated files, oldest first, read in the background
 * (bw-szyr.4): the log is read in 1 MB steps with the event loop free between them, only lines naming this bead are
 * parsed, and what was read is kept per file and bead, so the next call reads only what was appended since. A
 * malformed line (bad JSON, or missing or mistyped fields) is skipped rather than thrown on -- the log is appended to
 * by many runners across many machines, and one bad line must not blank out the whole timeline. A missing log
 * (nothing has run yet against this checkout) yields `[]`.
 */
export async function testRunsFor(beadId: string, opts: { cwd?: string; logFile?: string } = {}): Promise<TestRun[]> {
  const live = opts.logFile ?? testLog.sharedLogFile(opts.cwd);
  const runs: TestRun[] = [];
  for (const file of await logFilesOf(live)) {
    const key = `${file}\0${beadId}`;
    let scan = scans.get(key);
    if (!scan) {
      scan = { offset: 0, runs: [], pending: Promise.resolve() };
      scans.set(key, scan);
    }
    const mine = scan;
    const next = mine.pending.then(() => scanFile(file, beadId, mine));
    mine.pending = next.catch(() => undefined);
    await next.catch(() => undefined);
    runs.push(...mine.runs);
  }
  return runs;
}
