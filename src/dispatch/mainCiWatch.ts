/**
 * Main's GitHub CI, watched (bw-pwhm, docs/design/gates.md "Main's CI is watched"). Nothing else looks at the CI run of the
 * commit the merge queue pushes, so a red main went unnoticed until someone filed a red-main bead by hand. This reads the
 * workflow runs of main's tip through the {@link CiHost} seam (the `gh` CLI, by commit as bw-gnmj fixed), files one red-main
 * bead per failing job through the same `fileRedMain` the local checks use, and lets a later green run close the beads it shows
 * fixed through `closeFixedRedMain`. Independent of `githubCi` (which makes Merge wait for CI on the bead branch): it runs
 * whenever `gh` is available and signed in, and says so when it is not. No `vscode` import: extension.ts wires the timer, git and bd.
 */

import { IssueBackend } from '../backend/types';
import { META_CULPRIT_BEAD, META_CULPRIT_COMMIT, META_MERGED_COMMIT, META_RED_COMMIT, META_RED_SINCE, META_RED_TEST } from './conventions';
import { ciUnavailableWords, readCommitRuns, writeJobLog, type CiHost, type CiJob, type CiRun } from './githubCi';
import { FilingRun, IntervalRun, IntervalStateStore, reachableSince } from './intervalChecks';

/** The tier a red-main bead filed from main's CI carries: `closeFixedRedMain` closes only beads of the tier whose run it was shown. */
export const MAIN_CI_TIER = 'github-ci';

/** The red-main title of one failing job (or of a whole workflow that failed with no job to blame). */
export function mainCiTitle(workflow: string, job?: string): string {
  return job ? `GitHub CI: ${workflow} / ${job}` : `GitHub CI: ${workflow}`;
}

/** What the watch says about itself, for the cockpit: watching, or why not. */
export type MainCiStatus = { watching: true } | { watching: false; message: string };

export type MainCiTick =
  | { kind: 'no-main' }
  | { kind: 'unwatched'; message: string }
  /** No run on main's tip finished yet (none started, or some still running and none failed): nothing is filed or closed. */
  | { kind: 'pending'; sha: string }
  | { kind: 'unchanged'; sha: string }
  /** Only cancelled runs: a cancelled run is never red, and shows nothing fixed. */
  | { kind: 'cancelled'; sha: string }
  /** Nothing failed, but GitHub had no runner for some jobs: main is neither red nor green, and a rerun is looked for. */
  | { kind: 'no-runner'; sha: string }
  | { kind: 'green'; sha: string }
  | { kind: 'red'; sha: string; titles: string[] };

export interface MainCiWatchDeps {
  host: CiHost;
  /** `main`'s tip, or undefined when it cannot be read. */
  mainTip(): Promise<string | undefined>;
  /** The branch whose runs count (a run of a pull request on the same commit is not main's). */
  mainBranch(): string | Promise<string>;
  /** Files (or updates) the red-main bead of `titles`; `run` names the failing job's log. */
  file(titles: readonly string[], sha: string, since: string | undefined, run?: FilingRun): Promise<void>;
  /** Closes the red-main beads this reading shows fixed (extension.ts: `closeFixedRedMain` with {@link MAIN_CI_TIER}). */
  settle(run: IntervalRun, sha: string): Promise<void>;
  /** Where a failing job's log is kept. */
  logDir(): string;
  /** `lastGreenSha`: the start of the range a new red-main bead names. */
  state: IntervalStateStore;
  onMain?(commit: string, tip: string): Promise<boolean>;
  now(): number;
}

/** After `gh` could not be read, how long before it is asked again (a missing or signed-out `gh` does not fix itself each minute). */
export const UNWATCHED_RETRY_MS = 5 * 60_000;

const sameCommit = (a: string, b: string): boolean => a === b || (a.length >= 7 && b.startsWith(a)) || (b.length >= 7 && a.startsWith(b));

export class MainCiWatch {
  private current: MainCiStatus = { watching: true };
  /** The tip whose runs are all settled: read no more until main moves. */
  private settledSha: string | undefined;
  private lastUnwatchedAt: number | undefined;
  /** The tip last read as `no-runner`: asked again after the same wait, so a rerun is seen. */
  private noRunner: { sha: string; at: number } | undefined;
  private running = false;
  private readonly filed = new Set<string>();

  constructor(private readonly deps: MainCiWatchDeps) {}

  status(): MainCiStatus {
    return this.current;
  }

  /** Called often (extension.ts: every minute, and after a merge lands); asks GitHub only while main's tip has runs not yet settled. */
  async tick(): Promise<MainCiTick> {
    if (this.running) {
      return { kind: 'pending', sha: this.settledSha ?? '' };
    }
    this.running = true;
    try {
      const sha = await this.deps.mainTip();
      if (!sha) {
        return { kind: 'no-main' };
      }
      if (sha === this.settledSha) {
        return { kind: 'unchanged', sha };
      }
      const now = this.deps.now();
      if (this.noRunner?.sha === sha && now - this.noRunner.at < UNWATCHED_RETRY_MS) {
        return { kind: 'no-runner', sha };
      }
      if (!this.current.watching && this.lastUnwatchedAt !== undefined && now - this.lastUnwatchedAt < UNWATCHED_RETRY_MS) {
        return { kind: 'unwatched', message: this.current.message };
      }
      const reading = await readCommitRuns(this.deps.host, sha);
      if (!reading.ok) {
        const message = `Main's CI is not being watched (${ciUnavailableWords(reading)})`;
        this.current = { watching: false, message };
        this.lastUnwatchedAt = now;
        return { kind: 'unwatched', message };
      }
      this.current = { watching: true };
      this.lastUnwatchedAt = undefined;
      const branch = await this.deps.mainBranch();
      const runs = reading.runs.filter((r) => sameCommit(r.sha, sha) && r.branch === branch);
      return await this.settle(sha, runs);
    } finally {
      this.running = false;
    }
  }

