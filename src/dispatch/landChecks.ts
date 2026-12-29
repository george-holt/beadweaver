/**
 * Landing behind GitHub's checks (bw-vbsy.11). With `requireChecks` on, the merge queue does not push the squash straight to
 * origin's `main`: it pushes it to a staging branch, waits here for GitHub's checks on that commit, and only advances `main`
 * to it once they pass. A required-checks rule on `main` is satisfied by exactly this (the commit being pushed already
 * passed), and a rule the queue's old straight push would have tripped on every land.
 *
 * This module holds what is not git: reading a commit's checks through the `gh` CLI behind the {@link ChecksHost} seam (tests
 * use a fake service; the real one runs `gh api`), the pure parsing of GitHub's answer, and the wait with its timeout.
 */

import { runCommand, type CommandRun } from './prLanding';

/** What GitHub says about the checks on one commit: both kinds it has, check runs (Actions) and commit statuses, merged. */
export type ChecksState =
  /** Nothing reported yet: GitHub starts a workflow a few seconds after the push, so this is waited out like `pending`. */
  | { state: 'none' }
  | { state: 'pending'; pending: string[] }
  | { state: 'passed'; names: string[] }
  /** Nothing failed, but a check was cancelled before it finished (bw-nqnp): not a pass and not a failure. */
  | { state: 'cancelled'; cancelled: string[]; pending: string[] }
  /** `failing` holds only checks that really failed; a cancelled one is in `cancelled`. */
  | { state: 'failed'; failing: string[]; cancelled: string[]; pending: string[] };

export interface ChecksHost {
  /** The checks on `sha` now. Throws when GitHub cannot be read (gh missing, not signed in, a network error). */
  read(sha: string): Promise<ChecksState>;
}

interface CheckRun {
  name?: unknown;
  status?: unknown;
  conclusion?: unknown;
}
interface CommitStatus {
  context?: unknown;
  state?: unknown;
}

/** A check run's conclusions that count as passing; GitHub's own rule for a required check treats `skipped` and `neutral` as met. */
const PASSING_CONCLUSIONS = ['success', 'neutral', 'skipped'];

/** A failed check as the user reads it: the bare name for a plain failure, the other conclusions in words (`e2e (timed out)`). */
const failedName = (name: string, how: string): string => (how === 'failure' ? name : `${name} (${how.replace(/_/g, ' ')})`);

/**
 * Folds check runs and commit statuses into one {@link ChecksState}. A failure anywhere is `failed` at once, even with others
 * still running. A cancelled check run is not a failure (bw-nqnp, as main's CI watch already holds): it is listed apart, and
 * with nothing failed the state is `cancelled`.
 */
export function foldChecks(runs: readonly CheckRun[], statuses: readonly CommitStatus[]): ChecksState {
  const failing: string[] = [];
  const cancelled: string[] = [];
  const pending: string[] = [];
  const names: string[] = [];
  for (const r of runs) {
    const name = typeof r.name === 'string' ? r.name : 'a check run';
    if (r.status !== 'completed') {
      pending.push(name);
    } else if (typeof r.conclusion === 'string' && PASSING_CONCLUSIONS.includes(r.conclusion)) {
      names.push(name);
    } else if (r.conclusion === 'cancelled') {
      cancelled.push(name);
    } else {
      failing.push(failedName(name, typeof r.conclusion === 'string' ? r.conclusion : 'no conclusion'));
    }
  }
  for (const s of statuses) {
    const name = typeof s.context === 'string' ? s.context : 'a status';
    if (s.state === 'success') {
      names.push(name);
    } else if (s.state === 'failure' || s.state === 'error') {
      failing.push(failedName(name, s.state));
    } else {
      pending.push(name);
    }
  }
  if (failing.length > 0) {
    return { state: 'failed', failing, cancelled, pending };
  }
  if (cancelled.length > 0) {
    return { state: 'cancelled', cancelled, pending };
  }
  if (pending.length > 0) {
    return { state: 'pending', pending };
  }
  return names.length === 0 ? { state: 'none' } : { state: 'passed', names };
}

/**
 * The real {@link ChecksHost}: `gh api` for the commit's check runs and its combined status, run in `cwd` (the main
 * checkout), where `{owner}/{repo}` resolve from origin. `run` is injectable so a test needs no gh.
 */
