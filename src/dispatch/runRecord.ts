/**
 * Run records (bw-tbws, docs/design/checks.md): every run Beadweaver starts -- Build and tests, Re-check, a Scheduled
 * check, a Post-merge check, the main baseline, a culprit search step -- gets an id, a record (`<id>.json`) and a log
 * (`<id>.log`) under `<git-common-dir>/beadweaver/runs/`. The log is appended as output arrives, so it can be read while
 * the run is still going; the record is rewritten at the start, after each command and at the end, so a run that fails
 * before any test starts (a compile error) still leaves both. Pruning (`pruneRuns`) removes old runs by a stated rule.
 * No `vscode` import and no dependency on `verifyWorkspace` (which calls this): the caller passes the command runner in.
 */

import * as fsSync from 'fs';
import * as fs from 'fs/promises';
import * as path from 'path';

export type RunState = 'running' | 'passed' | 'failed' | 'stopped';

/** One command of a run, with the exit code and times the record keeps. */
export interface RunCommandRecord {
  command: string;
  startedAt: string;
  endedAt?: string;
  exitCode?: number;
  /** 1-based line of the log where this command's `$ <command>` line is: what clicking the step opens (bw-gtzc). */
  logLine?: number;
  /** The failed tests the command's runner wrote to a JUnit file (bw-nabw); absent when it wrote none. */
  failedTests?: Array<{ name: string; message?: string }>;
  /** Every test the runner's JUnit file reported, passing and failing (bw-nstj); absent when it wrote none. */
  testResults?: Array<{ id: string; outcome: 'passed' | 'failed' | 'skipped'; file?: string; message?: string }>;
}

/** What `<id>.json` holds. */
export interface RunRecord {
  id: string;
  /** The check this run belongs to (`verify`, `queue`, `baseline`, `interval`, `pass`, `shadow`, `culprit`, ...): pruning keeps the latest runs of each. */
  check: string;
  /** What started the run: the run tag's source (`queue`, `verify`, `interval`, ...). */
  source: string;
  beads: string[];
  commit?: string;
  /**
   * The bead branch's tip the run tested (bw-xyyk): `commit` is the temporary merged checkout's HEAD, a commit that is on no
   * branch, so only this one says whether the branch has moved since. Absent on a run recorded before it, and on a run that is not a bead's.
   */
  head?: string;
  state: RunState;
  startedAt: string;
  endedAt?: string;
  commands: RunCommandRecord[];
  /**
   * The commands the run means to run, in order, written before the first starts (bw-gtzc): the steps still to come are the
   * ones with no entry in `commands` yet. Absent when the caller does not know them up front.
   */
  planned?: string[];
  /** Why the run's commands could not start (a checkout that failed, a command that could not spawn): the run reads "could not run", not "failed". */
  couldNotRun?: string;
  /** Absolute, forward-slashed path of the full output. */
  log: string;
  /** Set by the kit's wrapper (bw-mzwa) on a run the agent started in its own session: shown to the user, never evidence (`sessionRuns.ts`). */
  agent?: boolean;
  /** Why the wrapper recognised the command: `configured`, `runner` or `declared`. */
  recognisedAs?: string;
  /** The Claude session that ran it. */
  session?: string;
  /** The validation this run ran, by the name the validations table gives it (bw-tfwx.2). */
  validation?: string;
  /** Who asked for it: `agent`, `user`, `queue`, `verify`... */
  requestedBy?: string;
  /** Why it was cancelled, on a run that ended `stopped` because someone or something cancelled it. */
  cancelReason?: string;
  /** How long it waited for a runner before its first command started, in milliseconds. */
  runnerWaitMs?: number;
}

export interface RunStart {
  check: string;
  source: string;
  beads?: readonly string[];
  commit?: string;
  /** The bead branch's tip under test (`RunRecord.head`). */
  head?: string;
  /** The validation the run runs (`RunRecord.validation`). */
  validation?: string;
  /** Who asked for it (`RunRecord.requestedBy`). */
  requestedBy?: string;
  /** How long it waited for a runner (`RunRecord.runnerWaitMs`). */
  runnerWaitMs?: number;
}

/** The pruning rule (docs/design/checks.md "Keeping and pruning"). */
export const KEEP_LATEST_PER_CHECK = 20;
export const KEEP_FAILED_DAYS = 14;
export const MAX_RUNS_BYTES = 1024 * 1024 * 1024;
/** A run still marked running after this long is read as abandoned (a host that died), not live. */
export const LIVE_RUN_MS = 24 * 60 * 60 * 1000;
/**
 * A run still marked running after this long has stopped responding (bw-xyyk): a command is killed after 10 minutes
 * (`DEFAULT_TIMEOUT_MS`, verifyWorkspace.ts), so an hour with no end is a host or wrapper that died, not a slow run. The screens
 * say "stopped responding" past it, well before `LIVE_RUN_MS` removes the record from every count.
 */
export const STALLED_RUN_MS = 60 * 60 * 1000;