  private async settle(sha: string, runs: CiRun[]): Promise<MainCiTick> {
    const failedRuns = runs.filter((r) => r.state === 'failed' && !r.noRunner);
    const noRunnerRuns = runs.filter((r) => r.noRunner);
    const passedRuns = runs.filter((r) => r.state === 'passed');
    const unfinished = runs.some((r) => r.state === 'running' || r.state === 'waiting');
    if (failedRuns.length === 0 && (unfinished || (passedRuns.length === 0 && noRunnerRuns.length === 0))) {
      if (!unfinished && runs.length > 0) {
        this.settledSha = sha; // every run was cancelled: nothing more will come of this tip
        return { kind: 'cancelled', sha };
      }
      return { kind: 'pending', sha };
    }
    const failing = failedRuns.flatMap((r): { run: CiRun; job: CiJob | undefined; title: string }[] => {
      const jobs = r.jobs.filter((j) => j.state === 'failed');
      return jobs.length > 0 ? jobs.map((job) => ({ run: r, job, title: mainCiTitle(r.name, job.name) })) : [{ run: r, job: undefined, title: mainCiTitle(r.name) }];
    });
    const passing = [...passedRuns.flatMap((r) => [mainCiTitle(r.name), ...r.jobs.filter((j) => j.state === 'passed').map((j) => mainCiTitle(r.name, j.name))]), ...[...failedRuns, ...noRunnerRuns].flatMap((r) => r.jobs.filter((j) => j.state === 'passed').map((j) => mainCiTitle(r.name, j.name)))];
    await this.deps.settle({ failingTests: failing.map((f) => f.title), failedCommands: [], passingTests: passing }, sha);
    const state = await this.deps.state.get();
    if (failing.length === 0 && noRunnerRuns.length > 0) {
      await this.deps.state.set({ ...state, lastRunSha: sha, lastCheckAt: this.deps.now() });
      this.noRunner = { sha, at: this.deps.now() };
      return { kind: 'no-runner', sha };
    }
    if (failing.length === 0) {
      await this.deps.state.set({ ...state, lastRunSha: sha, lastGreenSha: sha, lastCheckAt: this.deps.now() });
      this.settledSha = sha;
      return { kind: 'green', sha };
    }
    const since = await reachableSince(state.lastGreenSha, sha, this.deps.onMain);
    for (const f of failing) {
      const key = `${sha}:${f.run.id}:${f.title}`;
      if (this.filed.has(key)) {
        continue; // already filed from this run while another still ran: no second log fetch
      }
      this.filed.add(key);
      const logPath = f.job ? await writeJobLog(this.deps.host, f.run, f.job, this.deps.logDir()) : undefined;
      await this.deps.file([f.title], sha, since, logPath ? { runId: String(f.run.id), logPath } : undefined);
    }
    await this.deps.state.set({ ...state, lastRunSha: sha, lastCheckAt: this.deps.now() });
    if (!unfinished) {
      this.settledSha = sha;
    }
    return { kind: 'red', sha, titles: failing.map((f) => f.title) };
  }
}

/**
 * Names the culprit of a red-main bead filed from CI without a bisect (there is no local command to rerun at each commit): when
 * the range `since..red_main_commit` holds exactly one commit, that commit is the culprit, and the bead that landed it is too.
 * More than one is left to the fix itself (a bead with no culprit is simply ready to dispatch).
 */
export async function recordSoleCulprit(
  backend: Pick<IssueBackend, 'list' | 'setMetadata'>,
  commits: (since: string, until: string) => Promise<readonly string[]>,
  titles: readonly string[],
): Promise<void> {
  const all = await backend.list();
  for (const title of titles) {
    const bead = all.find((i) => i.status !== 'closed' && i.metadata?.[META_RED_TEST] === title);
    const since = bead?.metadata?.[META_RED_SINCE];
    const until = bead?.metadata?.[META_RED_COMMIT];
    if (!bead || bead.metadata?.[META_CULPRIT_COMMIT] || typeof since !== 'string' || typeof until !== 'string' || since === '' || until === '') {
      continue;
    }
    const range = await commits(since, until).catch(() => []);
    if (range.length !== 1) {
      continue;
    }
    await backend.setMetadata(bead.id, META_CULPRIT_COMMIT, range[0]);
    const landed = all.find((i) => i.metadata?.[META_MERGED_COMMIT] === range[0]);
    if (landed) {
      await backend.setMetadata(bead.id, META_CULPRIT_BEAD, landed.id);
    }
  }
}
