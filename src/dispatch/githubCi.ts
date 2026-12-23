/**
 * GitHub CI runs beside Beadweaver's own (bw-uwjy, docs/design/checks.md "GitHub CI"). `landChecks.ts` reads only the names
 * and conclusions of the checks on one commit while a land waits; this reads the *workflow runs* (their state, their jobs,
 * their page) through the `gh` CLI behind the {@link CiHost} seam, so the Checks view can list them, open one on GitHub and
 * fetch a failed job's log. Pure apart from the `gh` process: no `vscode` import, so a test needs no host and no gh.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { runCommand, type CommandRun } from './prLanding';

export type CiState = 'running' | 'waiting' | 'passed' | 'failed' | 'stopped';

export interface CiJob {
  id: number;
  name: string;
  state: CiState;
  /** The job's page on GitHub. */
  url?: string;
  startedAt?: string;
  completedAt?: string;
  /** The latest time the job did anything: its start, or a step's start or end (bw-tfwx.5: a job with none for the stall limit is stalled). */
  progressAt?: string;
  /** Cancelled with no steps: no runner ever ran it (bw-xqev). */
  unstarted?: boolean;
}

export interface CiRun {
  id: number;
  /** The workflow's name, e.g. `CI`. */
  name: string;
  state: CiState;
  /** The run's page on GitHub. */
  url: string;
  branch: string;
  sha: string;
  createdAt: string;
  updatedAt?: string;
  jobs: CiJob[];
  /** A `failed` run that is red only because GitHub had no runner for some of its jobs ({@link redForNoRunner}, bw-fkms). */
  noRunner?: boolean;
}

/** Why GitHub's runs could not be read; the row says so in words and nothing pops up. */
export type CiUnavailable = 'gh-missing' | 'signed-out' | 'unreadable';

export type CiReading = { ok: true; runs: CiRun[] } | { ok: false; why: CiUnavailable; message: string };

export type CiLog = { ok: true; text: string } | { ok: false; why: CiUnavailable; message: string };

export interface CiHost {
  /** The most recent workflow runs, newest first, each with its jobs. Never throws: an unreadable GitHub is a {@link CiReading} that is not ok. */
  runs(): Promise<CiReading>;
  /** The log of the failed steps of one job (`gh run view --job <id> --log-failed`). */
  failedLog(runId: number, jobId: number): Promise<CiLog>;
  /**
   * The workflow runs on one commit (`gh run list --commit <sha>`), each with its jobs (bw-gnmj). Unlike `runs()` it does not
   * depend on how many newer runs the repo has, so a tip whose green run is older than the newest 20 is still found.
   */
  runsOfCommit?(sha: string): Promise<CiReading>;
  /** The workflow runs on one branch (`gh run list --branch <name>`), without their jobs (bw-gevp: the runs a merged bead branch left behind). */
  runsOfBranch?(branch: string): Promise<CiReading>;
  /** The jobs of one run, for a run `runs()` listed without them (bw-tfwx.6: the target's latest finished run). */
  jobsOf?(runId: number): Promise<CiJob[]>;
  /** Reruns the failed jobs of one run (`gh run rerun <id> --failed`); false when GitHub refused (bw-tfwx.7: the one rerun of a known-flaky failure). */
  rerun?(runId: number): Promise<boolean>;
  /** Cancels one run (`gh run cancel <id>`); false when GitHub refused (bw-tfwx.5; also bw-tfwx.11: a bead left Verifying while its required run was going). */
  cancel?(runId: number): Promise<boolean>;
}

