/**
 * `bw validate` for a validation that runs on GitHub CI (bw-tfwx.4, docs/design/validation-loop.md "GitHub CI"). Beadweaver
 * pushes the bead's own branch (the plain fast-forward push in branchPush.ts, nothing else), reads the workflow run for that
 * commit through `gh` (githubCi.ts), prints a line per job as it finishes (state, failing tests, the failed log's path) and
 * ends with passed or failed, recorded for the pushed commit. The session itself still cannot run `git push`: the push is
 * Beadweaver's, made in the process the agent called. No `vscode` import; every effect is a port, so a test needs no gh.
 */

import * as fs from 'fs/promises';
import { failingTestNames, failureDetailsFromLog, type FailureDetail } from './failureCauses';
import { ciUnavailableWords, readCommitRuns, writeJobLog, type CiHost, type CiJob, type CiRun, type CiState } from './githubCi';
import { noNewFailures, splitInherited } from './mainBaseline';
import type { Validation } from './validations';

export interface CiValidatePorts {
  host: CiHost;
  /** Pushes `branch` from `worktree` to origin (nothing else) and returns the tip pushed; undefined when there is no origin. Throws when origin refuses it. */
  push(worktree: string, branch: string): Promise<string | undefined>;
  /** Where a failed job's log is written. */
  logsDir(worktree: string): Promise<string>;
  /** A line for the agent, printed as it happens. */
  progress(line: string): void;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** Between reads of GitHub. */
  pollMs?: number;
  /** How long to wait for a run to start on the pushed commit. */
  startTimeoutMs?: number;
  /** The branch a bead lands on: its latest finished run is what a failure is compared with (bw-tfwx.6). Default `main`. */
  target?: string;
}

export const CI_POLL_MS = 10_000;
export const CI_START_TIMEOUT_MS = 2 * 60 * 1000;
export const CI_TARGET = 'main';

export type CiOutcome =
  | {
      kind: 'finished';
      state: 'passed' | 'failed' | 'stopped';
      /** The failing tests that are the bead's: all of them when no comparison was possible. */
      failingTests: string[];
      /** Failing tests already red on the target's latest finished run (bw-tfwx.6). */
      inheritedFailures?: string[];
      /** Set when a failed run was compared with the target; `target` names the branch. */
      comparison?: { target: string; compared: boolean };
      /** The bead's failing tests with the first error each log showed (bw-tfwx.7). */
      failures?: FailureDetail[];
      /** Set when a known-flaky failure was rerun once: what failed before the rerun, and the tests that passed on it (not counted against the bead). */
      rerun?: { firstFailing: string[]; flaky: string[] };
      logPath?: string;
      runUrl?: string;
    }
  | { kind: 'unavailable'; detail: string };

const isTerminal = (s: CiState): boolean => s === 'passed' || s === 'failed' || s === 'stopped';

const stem = (w: string): string => w.trim().toLowerCase().replace(/\.ya?ml$/, '').replace(/^.*[\\/]/, '');

/** The runs for `commit` that `v` asks about: its workflow (by file or name), or any when it names none. */
export function runsFor(runs: readonly CiRun[], commit: string, v: Validation): CiRun[] {
  return runs.filter((r) => r.sha === commit && (!v.workflow || stem(r.name) === stem(v.workflow)));
}

/** The test names a failed job's log shows: mocha's numbered failures, node:test's `not ok` and `✖` lines. GitHub prefixes each log line with job, step and timestamp. */
export const failingTestsFromLog = failingTestNames;

/**
 * The tests failing on the target's latest finished run of `v`'s workflow (and job, when it names one): `[]` when that run
 * passed, undefined when the target has no finished run to compare with or GitHub cannot be read (bw-tfwx.6). A cancelled
 * run says nothing about the target, so it is skipped.
 */
