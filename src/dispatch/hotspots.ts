/**
 * Hot files (bw-yjdk.7): the files that keep producing rebase conflicts. A footprint overlap between two
 * beads only counts when it falls on a hot file, so a broad declared glob (`src/dispatch`) does not
 * serialize everything. Pure: the caller supplies the events (`eventsFromComments`) and the clock.
 */

import type { StoredEvent } from './events';

/** A file is hot at this many `conflict` events inside the window. */
export const HOT_THRESHOLD = 2;

/** How far back conflict events count, in days. */
export const HOT_WINDOW_DAYS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Returned when there are no conflict events at all: nothing is known, so any overlap counts. */
export const ANY_OVERLAP = 'any-overlap' as const;

export type Hotspots = ReadonlySet<string> | typeof ANY_OVERLAP;

/**
 * The files with `HOT_THRESHOLD` or more `conflict` events in the `HOT_WINDOW_DAYS` days up to `now`
 * (ms since epoch); an event exactly `HOT_WINDOW_DAYS` old still counts, a later `now` or older event does not.
 * With no `conflict` events in `events` at all, `ANY_OVERLAP`; conflict events that exist but leave no file
 * hot give an empty set (no overlap counts).
 */
export function hotspots(events: readonly StoredEvent[], now: number): Hotspots {
  const conflicts = events.filter((e): e is Extract<StoredEvent, { kind: 'conflict' }> => e.kind === 'conflict');
  if (conflicts.length === 0) {
    return ANY_OVERLAP;
  }
  const since = now - HOT_WINDOW_DAYS * DAY_MS;
  const counts = new Map<string, number>();
  for (const e of conflicts) {
    const at = Date.parse(e.at);
    if (Number.isNaN(at) || at < since || at > now) {
      continue;
    }
    for (const file of new Set(e.files)) {
      counts.set(file, (counts.get(file) ?? 0) + 1);
    }
  }
  return new Set([...counts].filter(([, n]) => n >= HOT_THRESHOLD).map(([file]) => file));
}

/** Whether an overlap on `files` counts under `hot`: any file hot, or every overlap when nothing is known. */
export function overlapCounts(files: readonly string[], hot: Hotspots): boolean {
  return hot === ANY_OVERLAP ? files.length > 0 : files.some((f) => hot.has(f));
}