const fwd = (p: string): string => p.split(path.sep).join('/');

export const runLogPath = (dir: string, id: string): string => fwd(path.join(dir, `${id}.log`));
export const runRecordPath = (dir: string, id: string): string => fwd(path.join(dir, `${id}.json`));

function newRunId(check: string, now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const safe = check.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'run';
  return `${stamp}-${safe}-${Math.random().toString(36).slice(2, 6)}`;
}

/** The result of one command, as `RunHandle.command` hands it back. */
export interface CommandResult {
  exitCode: number;
  output: string;
}

/** A started run. Every write is best-effort: keeping a record is a convenience, never a reason to fail a check. */
export class RunHandle {
  readonly record: RunRecord;

  constructor(readonly dir: string, start: RunStart, now: Date = new Date()) {
    const id = newRunId(start.check, now);
    this.record = {
      id,
      check: start.check,
      source: start.source,
      beads: [...(start.beads ?? [])],
      ...(start.commit ? { commit: start.commit } : {}),
      ...(start.head ? { head: start.head } : {}),
      ...(start.validation ? { validation: start.validation } : {}),
      ...(start.requestedBy ? { requestedBy: start.requestedBy } : {}),
      ...(start.runnerWaitMs !== undefined ? { runnerWaitMs: start.runnerWaitMs } : {}),
      state: 'running',
      startedAt: now.toISOString(),
      commands: [],
      log: runLogPath(dir, id),
    };
    try {
      fsSync.mkdirSync(dir, { recursive: true });
      fsSync.writeFileSync(this.record.log, '');
    } catch {
      // see class comment
    }
    this.save();
  }

  get id(): string {
    return this.record.id;
  }

  get logPath(): string {
    return this.record.log;
  }

  private save(): void {
    try {
      fsSync.writeFileSync(runRecordPath(this.dir, this.record.id), JSON.stringify(this.record, null, 2));
    } catch {
      // see class comment
    }
  }

  /** Lines written to the log so far: the next command's `$` line is the one after. */
  private lines = 0;

  private append(text: string): void {
    this.lines += text.split('\n').length - 1;
    try {
      fsSync.appendFileSync(this.record.log, text);
    } catch {
      // see class comment
    }
  }

  /** Keeps the failed tests a command's runner wrote on that command's record (bw-nabw). */
  setFailedTests(command: string, tests: ReadonlyArray<{ name: string; message?: string }>): void {
    const entry = [...this.record.commands].reverse().find((c) => c.command === command);
    if (entry && tests.length > 0) {
      entry.failedTests = tests.map((t) => ({ ...t }));
      this.save();
    }
  }

  /** Keeps every test result (passing and failing) a command's runner wrote on that command's record (bw-nstj). */
  setTestResults(command: string, results: NonNullable<RunCommandRecord['testResults']>): void {
    const entry = [...this.record.commands].reverse().find((c) => c.command === command);
    if (entry && results.length > 0) {
      entry.testResults = results.map((r) => ({ ...r }));
      this.save();
    }
  }

  /** Declares the commands the run will run, in order, so the steps still to come can be listed. */
  plan(commands: readonly string[]): void {
    this.record.planned = [...commands];
    this.save();
  }

  /** Ends the run as failed because its commands could not start, with the reason. */
  couldNotRun(reason: string): void {
    if (this.record.state !== 'running') {
      return;
    }
    this.record.couldNotRun ??= reason;
    this.finish('failed');
  }

  /**
   * Runs one command through `exec`, which is handed an `onOutput` callback to stream the command's output to: the log
   * gets `$ <command>`, then the output as it arrives, then `[exit N, T ms]`; the record gets the command, its exit
   * code and its times. A throw (the command could not start) is logged and recorded as exit -1, then rethrown.
   */
  async command(command: string, exec: (onOutput: (chunk: string) => void) => Promise<CommandResult>): Promise<CommandResult> {
    const entry: RunCommandRecord = { command, startedAt: new Date().toISOString(), logLine: this.lines + 1 };
    this.record.commands.push(entry);
    this.save();
    this.append(`$ ${command}\n`);
    const t0 = Date.now();
    let streamed = 0;
    const finish = (exitCode: number): void => {
      entry.endedAt = new Date().toISOString();
      entry.exitCode = exitCode;
      this.append(`${streamed > 0 ? '\n' : ''}[exit ${exitCode}, ${Date.now() - t0} ms]\n\n`);
      this.save();
    };
    try {
      const result = await exec((chunk) => {
        streamed += chunk.length;
        this.append(chunk);
      });
      // Output the runner kept but did not stream (a timeout's trailing line) is added, so the log is complete.
      if (result.output.length > streamed) {
        this.append(result.output.slice(streamed));
        streamed = result.output.length;
      }
      finish(result.exitCode);
      return result;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.append(`${message}\n`);
      streamed += 1;
      this.record.couldNotRun ??= `${command}: ${message}`;
      finish(-1);
      throw e;
    }
  }

