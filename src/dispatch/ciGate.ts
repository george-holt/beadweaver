/**
 * Merge waits for a green CI run on the bead's branch (bw-skty, docs/design/gates.md "Where each check runs"). With the project
 * setting `githubCi` on, the Merge verb is offered only when GitHub CI on the bead branch's tip is green. Off, the default, the
 * gate always offers Merge and today's behaviour is unchanged. (Using main's CI run in place of the after-merge full run is
 * epic bw-hwyy's, not this bead's.)
 *
 * Pure: it folds a {@link CiReading} the extension read through the `gh` CLI; no `vscode` import.
 */

import { ciUnavailableWords, type CiReading, type CiRun } from './githubCi';
import type { Validation } from './validations';

/** What CI says about one commit, folded over every workflow that ran on it. */
export type CommitCi =
  | { state: 'green' }
  /** `failing`: the failed jobs' names, or the workflow's own name where its jobs were not read. */
  | { state: 'red'; failing: string[] }
  | { state: 'running' }
  /** No run on this commit (yet): GitHub starts one a few seconds after a push, and a branch never pushed has none. */
  | { state: 'none' }
  | { state: 'unreadable'; message: string };

/**
 * The CI state of `sha` from the runs read: the newest run of each workflow on that exact commit, so a green run on an older
 * tip never counts and a stale red run of a workflow that has since passed does not either. Any failure is red even while
 * another workflow still runs, as GitHub's own required-checks rule treats it.
 */
export function ciOfCommit(reading: CiReading, sha: string): CommitCi {
  if (!reading.ok) {
    return { state: 'unreadable', message: ciUnavailableWords(reading) };
  }
  const newest = new Map<string, CiRun>();
  for (const r of reading.runs.filter((x) => x.sha === sha)) {
    const have = newest.get(r.name);
    if (!have || r.id > have.id) {
      newest.set(r.name, r);
    }
  }
  if (newest.size === 0) {
    return { state: 'none' };
  }
  const failing: string[] = [];
  let pending = false;
  for (const r of newest.values()) {
    if (r.state === 'failed' || r.state === 'stopped') {
      const jobs = r.jobs.filter((j) => j.state === 'failed' || j.state === 'stopped').map((j) => j.name);
      failing.push(...(jobs.length > 0 ? jobs : [r.name]));
    } else if (r.state !== 'passed') {
      pending = true;
    }
  }
  if (failing.length > 0) {
    return { state: 'red', failing };
  }
  return pending ? { state: 'running' } : { state: 'green' };
}

/** The `bead.merge-gate` spelling, as in validationReuse.ts (this file stays free of validations.ts's disk reads). */
const MERGE_GATE_EVENT = 'bead.merge-gate';

/**
 * The validations the project requires at Merge that are one GitHub CI job (bw-fqhc): an `event` validation on `bead.merge-gate`
 * that runs on GitHub CI and names a `job`. Read from the table alone, so it holds whether or not the whole-workflow `githubCi`
 * switch is on. (A required validation naming a whole workflow is the `githubCi` switch's own ground.)
 */
export function requiredCiJobs(table: readonly Validation[]): Validation[] {
  return table.filter((v) => v.trigger === 'event' && v.on === MERGE_GATE_EVENT && v.runsOn === 'githubCi' && !!v.job);
}

/** Whether a run of the workflow named `run` is the one a validation's `workflow` means: its file (`ci.yml`, with or without the folder) or its name. */
function isWorkflow(run: string, workflow: string | undefined): boolean {
  const base = (workflow ?? '').replace(/^.*[\\/]/, '').replace(/\.ya?ml$/i, '');
  return base !== '' && base.toLowerCase() === run.toLowerCase();
}

/**
 * Whether Merge is offered given the required GitHub CI jobs of `table` on `sha`: each must have passed in the newest run of its
 * workflow on that exact commit. Red, running, missing (no run on the commit, or the run has no such job) and unreadable GitHub each
 * refuse, and the message names the job.
 */
export function requiredCiJobsVerdict(table: readonly Validation[], reading: CiReading, sha: string): MergeCiVerdict {
  const required = requiredCiJobs(table);
  if (required.length === 0) {
    return { offered: true };
  }
  const names = required.map((v) => v.job).join(', ');
  if (!reading.ok) {
    return { offered: false, message: `${ciUnavailableWords(reading)}; Merge needs the GitHub CI job ${names} to be green on the bead branch` };
  }
  const problems: string[] = [];
  for (const v of required) {
    const runs = reading.runs.filter((r) => r.sha === sha && isWorkflow(r.name, v.workflow));
    const newest = runs.reduce<CiRun | undefined>((a, r) => (!a || r.id > a.id ? r : a), undefined);
    const job = newest?.jobs.find((j) => j.name === v.job);
    if (!newest || !job) {
      problems.push(newest ? `the GitHub CI job ${v.job} is not in the ${newest.name} run on the bead branch tip (no job by that name)` : `the GitHub CI job ${v.job} has not run on the bead branch tip yet (is the branch pushed?)`);
    } else if (job.state === 'failed' || job.state === 'stopped') {
      problems.push(`the GitHub CI job ${v.job} ${job.state === 'failed' ? 'failed' : 'was stopped'} on the bead branch; fix it and push before merging`);
    } else if (job.state !== 'passed') {
      problems.push(`the GitHub CI job ${v.job} is still running on the bead branch; Merge is offered when it is green`);
    }
  }
  return problems.length === 0 ? { offered: true } : { offered: false, message: problems.join('; ') };
}

export type MergeCiVerdict ={ offered: true } | { offered: false; message: string };

/** Whether Merge is offered for a bead whose branch tip has CI state `ci`. With the project setting off, always. */
export function mergeCiVerdict(enabled: boolean, ci: CommitCi): MergeCiVerdict {
  if (!enabled || ci.state === 'green') {
    return { offered: true };
  }
  switch (ci.state) {
    case 'red':
      return { offered: false, message: `GitHub CI failed on the bead branch (${ci.failing.join(', ')}); fix it and push before merging` };
    case 'running':
      return { offered: false, message: 'GitHub CI is still running on the bead branch; Merge is offered when it is green' };
    case 'none':
      return { offered: false, message: 'GitHub CI has not run on the bead branch tip yet (is the branch pushed?); Merge is offered when it is green' };
    default:
      return { offered: false, message: `${ci.message}; Merge is offered when GitHub CI on the bead branch is green` };
  }
}