/** The state of a run or job from GitHub's `status` and `conclusion`. */
export function ciState(status: unknown, conclusion: unknown): CiState {
  if (status === 'completed') {
    switch (conclusion) {
      case 'success':
      case 'neutral':
      case 'skipped':
        return 'passed';
      case 'cancelled':
        return 'stopped';
      default:
        return 'failed'; // failure, timed_out, startup_failure, action_required, stale, or none
    }
  }
  return status === 'in_progress' ? 'running' : 'waiting'; // queued, waiting, pending, requested
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

interface RawJob {
  databaseId?: unknown;
  name?: unknown;
  status?: unknown;
  conclusion?: unknown;
  url?: unknown;
  startedAt?: unknown;
  completedAt?: unknown;
  steps?: unknown;
}
interface RawRun {
  databaseId?: unknown;
  name?: unknown;
  workflowName?: unknown;
  status?: unknown;
  conclusion?: unknown;
  url?: unknown;
  headBranch?: unknown;
  headSha?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

/** One job from `gh run view --json jobs`; a job with no id (it cannot be told apart) is dropped. */
export function parseJob(raw: RawJob): CiJob | undefined {
  if (typeof raw.databaseId !== 'number') {
    return undefined;
  }
  const real = (v: unknown): string | undefined => (str(v) && !str(v)!.startsWith('0001') ? str(v) : undefined);
  // bw-xqev: a job cancelled while still queued carries the queue time as its startedAt; having no steps, it never started.
  const queued = raw.conclusion === 'cancelled' && Array.isArray(raw.steps) && raw.steps.length === 0;
  const startedAt = queued ? undefined : real(raw.startedAt);
  const times = [startedAt,...(Array.isArray(raw.steps) ? (raw.steps as RawJob[]).flatMap((s) => [real(s?.startedAt), real(s?.completedAt)]) : [])]
    .filter((t): t is string => t !== undefined && !Number.isNaN(Date.parse(t)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  return {
    id: raw.databaseId,
    name: str(raw.name) ?? `job ${raw.databaseId}`,
    state: ciState(raw.status, raw.conclusion),
    ...(str(raw.url) ? { url: str(raw.url) } : {}),
    ...(startedAt ? { startedAt } : {}),
    ...(real(raw.completedAt) ? { completedAt: real(raw.completedAt) } : {}),
    ...(times.length > 0 ? { progressAt: times[times.length - 1] } : {}),
    ...(queued ? { unstarted: true } : {}),
  };
}

/**
 * bw-fkms: GitHub concludes `failure` when it had no runner for a job, with nothing having failed: every job passed or never
 * ran. The run's conclusion tells this apart from a run a person or a newer push stopped, which concludes `cancelled`.
 */
export function redForNoRunner(state: CiState, jobs: readonly CiJob[]): boolean {
  return state === 'failed' && jobs.some((j) => j.unstarted) && jobs.every((j) => j.unstarted || j.state === 'passed');
}

/** `gh run list --json ...` output: the runs, without their jobs. A run with no id or page is dropped. */
export function parseRunList(stdout: string): CiRun[] {
  const parsed: unknown = JSON.parse(stdout || '[]');
  if (!Array.isArray(parsed)) {
    throw new Error('gh run list did not print a JSON array');
  }
  const out: CiRun[] = [];
  for (const r of parsed as RawRun[]) {
    const url = str(r.url);
    if (typeof r.databaseId !== 'number' || !url) {
      continue;
    }
    out.push({
      id: r.databaseId,
      name: str(r.workflowName) ?? str(r.name) ?? 'workflow',
      state: ciState(r.status, r.conclusion),
      url,
      branch: str(r.headBranch) ?? '',
      sha: str(r.headSha) ?? '',
      createdAt: str(r.createdAt) ?? '',
      ...(str(r.updatedAt) ? { updatedAt: str(r.updatedAt) } : {}),
      jobs: [],
    });
  }
  return out;
}

/** `gh run view <id> --json jobs` output. */
export function parseJobs(stdout: string): CiJob[] {
  const parsed = JSON.parse(stdout || '{}') as { jobs?: RawJob[] };
  return (Array.isArray(parsed.jobs) ? parsed.jobs : []).map(parseJob).filter((j): j is CiJob => j !== undefined);
}

/** What went wrong with a `gh` call, from its exit code and stderr: not installed, not signed in, or anything else. */
export function classifyGhFailure(code: number, stderr: string): { why: CiUnavailable; message: string } {
  const text = stderr.trim();
  if (code === -1 || /ENOENT|not recognized|command not found|No such file/i.test(text)) {
    return { why: 'gh-missing', message: 'the gh CLI is not installed (or not on PATH)' };
  }
  if (/gh auth login|not logged in|authentication|GH_TOKEN|HTTP 401|bad credentials/i.test(text)) {
    return { why: 'signed-out', message: 'gh is not signed in (run gh auth login)' };
  }
  return { why: 'unreadable', message: text.split('\n')[0] || `gh exited ${code}` };
}

/** The words a Checks row shows when GitHub's runs cannot be read. */
export function ciUnavailableWords(r: { why: CiUnavailable; message: string }): string {
  switch (r.why) {
    case 'gh-missing':
      return 'GitHub CI: gh is not installed';
    case 'signed-out':
      return 'GitHub CI: gh is signed out (gh auth login)';
    default:
      return `GitHub CI: could not be read (${r.message})`;
  }
}

/** How many of the newest runs get their jobs fetched: one `gh` call each, so the number is the cost of a read. */
export const CI_RUNS_WITH_JOBS = 8;
export const CI_RUNS_LISTED = 20;

/**
 * The real {@link CiHost}: `gh run list` and `gh run view`, run in `cwd` (the main checkout, where `gh` finds the repo from
 * origin). `run` is injectable so a test can stand in for gh.
 */
/** The reading of the runs on `sha`: by commit when the host can, else the host's newest runs (filter by sha after). */
export function readCommitRuns(host: CiHost, sha: string): Promise<CiReading> {
  return host.runsOfCommit ? host.runsOfCommit(sha) : host.runs();
}

const RUN_FIELDS = 'databaseId,name,workflowName,status,conclusion,url,headBranch,headSha,createdAt,updatedAt';

export function ghCiHost(cwd: () => string, run: CommandRun = runCommand): CiHost {
  /** Jobs of failed runs past the first `withJobs`, kept: a finished run's jobs change only when a rerun moves `updatedAt`. */
  const olderFailed = new Map<string, CiJob[]>();
  /**
   * Lists runs with `listArgs` (after `gh run list`) and reads the jobs of the first `withJobs`, and, when that is not 0, of
   * every older failed run too: only its jobs say whether it is red for want of a runner.
   */
  const read = async (listArgs: string[], withJobs: number): Promise<CiReading> => {
    try {
      const list = await run('gh', ['run', 'list', ...listArgs, '--json', RUN_FIELDS], cwd());
      if (list.code !== 0) {
        return { ok: false, ...classifyGhFailure(list.code, list.stderr || list.stdout) };
      }
      const runs = parseRunList(list.stdout);
      for (const [i, r] of runs.entries()) {
        const older = i >= withJobs;
        if (older && (withJobs === 0 || r.state !== 'failed')) {
          continue;
        }
        const key = `${r.id}:${r.updatedAt ?? ''}`;
        let jobs = older ? olderFailed.get(key) : undefined;
        if (!jobs) {
          const view = await run('gh', ['run', 'view', String(r.id), '--json', 'jobs'], cwd());
          if (view.code !== 0) {
            return { ok: false, ...classifyGhFailure(view.code, view.stderr || view.stdout) };
          }
          jobs = parseJobs(view.stdout);
          if (older) {
            olderFailed.set(key, jobs);
          }
        }
        r.jobs = jobs;
        if (redForNoRunner(r.state, jobs)) {
          r.noRunner = true;
        }
      }
      return { ok: true, runs };
    } catch (e) {
      return { ok: false, why: 'unreadable', message: e instanceof Error ? e.message : String(e) };
    }
  };
  return {
    runs: () => read(['--limit', String(CI_RUNS_LISTED)], CI_RUNS_WITH_JOBS),
    runsOfCommit: (sha) => read(['--commit', sha, '--limit', String(CI_RUNS_LISTED)], CI_RUNS_LISTED),
    runsOfBranch: (branch) => read(['--branch', branch, '--limit', String(CI_RUNS_LISTED)], 0),
    async jobsOf(runId) {
      const view = await run('gh', ['run', 'view', String(runId), '--json', 'jobs'], cwd());
      return view.code === 0 ? parseJobs(view.stdout) : [];
    },
    async rerun(runId) {
      try {
        return (await run('gh', ['run', 'rerun', String(runId), '--failed'], cwd())).code === 0;
      } catch {
        return false;
      }
    },
    async cancel(runId) {
      try {
        return (await run('gh', ['run', 'cancel', String(runId)], cwd())).code === 0;
      } catch {
        return false;
      }
    },
    async failedLog(runId, jobId) {
      try {
        const r = await run('gh', ['run', 'view', String(runId), '--job', String(jobId), '--log-failed'], cwd());
        if (r.code !== 0) {
          return { ok: false, ...classifyGhFailure(r.code, r.stderr || r.stdout) };
        }
        return { ok: true, text: r.stdout };
      } catch (e) {
        return { ok: false, why: 'unreadable', message: e instanceof Error ? e.message : String(e) };
      }
    },
  };
}

/**
 * Fetches one job's failed log and writes it to a file in `dir`, returning the path to open. A log that cannot be fetched is
 * written too, as one line saying why: opening it shows the reason in the tab and no error message pops up.
 */
export async function writeJobLog(host: CiHost, run: { id: number; name: string }, job: CiJob, dir: string): Promise<string> {
  const log = await host.failedLog(run.id, job.id);
  const header = `GitHub CI: ${run.name}, job ${job.name} (run ${run.id}, job ${job.id})\n`;
  const body = log.ok ? (log.text.trim() === '' ? 'GitHub has no failed-step log for this job.' : log.text) : `The failed log could not be fetched: ${log.message}`;
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `github-ci-${run.id}-${job.id}.log`);
  await fs.writeFile(file, `${header}\n${body}\n`, 'utf8');
  return file;
}

const isTerminal = (s: CiState): boolean => s === 'passed' || s === 'failed' || s === 'stopped';

/** A run of a merged bead's branch that Beadweaver stopped (bw-gevp). */
export interface MergedBranchCancel {
  run: number;
  name: string;
  sha: string;
  detail: string;
}

/**
 * After a bead lands, stops the runs its branch still has queued or running: the branch is merged, so nothing reads them and
 * they only hold runners (bw-gevp). Best effort and never throws: no `gh`, signed out, an unreadable list or a refused cancel
 * each leave the runs as they are, and the merge is unaffected. Each run it stopped is handed to `onCancelled` (the journal),
 * whose own failure is also swallowed. Returns the runs stopped.
 */
export async function cancelMergedBranchRuns(
  host: CiHost | undefined,
  branch: string,
  commit: string,
  onCancelled?: (c: MergedBranchCancel) => Promise<void> | void,
): Promise<MergedBranchCancel[]> {
  const stopped: MergedBranchCancel[] = [];
  try {
    if (!host?.cancel) {
      return stopped;
    }
    const reading = await (host.runsOfBranch ? host.runsOfBranch(branch) : host.runs());
    if (!reading.ok) {
      return stopped;
    }
    for (const r of reading.runs) {
      if (r.branch !== branch || isTerminal(r.state)) {
        continue;
      }
      try {
        if (!(await host.cancel(r.id))) {
          continue;
        }
        const c = { run: r.id, name: r.name, sha: r.sha, detail: `run ${r.id} on ${r.sha.slice(0, 7)} is superseded: ${branch} merged in ${commit.slice(0, 7)}` };
        stopped.push(c);
        await Promise.resolve(onCancelled?.(c)).catch(() => undefined);
      } catch {
        // one run that cannot be stopped does not keep the others running
      }
    }
  } catch {
    // best effort: a merge never fails over CI housekeeping
  }
  return stopped;
}

/** How long a visible Checks view goes without reading GitHub, at most (bw-txze). */
export const CI_SLOW_REREAD_MS = 5 * 60_000;
/** After main moves, ticks that keep reading until a run for the new head appears (GitHub lists a push's run a few seconds late). */
const NEW_HEAD_READS = 9;

/** What `CiWatcher.tick` is told about the Checks view each time. */
export interface CiView {
  /** False while the view is hidden: a hidden view reads nothing. */
  visible: boolean;
  /** The local main head; a different one than last time means main moved (a queue merge) and its run is due. */
  mainHead?: () => Promise<string | undefined>;
}

/**
 * What GitHub says now, kept between reads. It reads when asked (`refresh`: the user opened the view, pressed Refresh) and,
 * on `tick`, only while the Checks view is visible: while a run is unfinished, when the main head moved (a queue merge
 * pushed it), and at most {@link CI_SLOW_REREAD_MS} after the last read (runs started by pushes made elsewhere and scheduled
 * workflows). A hidden view makes no call (bw-txze).
 */
export class CiWatcher {
  private last: CiReading | undefined;
  private reading: Promise<CiReading> | undefined;
  private lastReadAt: number | undefined;
  private head: string | undefined;
  private awaitedHead: { sha: string; reads: number } | undefined;

  constructor(
    private readonly host: CiHost,
    private readonly onChange: () => void = () => undefined,
    private readonly clock: () => number = Date.now,
  ) {}

  snapshot(): CiReading | undefined {
    return this.last;
  }

  /** True while the last reading held a run that has not finished: the only thing `tick` waits on. */
  waiting(): boolean {
    return this.last?.ok === true && this.last.runs.some((r) => !isTerminal(r.state));
  }

  /** Reads now, whatever is waiting. Concurrent calls share one read. */
  refresh(): Promise<CiReading> {
    this.lastReadAt = this.clock();
    this.reading ??= this.host.runs().then(
      (r) => {
        this.reading = undefined;
        this.last = r;
        this.onChange();
        return r;
      },
      (e: unknown) => {
        this.reading = undefined;
        throw e;
      },
    );
    return this.reading;
  }

  /** True once a reading lists a run for `sha` (either may be abbreviated). */
  private listsRunFor(sha: string): boolean {
    return this.last?.ok === true && this.last.runs.some((r) => r.sha !== '' && (r.sha.startsWith(sha) || sha.startsWith(r.sha)));
  }

  /** The timer's step: reads when the view is visible and a run is unfinished, main moved, or the slow re-read is due; returns whether it read. */
  async tick(view: CiView = { visible: true }): Promise<boolean> {
    if (!view.visible) {
      return false;
    }
    let due = this.waiting() || (this.lastReadAt !== undefined && this.clock() - this.lastReadAt >= CI_SLOW_REREAD_MS);
    let head: string | undefined;
    try {
      head = await view.mainHead?.();
    } catch {
      head = undefined;
    }
    if (head !== undefined) {
      if (this.head !== undefined && head !== this.head) {
        this.awaitedHead = { sha: head, reads: 0 };
      }
      this.head = head;
    }
    const awaited = this.awaitedHead;
    if (awaited) {
      if (this.listsRunFor(awaited.sha) || awaited.reads >= NEW_HEAD_READS) {
        this.awaitedHead = undefined;
      } else {
        awaited.reads++;
        due = true;
      }
    }
    if (!due) {
      return false;
    }
    await this.refresh();
    return true;
  }
}
