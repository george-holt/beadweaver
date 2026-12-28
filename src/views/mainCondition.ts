/**
 * Whether `main` is green, and what is being done when it is not (bw-dtux, docs/design/checks.md "The main row").
 * One condition, read from the run records, GitHub CI's runs and the open Red main beads, shown as the first row of the Checks view and as
 * `main red` in the status bar. Pure, no `vscode` import.
 *
 * The four words: green since a commit and for how long; checking (a run of a check on main is going); red with the
 * number of failing tests and what is being done about it; not checked since a commit (main has moved on, or nothing has run).
 */

import type { CiRun } from '../dispatch/githubCi';
import type { RunRecord } from '../dispatch/runRecord';
import { LIVE_RUN_MS } from '../dispatch/runRecord';
import { runSteps } from '../dispatch/runSteps';
import { formatDuration, kindLabel } from './backgroundRunsModel';
import { GITHUB_CI_KIND } from './githubCiModel';

/** The run sources that check main itself: scheduled checks, post-merge checks, full passes and the main baseline. */
export const MAIN_SOURCES: ReadonlySet<string> = new Set(['shadow', 'post-merge', 'interval', 'cooldown', 'cron', 'condition', 'manual', 'pass', 'baseline']);

/** One open Red main bead: the failing test it names and, once the bisect found them, the commit and bead that broke it. */
export interface RedMainBead {
  id: string;
  test: string;
  /** The bead's own status: `in_progress` means someone is fixing it. */
  status: string;
  culpritCommit?: string;
  culpritBead?: string;
  /** When the failure was last seen (`red_main_seen_at`, else the bead's creation), ISO. */
  seenAt?: string;
}

export interface MainConditionInput {
  now: number;
  /** The commit main is at (the merge queue's last landed tip); absent when it cannot be read. */
  head?: string;
  /** Every run record (`listRuns`); this picks the ones that check main. */
  records: readonly RunRecord[];
  /** The open Red main beads. */
  redMain: readonly RedMainBead[];
  /** GitHub's workflow runs as last read (`CiWatcher`), and the branch that is main; absent where there are none. */
  ci?: { runs: readonly CiRun[]; branch: string };
}

/** What GitHub CI says of one main commit, from all its workflow runs together. */
interface CiCommit {
  sha: string;
  state: 'passed' | 'failed' | 'running' | 'no-runner';
  createdMs: number;
  endedMs: number;
}

/** Main's commits CI has a verdict on or is checking, newest first. A commit whose runs were all cancelled says nothing. */
function ciCommits(ci: NonNullable<MainConditionInput['ci']>): CiCommit[] {
  const bySha = new Map<string, CiRun[]>();
  for (const r of ci.runs) {
    if (r.branch === ci.branch && r.sha !== '') {
      bySha.set(r.sha, [...(bySha.get(r.sha) ?? []), r]);
    }
  }
  const out: CiCommit[] = [];
  for (const [sha, runs] of bySha) {
    // bw-fkms: a run GitHub had no runner for is no failure, and keeps the commit from being passed.
    const state = runs.some((r) => r.state === 'failed' && !r.noRunner)
      ? 'failed'
      : runs.some((r) => r.state === 'running' || r.state === 'waiting')
        ? 'running'
        : runs.some((r) => r.noRunner)
          ? 'no-runner'
          : runs.some((r) => r.state === 'passed')
            ? 'passed'
            : undefined;
    if (state) {
      out.push({
        sha,
        state,
        createdMs: Math.max(...runs.map((r) => Date.parse(r.createdAt))),
        endedMs: Math.max(...runs.map((r) => Date.parse(r.updatedAt ?? r.createdAt))),
      });
    }
  }
  return out.sort((a, b) => b.createdMs - a.createdMs);
}

export type MainCondition =
  | { state: 'green'; commit?: string; forMs: number }
  | { state: 'checking'; check: string; stepWords?: string }
  /** `newestAgoMs` only when nothing but Red main beads makes it red (bw-ghwn): how old their newest failure is. */
  | { state: 'red'; tests: RedMainBead[]; response: string; failedCheck?: string; newestAgoMs?: number }
  | { state: 'unchecked'; lastCommit?: string; noRunnerOn?: string };

const same = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);
const short = (sha: string): string => sha.slice(0, 7);
const startOf = (r: RunRecord): number => Date.parse(r.startedAt);
const endOf = (r: RunRecord): number => (r.endedAt ? Date.parse(r.endedAt) : startOf(r));
const isLive = (r: RunRecord, now: number): boolean => r.state === 'running' && now - startOf(r) < LIVE_RUN_MS;

/** "step 3 of 6" for the run's current step, else undefined. */
function stepOf(r: RunRecord, now: number): string | undefined {
  const steps = runSteps(r, now);
  const current = steps.find((s) => s.state === 'running') ?? steps.find((s) => s.state === 'waiting');
  return current ? `step ${current.n} of ${steps.length}` : undefined;
}

export function redMainBeadsOf(issues: ReadonlyArray<{ id: string; status: string; createdAt?: string; metadata?: Record<string, unknown> }>): RedMainBead[] {
  const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
  return issues
    .filter((i) => i.status !== 'closed' && text(i.metadata?.red_main_test) !== undefined)
    .map((i) => {
      const culpritCommit = text(i.metadata?.culprit_commit);
      const culpritBead = text(i.metadata?.culprit_bead);
      const seenAt = text(i.metadata?.red_main_seen_at) ?? i.createdAt;
      return { id: i.id, test: text(i.metadata?.red_main_test)!, status: i.status, ...(culpritCommit ? { culpritCommit } : {}), ...(culpritBead ? { culpritBead } : {}), ...(seenAt ? { seenAt } : {}) };
    });
}

