/**
 * GitHub CI as rows of the Checks view and as a bead's runs (bw-uwjy, docs/design/checks.md "GitHub CI"). Pure, no `vscode`
 * import. A workflow run is a row named GitHub CI; its jobs are its steps, so the rows read like Beadweaver's own runs.
 */

import type { CiJob, CiReading, CiRun } from '../dispatch/githubCi';
import { ciUnavailableWords } from '../dispatch/githubCi';
import type { RunStep, StepState } from '../dispatch/runSteps';
import { stepSummary } from '../dispatch/runSteps';
import type { RunRow } from './backgroundRunsModel';

export const GITHUB_CI_KIND = 'GitHub CI';

/** A job as a step: the job's own page and id ride along so Open Log can fetch its failed log. */
export interface CiStep extends RunStep {
  jobId: number;
  url?: string;
}

export const isCiStep = (s: RunStep): s is CiStep => typeof (s as Partial<CiStep>).jobId === 'number';

const STEP_OF: Record<CiJob['state'], StepState> = { passed: 'done', failed: 'failed', running: 'running', waiting: 'waiting', stopped: 'not-run' };

const ms = (iso: string | undefined): number | undefined => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? undefined : t;
};

/** `Dec 17` for a time before today in the user's time zone, with the year once it is another year's; nothing for today. */
function dateBeforeToday(at: number, now: number): string | undefined {
  const then = new Date(at);
  const today = new Date(now);
  if (at >= now || then.toDateString() === today.toDateString()) {
    return undefined;
  }
  return then.toLocaleDateString([], { month: 'short', day: 'numeric', ...(then.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

function jobSteps(run: CiRun, now: number): CiStep[] {
  return run.jobs.map((job, i): CiStep => {
    const start = ms(job.startedAt);
    const end = ms(job.completedAt);
    const durationMs = start !== undefined ? Math.max(0, (end ?? (job.state === 'running' ? now : start)) - start) : undefined;
    // bw-xqev: only a job that started was cancelled; one that never did is simply not run.
    const state = job.state === 'stopped' && start !== undefined ? 'cancelled' : STEP_OF[job.state];
    return { n: i + 1, command: job.name, state,jobId: job.id, ...(job.url ? { url: job.url } : {}), ...(durationMs !== undefined && (end !== undefined || job.state === 'running') ? { durationMs } : {}) };
  });
}

/** The bead a branch belongs to: `bead/bw-abcd` is `bw-abcd`; anything else belongs to no bead. */
export function beadOfBranch(branch: string): string | undefined {
  const m = /^bead\/(bw-[a-z]+(?:\.\d+)*)$/.exec(branch);
  return m ? m[1] : undefined;
}

/** One GitHub workflow run as a Checks row. */
export function ciRunRow(run: CiRun, now: number): RunRow {
  const steps = jobSteps(run, now);
  const created = ms(run.createdAt) ?? now;
  const updated = ms(run.updatedAt) ?? created;
  const live = run.state === 'running' || run.state === 'waiting';
  const bead = beadOfBranch(run.branch);
  const words = run.noRunner ? undefined : stepSummary(steps, run.state === 'running' ? 'running' : run.state === 'failed' ? 'failed' : 'stopped');
  const at = live ? created : updated;
  const ranOn = dateBeforeToday(at, now);
  return {
    id: `ci:${run.id}`,
    state: run.noRunner ? 'no-runner' : run.state,
    kind: GITHUB_CI_KIND,
    ...(bead ? { bead } : {}),
    what: run.name,
    at,
    ...(ranOn ? { ranOn } : {}),
    ...(live ? { elapsedMs: Math.max(0, now - created) } : { durationMs: Math.max(0, updated - created) }),
    ...(steps.length > 0 ? { steps } : {}),
    ...(words ? { stepWords: words } : {}),
    ci: { runId: run.id, url: run.url, branch: run.branch, sha: run.sha },
  };
}

/** How many runs of main the Checks view lists: the latest few, not GitHub's whole history. */
export const MAIN_CI_RUNS_SHOWN = 3;

export interface CiRows {
  rows: RunRow[];
  /** Set when GitHub's runs cannot be read (gh missing, signed out): the words of the one row that says so. */
  notice?: string;
}

/**
 * The GitHub CI rows of the Checks view: the latest runs on `mainBranch`, and the latest run on each bead branch. Runs of any
 * other branch are not Beadweaver's to show. When GitHub could not be read the rows are empty and `notice` says why.
 */
export function githubCiRows(reading: CiReading | undefined, mainBranch: string, now: number): CiRows {
  if (!reading) {
    return { rows: [] };
  }
  if (!reading.ok) {
    return { rows: [], notice: ciUnavailableWords(reading) };
  }
  const newest = [...reading.runs].sort((a, b) => (ms(b.createdAt) ?? 0) - (ms(a.createdAt) ?? 0));
  const main = newest.filter((r) => r.branch === mainBranch).slice(0, MAIN_CI_RUNS_SHOWN);
  const seen = new Set<string>();
  const beads = newest.filter((r) => {
    if (beadOfBranch(r.branch) === undefined || seen.has(`${r.branch}/${r.name}`)) {
      return false;
    }
    seen.add(`${r.branch}/${r.name}`);
    return true;
  });
  return { rows: [...main, ...beads].map((r) => ciRunRow(r, now)).sort((a, b) => b.at - a.at) };
}

/** Every GitHub CI run on a bead's branch, newest first: what the bead's Runs list adds beside Beadweaver's own runs. */
export function ciRunsForBead(reading: CiReading | undefined, beadId: string, now: number): RunRow[] {
  if (!reading?.ok) {
    return [];
  }
  return reading.runs
    .filter((r) => beadOfBranch(r.branch) === beadId)
    .sort((a, b) => (ms(b.createdAt) ?? 0) - (ms(a.createdAt) ?? 0))
    .map((r) => ciRunRow(r, now));
}

/**
 * GitHub CI rows for the Merge screen's checks table: only where the project requires GitHub's checks (`requireChecks`),
 * since only then do they decide the land. Elsewhere the table lists Beadweaver's own checks alone.
 */
export function ciChecksForMerge(reading: CiReading | undefined, beadId: string, requireChecks: boolean, now: number): RunRow[] {
  return requireChecks ? ciRunsForBead(reading, beadId, now) : [];
}
