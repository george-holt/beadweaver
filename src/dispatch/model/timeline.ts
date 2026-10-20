/**
 * The bead progress timeline (docs/design/progress.md): one pure function from a bead's `phase`/
 * `step` events plus its joined test runs to an ordered list of entries and the one still open
 * ("current"). No I/O and no clock — `timelineOf` only ever looks at timestamps already on the
 * events and runs it is given, so it is unit-tested without a clock or a store.
 */

import { BeadEvent, StoredEvent } from '../events';

export type TimelineEntryKind = 'phase' | 'step' | 'test-run';
export type TimelineSource = 'reported' | 'observed';

export interface TimelineEntry {
  kind: TimelineEntryKind;
  label: string;
  ac?: number;
  behavior?: number;
  startedAt: string;
  /** To the next entry's start for a `reported` entry, or the step/run's own end; undefined while open. */
  durationMs?: number;
  source: TimelineSource;
  outcome?: string;
  /** A closed step's own `ended` detail (e.g. mergeQueue's push-race "attempt N of M"); never set on an open entry. */
  detail?: string;
  /** Set only on the still-open `current` entry (bw-ajwn.7): the attempt this one is, and the cap, read off the
   * most recent earlier same-named step's "attempt N of M" detail -- the merge queue's own push-race wording, the
   * only step that emits it today. Undefined for a step's first attempt, or one with no such predecessor. */
  retry?: { attempt: number; cap: number };
}

/**
 * One line of the shared test-run log (`scripts/test-log.js`'s `runs.jsonl`), joined in as an
 * observed entry. Only the fields `timelineOf` needs; the full shape (bw-ajwn.4) carries more.
 */
export interface TestRunRecord {
  /** ISO timestamp the run finished (the log appends on completion). */
  at: string;
  durationMs: number;
  tier: string;
  passed: number;
  failed: number;
  skipped: number;
}

export interface Timeline {
  entries: TimelineEntry[];
  /** The entry still open (no `durationMs` yet), if any; the most recently started one when more than one is open. */
  current?: TimelineEntry;
}

function phaseLabel(e: BeadEvent & { kind: 'phase' }): string {
  return e.name ? `${e.phase}: ${e.name}` : e.phase;
}

type StepEvent = StoredEvent & { kind: 'step' };

/** Pairs `step` events of the same name FIFO: the earliest unmatched `started` closes on the next `ended`. An `ended` with nothing open, or a `started` left unmatched, yields one entry each (the latter open). */
function stepEntries(events: StoredEvent[]): TimelineEntry[] {
  const open = new Map<string, StepEvent[]>();
  const entries: TimelineEntry[] = [];
  for (const e of events) {
    if (e.kind !== 'step') continue;
    if (e.edge === 'started') {
      const q = open.get(e.step) ?? [];
      q.push(e);
      open.set(e.step, q);
      continue;
    }
    const q = open.get(e.step);
    const started = q?.shift();
    if (!started) continue; // an `ended` with no matching `started`: nothing to anchor a start on.
    entries.push({
      kind: 'step',
      label: e.step,
      startedAt: started.at,
      durationMs: Date.parse(e.at) - Date.parse(started.at),
      source: 'observed',
      outcome: e.outcome,
      ...(e.detail !== undefined ? { detail: e.detail } : {}),
    });
  }
  for (const q of open.values()) {
    for (const started of q) {
      entries.push({ kind: 'step', label: started.step, startedAt: started.at, source: 'observed' });
    }
  }
  return entries;
}

function testRunEntries(testRuns: TestRunRecord[]): TimelineEntry[] {
  return testRuns.map((r) => ({
    kind: 'test-run',
    label: r.tier,
    startedAt: new Date(Date.parse(r.at) - r.durationMs).toISOString(),
    durationMs: r.durationMs,
    source: 'observed',
    outcome: r.failed > 0 ? 'failed' : 'passed',
  }));
}

export function timelineOf(events: StoredEvent[], testRuns: TestRunRecord[] = []): Timeline {
  const phases: TimelineEntry[] = events
    .filter((e): e is StoredEvent & { kind: 'phase' } => e.kind === 'phase')
    .map((e) => ({ kind: 'phase', label: phaseLabel(e), ac: e.ac, behavior: e.behavior, startedAt: e.at, source: 'reported' }));

  const entries = [...phases, ...stepEntries(events), ...testRunEntries(testRuns)].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.source !== 'reported' || entry.durationMs !== undefined) continue;
    const next = entries[i + 1];
    if (next) entry.durationMs = Date.parse(next.startedAt) - Date.parse(entry.startedAt);
  }

  const openEntries = entries.filter((e) => e.durationMs === undefined);
  const current = openEntries.length ? openEntries.reduce((a, b) => (Date.parse(b.startedAt) > Date.parse(a.startedAt) ? b : a)) : undefined;
  if (current?.kind === 'step') {
    const retry = retryOf(entries, current);
    if (retry) current.retry = retry;
  }

  return { entries, current };
}

const RETRY_DETAIL = /^attempt (\d+) of (\d+)$/;

/** The open `current` step's own retry context (bw-ajwn.7): the most recent earlier step of the same name whose
 * `detail` reads "attempt N of M" (the merge queue's push-race wording) means `current` is that step's next
 * attempt, so it is shown as attempt N+1 of the same cap M. Undefined for a step's first attempt. */
function retryOf(entries: TimelineEntry[], current: TimelineEntry): { attempt: number; cap: number } | undefined {
  const earlier = entries.filter((e) => e !== current && e.kind === 'step' && e.label === current.label && Date.parse(e.startedAt) < Date.parse(current.startedAt));
  const last = earlier.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)).pop();
  const m = last?.detail ? RETRY_DETAIL.exec(last.detail) : null;
  return m ? { attempt: Number(m[1]) + 1, cap: Number(m[2]) } : undefined;
}