export function mainCondition(input: MainConditionInput): MainCondition {
  const { now, head } = input;
  const mainRuns = input.records.filter((r) => MAIN_SOURCES.has(r.source));
  const finished = mainRuns.filter((r) => r.state === 'passed' || r.state === 'failed').sort((a, b) => endOf(a) - endOf(b));
  const last = finished[finished.length - 1];
  const search = input.records.filter((r) => r.source === 'culprit' && isLive(r, now)).sort((a, b) => startOf(b) - startOf(a))[0];
  const live = mainRuns.filter((r) => isLive(r, now)).sort((a, b) => startOf(b) - startOf(a))[0];

  const lastFailedHere = last?.state === 'failed' && (!head || !last.commit || same(head, last.commit));
  const commits = input.ci ? ciCommits(input.ci) : [];
  const atHead = head ? commits.findIndex((c) => same(head, c.sha)) : -1;
  const ciHead = atHead >= 0 ? commits[atHead] : undefined;
  if (input.redMain.length > 0 || lastFailedHere || ciHead?.state === 'failed') {
    const fixing = input.redMain.find((b) => b.status === 'in_progress');
    const response = search
      ? `finding the culprit${stepOf(search, now) ? ` (${stepOf(search, now)})` : ''}`
      : fixing
        ? `${fixing.id} is fixing it`
        : 'no bead is fixing it yet';
    const failedCheck = lastFailedHere && last ? kindLabel(last.source) : ciHead?.state === 'failed' ? GITHUB_CI_KIND : last && kindLabel(last.source);
    const seen = input.redMain.map((b) => Date.parse(b.seenAt ?? '')).filter(Number.isFinite);
    const beadsOnly = !lastFailedHere && ciHead?.state !== 'failed' && seen.length > 0;
    return {
      state: 'red',
      tests: [...input.redMain],
      response,
      ...(input.redMain.length === 0 && failedCheck ? { failedCheck } : {}),
      ...(beadsOnly ? { newestAgoMs: Math.max(0, now - Math.max(...seen)) } : {}),
    };
  }
  if (live) {
    const words = stepOf(live, now);
    return { state: 'checking', check: kindLabel(live.source), ...(words ? { stepWords: words } : {}) };
  }
  if (ciHead?.state === 'running') {
    return { state: 'checking', check: GITHUB_CI_KIND };
  }
  // CI vouches for main's head and no check on this machine covered it: the streak is CI's own, back to the last failure.
  const coveredHere = !!(head && last?.commit && same(head, last.commit));
  if (ciHead?.state === 'passed' && !coveredHere) {
    const failedHereAt = last?.state === 'failed' ? endOf(last) : -Infinity;
    let first = ciHead;
    for (const c of commits.slice(atHead + 1)) {
      if (c.state === 'failed' || c.endedMs <= failedHereAt) {
        break;
      }
      if (c.state === 'passed') {
        first = c;
      }
    }
    return { state: 'green', commit: first.sha, forMs: Math.max(0, now - first.endedMs) };
  }
  if (ciHead?.state === 'no-runner' && !coveredHere) {
    return { state: 'unchecked', noRunnerOn: ciHead.sha };
  }
  if (!last) {
    return { state: 'unchecked' };
  }
  if (head && last.commit && !same(head, last.commit)) {
    return { state: 'unchecked', lastCommit: last.commit };
  }
  // Green: the streak of passes since the last failure; it began at the first of them.
  let from = finished.length - 1;
  while (from > 0 && finished[from - 1].state === 'passed') {
    from--;
  }
  const first = finished[from];
  return { state: 'green', ...(first.commit ? { commit: first.commit } : {}), forMs: Math.max(0, now - endOf(first)) };
}

/** The first row's label: always `main`. */
export const MAIN_LABEL = 'main';

/** The first row's words, e.g. `green since a1b2c3d · 3h`. State is always in the text, never in the icon or colour alone. */
export function mainDescription(c: MainCondition): string {
  switch (c.state) {
    case 'green':
      return `green${c.commit ? ` since ${short(c.commit)}` : ''} · ${formatDuration(c.forMs)}`;
    case 'checking':
      return `checking · ${c.check}${c.stepWords ? ` ${c.stepWords}` : ''}`;
    case 'red': {
      const n = c.tests.length;
      const what = n > 0 ? `${n} test${n === 1 ? '' : 's'}` : `${c.failedCheck ?? 'a check'} failed`;
      return `red · ${what} · ${c.response}${c.newestAgoMs !== undefined ? ` · newest failure ${formatDuration(c.newestAgoMs)} ago` : ''}`;
    }
    case 'unchecked':
      if (c.noRunnerOn) {
        return `no runner · GitHub CI did not check ${short(c.noRunnerOn)}`;
      }
      return c.lastCommit ? `not checked since ${short(c.lastCommit)}` : 'not checked yet';
  }
}

/** A failing test's child row: its Red main bead and the bead that broke it. */
export function redTestDescription(t: RedMainBead): string {
  const culprit = t.culpritBead ? `culprit ${t.culpritBead}` : t.culpritCommit ? `culprit commit ${short(t.culpritCommit)}` : 'culprit not found yet';
  return `Red main bead ${t.id} · ${culprit}`;
}