export function ghChecksHost(cwd: () => string, run: CommandRun = runCommand): ChecksHost {
  const api = async (endpoint: string, jq: string): Promise<unknown[]> => {
    const r = await run('gh', ['api', '--paginate', endpoint, '--jq', jq], cwd());
    if (r.code !== 0) {
      throw new Error(`gh api ${endpoint} failed: ${r.stderr || r.stdout || `exit ${r.code}`}`);
    }
    try {
      return r.stdout
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l !== '')
        .map((l) => JSON.parse(l) as unknown);
    } catch {
      throw new Error(`gh api ${endpoint} printed something that is not JSON lines: ${r.stdout.slice(0, 200)}`);
    }
  };
  return {
    async read(sha) {
      const runs = (await api(`repos/{owner}/{repo}/commits/${sha}/check-runs`, '.check_runs[] | {name, status, conclusion}')) as CheckRun[];
      const statuses = (await api(`repos/{owner}/{repo}/commits/${sha}/status`, '.statuses[] | {context, state}')) as CommitStatus[];
      return foldChecks(runs, statuses);
    },
  };
}

export const DEFAULT_CHECKS_TIMEOUT_MINUTES = 30;
export const CHECKS_POLL_SECONDS = 20;

/** The staging branch one land pushes to: one per commit, so a failed land's branch never blocks the next (a plain push is never forced). */
export function stagingBranch(sha: string): string {
  return `beadweaver/staging/${sha.slice(0, 12)}`;
}

export type ChecksOutcome =
  | { ok: true; detail: string }
  /** A check failed: `reason` names each one. */
  | { ok: false; kind: 'failed'; reason: string }
  /** Nothing conclusive within the timeout: nothing is known to be wrong with the bead. */
  | { ok: false; kind: 'timeout'; reason: string }
  /** GitHub could not be read: the setup (gh, sign-in, network), not the bead. */
  | { ok: false; kind: 'unreadable'; reason: string };

export interface WaitOptions {
  timeoutMs: number;
  pollMs: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Polls `host` until the checks on `sha` pass, one fails, or `timeoutMs` passes. A failure is returned at once; it is never waited out. */
export async function waitForChecks(host: ChecksHost, sha: string, o: WaitOptions): Promise<ChecksOutcome> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = o.now ?? Date.now;
  const deadline = now() + o.timeoutMs;
  const minutes = Math.round(o.timeoutMs / 60000);
  let last: ChecksState = { state: 'none' };
  for (;;) {
    try {
      last = await host.read(sha);
    } catch (e) {
      return { ok: false, kind: 'unreadable', reason: `could not read GitHub's checks on ${sha.slice(0, 12)}: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (last.state === 'passed') {
      return { ok: true, detail: `${last.names.length} check${last.names.length === 1 ? '' : 's'} passed on ${sha.slice(0, 12)}` };
    }
    if (last.state === 'failed') {
      const also = last.cancelled.length > 0 ? ` (${last.cancelled.join(', ')} ${last.cancelled.length === 1 ? 'was' : 'were'} cancelled)` : '';
      return { ok: false, kind: 'failed', reason: `GitHub's checks failed on ${sha.slice(0, 12)}: ${last.failing.join(', ')}${also}` };
    }
    if (last.state === 'cancelled') {
      // Not a pass, so the commit is not landed; the kind stays `failed` (the bead goes back the same way), the words say what happened.
      return { ok: false, kind: 'failed', reason: `GitHub's checks did not finish on ${sha.slice(0, 12)}: ${last.cancelled.join(', ')} ${last.cancelled.length === 1 ? 'was' : 'were'} cancelled` };
    }
    if (now() + o.pollMs > deadline) {
      const waiting = last.state === 'pending' ? `still running: ${last.pending.join(', ')}` : 'none reported';
      return { ok: false, kind: 'timeout', reason: `GitHub's checks on ${sha.slice(0, 12)} did not finish within ${minutes} minutes (${waiting})` };
    }
    await sleep(o.pollMs);
  }
}

/** What `land` is given when the project requires checks: where to read them, and how long and how often to wait. */
export interface ChecksGate {
  host: ChecksHost;
  timeoutMs: number;
  pollMs: number;
}