export async function targetFailures(ci: CiValidatePorts, v: Validation, runs: readonly CiRun[], target: string, dir: string): Promise<string[] | undefined> {
  const latest = runs.find((r) => r.branch === target && (r.state === 'passed' || r.state === 'failed') && (!v.workflow || stem(r.name) === stem(v.workflow)));
  if (!latest) {
    return undefined;
  }
  if (latest.state === 'passed') {
    return [];
  }
  const jobs = latest.jobs.length > 0 ? latest.jobs : ((await ci.host.jobsOf?.(latest.id)) ?? []);
  const names: string[] = [];
  for (const job of jobs.filter((j) => j.state === 'failed' && (!v.job || j.name === v.job))) {
    const path = await writeJobLog(ci.host, latest, job, dir);
    for (const t of failingTestsFromLog(await fs.readFile(path, 'utf8').catch(() => ''))) {
      if (!names.includes(t)) {
        names.push(t);
      }
    }
  }
  return names;
}

function jobLine(job: CiJob, failing: readonly string[], logPath: string | undefined): string {
  const lines = [`job ${job.name}: ${job.state}`];
  if (job.state === 'failed') {
    if (failing.length > 0) {
      lines.push('  failing tests:', ...failing.map((t) => `    - ${t}`));
    }
    lines.push(logPath ? `  log: ${logPath}` : '  log: none');
  }
  return lines.join('\n');
}

/**
 * Pushes, waits for a run on `commit`, prints each job as it finishes and returns how it ended. Never throws: an unreadable
 * GitHub, a failed push and a run that never starts are `unavailable`, which the caller records no result for.
 */
