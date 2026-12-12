/**
 * Merge waits for a green CI run on the bead's branch (bw-skty, docs/design/gates.md "Where each check runs"). With the project
 * setting `githubCi` on, the Merge verb is offered only when GitHub CI on the bead branch's tip is green. Off, the default, the
 * gate always offers Merge and today's behaviour is unchanged. (Using main's CI run in place of the after-merge full run is
 * epic bw-hwyy's, not this bead's.)
 *
 * Pure: it folds a {@link CiReading} the extension read through the `gh` CLI; no `vscode` import.
 */

import { ciUnavailableWords, type CiReading, type CiRun } from './githubCi';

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

export type MergeCiVerdict = { offered: true } | { offered: false; message: string };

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
