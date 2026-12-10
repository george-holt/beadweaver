/**
 * Whether `main` is green, and what is being done when it is not (bw-dtux, docs/design/checks.md "The main row").
 * One condition, read from the run records and the open Red main beads, shown as the first row of the Checks view and as
 * `main red` in the status bar. Pure, no `vscode` import.
 *
 * The four words: green since a commit and for how long; checking (a run of a check on main is going); red with the
 * number of failing tests and what is being done about it; not checked since a commit (main has moved on, or nothing has run).
 */

import type { RunRecord } from '../dispatch/runRecord';
import { LIVE_RUN_MS } from '../dispatch/runRecord';
import { runSteps } from '../dispatch/runSteps';
import { formatDuration, kindLabel } from './backgroundRunsModel';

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
}

export interface MainConditionInput {
  now: number;
  /** The commit main is at (the merge queue's last landed tip); absent when it cannot be read. */
  head?: string;
  /** Every run record (`listRuns`); this picks the ones that check main. */
  records: readonly RunRecord[];
  /** The open Red main beads. */
  redMain: readonly RedMainBead[];
}

export type MainCondition =
  | { state: 'green'; commit?: string; forMs: number }
  | { state: 'checking'; check: string; stepWords?: string }
  | { state: 'red'; tests: RedMainBead[]; response: string; failedCheck?: string }
  | { state: 'unchecked'; lastCommit?: string };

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

export function redMainBeadsOf(issues: ReadonlyArray<{ id: string; status: string; metadata?: Record<string, unknown> }>): RedMainBead[] {
  const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
  return issues
    .filter((i) => i.status !== 'closed' && text(i.metadata?.red_main_test) !== undefined)
    .map((i) => {
      const culpritCommit = text(i.metadata?.culprit_commit);
      const culpritBead = text(i.metadata?.culprit_bead);
      return { id: i.id, test: text(i.metadata?.red_main_test)!, status: i.status, ...(culpritCommit ? { culpritCommit } : {}), ...(culpritBead ? { culpritBead } : {}) };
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
  if (input.redMain.length > 0 || lastFailedHere) {
    const fixing = input.redMain.find((b) => b.status === 'in_progress');
    const response = search
      ? `finding the culprit${stepOf(search, now) ? ` (${stepOf(search, now)})` : ''}`
      : fixing
        ? `${fixing.id} is fixing it`
        : 'no bead is fixing it yet';
    return { state: 'red', tests: [...input.redMain], response, ...(input.redMain.length === 0 && last ? { failedCheck: kindLabel(last.source) } : {}) };
  }
  if (live) {
    const words = stepOf(live, now);
    return { state: 'checking', check: kindLabel(live.source), ...(words ? { stepWords: words } : {}) };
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
      return `red · ${what} · ${c.response}`;
    }
    case 'unchecked':
      return c.lastCommit ? `not checked since ${short(c.lastCommit)}` : 'not checked yet';
  }
}

/** A failing test's child row: its Red main bead and the bead that broke it. */
export function redTestDescription(t: RedMainBead): string {
  const culprit = t.culpritBead ? `culprit ${t.culpritBead}` : t.culpritCommit ? `culprit commit ${short(t.culpritCommit)}` : 'culprit not found yet';
  return `Red main bead ${t.id} · ${culprit}`;
}