export async function runOnGithubCi(
  ci: CiValidatePorts,
  v: Validation,
  worktree: string,
  branch: string,
  commit: string,
  /** Which of these failing tests are known flaky (bw-tfwx.7); with it, and a host that can rerun, a run that failed on one is rerun once before it is reported. */
  flakyOf?: (failing: readonly string[]) => Promise<readonly string[]>,
): Promise<CiOutcome> {
  const unavailable = (detail: string): CiOutcome => ({ kind: 'unavailable', detail });
  // Read first: with gh missing or signed out the push would buy nothing.
  const before = await ci.host.runs();
  if (!before.ok) {
    return unavailable(ciUnavailableWords(before));
  }
  try {
    const tip = await ci.push(worktree, branch);
    if (tip === undefined) {
      return unavailable('GitHub CI: the repository has no origin to push to');
    }
    if (tip !== commit) {
      return unavailable(`GitHub CI: ${branch} is at ${tip.slice(0, 7)}, not at the worktree's latest commit ${commit.slice(0, 7)}, so nothing was pushed for it`);
    }
  } catch (e) {
    return unavailable(`GitHub CI: the push of ${branch} failed (${e instanceof Error ? e.message : String(e)})`);
  }
  ci.progress(`pushed ${branch} at ${commit.slice(0, 7)}; waiting for GitHub CI`);

  const pollMs = ci.pollMs ?? CI_POLL_MS;
  const startBy = ci.now() + (ci.startTimeoutMs ?? CI_START_TIMEOUT_MS);
  const shown = new Set<string>();
  const failedLogs = new Map<string, { path?: string; tests: FailureDetail[] }>();
  const dir = await ci.logsDir(worktree);
  // The one rerun of a known-flaky failure: `since` is when it was asked for, until the jobs are seen running again.
  let reran: { firstFailing: string[]; since: number; restarted: boolean } | undefined;
  for (;;) {
    const reading = await readCommitRuns(ci.host, commit);
    if (!reading.ok) {
      return unavailable(ciUnavailableWords(reading));
    }
    const runs = runsFor(reading.runs, commit, v);
    if (runs.length === 0) {
      if (ci.now() >= startBy) {
        return unavailable(`GitHub CI: no run started for ${commit.slice(0, 7)} within ${Math.round((ci.startTimeoutMs ?? CI_START_TIMEOUT_MS) / 1000)} seconds`);
      }
      await ci.sleep(pollMs);
      continue;
    }
    if (reran && !reran.restarted) {
      if (runs.some((r) => !isTerminal(r.state))) {
        // The rerun started: what was shown and read before it is the first attempt's.
        reran.restarted = true;
        shown.clear();
        failedLogs.clear();
      } else if (ci.now() < reran.since + (ci.startTimeoutMs ?? CI_START_TIMEOUT_MS)) {
        await ci.sleep(pollMs);
        continue;
      }
      // else: GitHub never showed the rerun; the run as it stands is reported.
    }
    for (const run of runs) {
      for (const job of run.jobs.filter((j) => !v.job || j.name === v.job)) {
        const key = `${run.id}/${job.id}`;
        if (!isTerminal(job.state) || shown.has(key)) {
          continue;
        }
        shown.add(key);
        let log: { path?: string; tests: FailureDetail[] } = { tests: [] };
        if (job.state === 'failed') {
          const path = await writeJobLog(ci.host, run, job, dir);
          log = { path, tests: failureDetailsFromLog(await fs.readFile(path, 'utf8').catch(() => '')) };
          failedLogs.set(key, log);
        }
        ci.progress(jobLine(job, log.tests.map((t) => t.name), log.path));
      }
    }
    if (runs.every((r) => isTerminal(r.state))) {
      const judged = v.job ? runs.flatMap((r) => r.jobs.filter((j) => j.name === v.job)) : runs;
      if (judged.length === 0) {
        return unavailable(`GitHub CI: the run for ${commit.slice(0, 7)} has no job named ${v.job}`);
      }
      const states = judged.map((x) => x.state);
      const state = states.includes('failed') ? 'failed' : states.includes('stopped') ? 'stopped' : 'passed';
      const failed = [...failedLogs.values()];
      const details = failed.flatMap((f) => f.tests).filter((d, i, all) => all.findIndex((o) => o.name === d.name) === i);
      const failingTests = details.map((d) => d.name);
      // A failure of a known-flaky test is rerun once, before it is reported (bw-tfwx.7).
      if (state === 'failed' && !reran && flakyOf && ci.host.rerun && failingTests.length > 0) {
        const flaky = await flakyOf(failingTests);
        const rerunnable = runs.filter((r) => r.state === 'failed');
        if (flaky.length > 0 && rerunnable.length > 0) {
          const asked = await Promise.all(rerunnable.map((r) => ci.host.rerun!(r.id)));
          if (asked.every(Boolean)) {
            reran = { firstFailing: failingTests, since: ci.now(), restarted: false };
            ci.progress(`rerunning the failed jobs once: ${flaky.join(', ')} ${flaky.length === 1 ? 'is' : 'are'} known to pass and fail on the same code`);
            await ci.sleep(pollMs);
            continue;
          }
        }
      }
      const flakyPassed = reran ? reran.firstFailing.filter((t) => !failingTests.includes(t)) : [];
      const rerun = reran && flakyPassed.length > 0 ? { rerun: { firstFailing: reran.firstFailing, flaky: flakyPassed } } : {};
      const base = { kind: 'finished' as const, ...(failed[0]?.path ? { logPath: failed[0].path } : {}), runUrl: runs[0].url, ...rerun };
      // Only a run that failed on named tests is compared: a failed job that names none (a build error) is the bead's.
      if (state === 'failed' && failingTests.length > 0 && failed.every((f) => f.tests.length > 0)) {
        const target = ci.target ?? CI_TARGET;
        // The target's latest run is not among the runs of this commit, so the repo's newest runs are read for the comparison (bw-gnmj).
        // A host that reads by commit has only this commit's runs in `reading`; one that does not already read the newest runs.
        const recent = ci.host.runsOfCommit ? await ci.host.runs() : reading;
        const split = splitInherited(failingTests, await targetFailures(ci, v, recent.ok ? recent.runs : reading.runs, target, dir));
        return {
          ...base,
          state: noNewFailures(split) ? 'passed' : 'failed',
          failingTests: split.newlyFailing,
          failures: details.filter((d) => split.newlyFailing.includes(d.name)),
          inheritedFailures: split.inherited,
          comparison: { target, compared: split.compared },
        };
      }
      return { ...base, state, failingTests, failures: details };
    }
    await ci.sleep(pollMs);
  }
}