  /** Records how long the run waited for a runner before it started. */
  setRunnerWait(ms: number): void {
    this.record.runnerWaitMs = ms;
    this.save();
  }

  /** Ends a running run as `stopped` because it was cancelled, with the reason; never a pass. */
  cancel(reason: string): void {
    if (this.record.state !== 'running') {
      return;
    }
    this.record.cancelReason = reason;
    this.finish('stopped');
  }

  /** Ends the run: `state` and the end time are written. Calling it twice keeps the first. */
  finish(state: Exclude<RunState, 'running'>): void {
    if (this.record.state !== 'running') {
      return;
    }
    this.record.state = state;
    this.record.endedAt = new Date().toISOString();
    this.save();
  }

  /** The state the commands so far imply: failed when any exited non-zero, else passed. */
  finishFromCommands(): void {
    this.finish(this.record.commands.some((c) => c.exitCode !== 0) ? 'failed' : 'passed');
  }
}

export async function readRun(dir: string, id: string): Promise<RunRecord | undefined> {
  try {
    return JSON.parse(await fs.readFile(runRecordPath(dir, id), 'utf8')) as RunRecord;
  } catch {
    return undefined;
  }
}

export async function listRuns(dir: string): Promise<RunRecord[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const runs: RunRecord[] = [];
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    const run = await readRun(dir, name.slice(0, -'.json'.length));
    if (run) {
      runs.push(run);
    }
  }
  return runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

export interface PruneOptions {
  /** Run ids an open Red main bead points at: never removed. */
  protectedIds?: ReadonlySet<string>;
  now?: number;
  keepLatest?: number;
  keepFailedDays?: number;
  maxBytes?: number;
}

/**
 * Removes old runs by the stated rule. Kept: the latest 20 runs of each check, every failed run of the last 14 days, any
 * run still running and any run in `protectedIds`; then, if what is kept is over 1 GB, the oldest runs go first, still
 * never a running or protected one. Returns the ids removed.
 */
export async function pruneRuns(dir: string, options: PruneOptions = {}): Promise<string[]> {
  const now = options.now ?? Date.now();
  const keepLatest = options.keepLatest ?? KEEP_LATEST_PER_CHECK;
  const failedMs = (options.keepFailedDays ?? KEEP_FAILED_DAYS) * 24 * 60 * 60 * 1000;
  const maxBytes = options.maxBytes ?? MAX_RUNS_BYTES;
  const protectedIds = options.protectedIds ?? new Set<string>();
  const runs = await listRuns(dir);

  const untouchable = (r: RunRecord): boolean =>
    protectedIds.has(r.id) || (r.state === 'running' && now - Date.parse(r.startedAt) < LIVE_RUN_MS);
  const keep = new Set<string>(runs.filter(untouchable).map((r) => r.id));
  const byCheck = new Map<string, RunRecord[]>();
  for (const r of runs) {
    byCheck.set(r.check, [...(byCheck.get(r.check) ?? []), r]);
    if (r.state === 'failed' && now - Date.parse(r.startedAt) <= failedMs) {
      keep.add(r.id);
    }
  }
  for (const list of byCheck.values()) {
    for (const r of list.slice(Math.max(0, list.length - keepLatest))) {
      keep.add(r.id);
    }
  }

  const sizeOf = async (r: RunRecord): Promise<number> => {
    let n = 0;
    for (const file of [runLogPath(dir, r.id), runRecordPath(dir, r.id)]) {
      n += await fs.stat(file).then((s) => s.size, () => 0);
    }
    return n;
  };
  const sizes = new Map<string, number>();
  for (const r of runs) {
    sizes.set(r.id, await sizeOf(r));
  }

  const remove = new Set<string>(runs.filter((r) => !keep.has(r.id)).map((r) => r.id));
  let kept = runs.filter((r) => keep.has(r.id)).reduce((n, r) => n + (sizes.get(r.id) ?? 0), 0);
  for (const r of runs) {
    if (kept <= maxBytes) {
      break;
    }
    if (keep.has(r.id) && !untouchable(r)) {
      remove.add(r.id);
      kept -= sizes.get(r.id) ?? 0;
    }
  }

  const removed: string[] = [];
  for (const id of remove) {
    await fs.rm(runLogPath(dir, id), { force: true });
    await fs.rm(runRecordPath(dir, id), { force: true });
    removed.push(id);
  }
  return removed;
}

/**
 * The run directory's pruning protection: set once by the extension host to read the open Red main beads' run ids
 * (`redMainRunIds`), so every prune a run triggers keeps the runs those beads point at.
 */
let protection: () => Promise<ReadonlySet<string>> = async () => new Set();
export function setRunProtection(read: () => Promise<ReadonlySet<string>>): void {
  protection = read;
}

/** Prunes `dir` with the registered protection; never throws. */
export async function pruneRunsQuietly(dir: string): Promise<void> {
  try {
    await pruneRuns(dir, { protectedIds: await protection() });
  } catch {
    // pruning is housekeeping, not a check
  }
}
