/**
 * The landed (closed-recently) model for the Dispatch panel's Now tab (bw-vkgh epic): one pure
 * function from a snapshot of beads (open and closed, dependencies intact) to the beads closed
 * within a window and what each unblocked. No I/O and no clock -- `now` is given, so it is
 * unit-tested without a clock or a store.
 */

import { Issue } from '../../backend/types';

/** Dependency types that gate readiness the way `blocks` does (`SnapshotFileReader.ready`'s own `directTargets`). */
const BLOCKING_TYPES: ReadonlySet<string> = new Set(['blocks', 'conditional-blocks']);

export const DEFAULT_LANDED_WINDOW_MS = 4 * 60 * 60 * 1000;

export interface LandedBead {
  id: string;
  title: string;
  /** From the snapshot's own `closedAt`, never the clock at read. */
  closedAt: string;
  /** Minute-granular age at `now`: "now" under a minute, else "Nm" or "Nh Nm". */
  age: string;
  /** Direct dependents whose last open blocker was this bead, now ready. */
  unblocked: string[];
}

/** AC3: under a minute reads "now"; otherwise minutes alone under an hour, else hours and minutes. */
export function formatLandedAge(ms: number): string {
  if (ms < 60_000) {
    return 'now';
  }
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes}m` : `${hours}h ${minutes % 60}m`;
}

/**
 * Beads closed within `windowMs` of `now` (default 4h), newest first, each with who it unblocked:
 * a direct `blocks`/`conditional-blocks` dependent, open and not an epic/decision, every one of
 * whose own blockers of those types is closed, and whose closed blocker with the latest
 * `closedAt` is this one -- the blocker that actually made it ready, not merely one of several
 * that happened to close earlier. Parent-chain gating and `waits-for` fan-out are the ready
 * query's own concern (`SnapshotFileReader.ready`), not this model's.
 */
export function landedBeads(issues: readonly Issue[], now: number, windowMs: number = DEFAULT_LANDED_WINDOW_MS): LandedBead[] {
  const byId = new Map(issues.map((i) => [i.id, i]));

  const unblockedBy = new Map<string, string[]>();
  for (const dependent of issues) {
    if (dependent.status !== 'open' || dependent.issueType === 'epic' || dependent.issueType === 'decision') {
      continue;
    }
    const blockerIds = dependent.dependencies.filter((d) => BLOCKING_TYPES.has(d.type)).map((d) => d.dependsOnId);
    if (blockerIds.length === 0) {
      continue;
    }
    const blockers = blockerIds.map((id) => byId.get(id));
    if (blockers.some((b) => b === undefined || b.status !== 'closed' || b.closedAt === undefined)) {
      continue; // still blocked, or a blocker this snapshot cannot vouch for.
    }
    const last = blockers.reduce((a, b) => (Date.parse(b!.closedAt!) > Date.parse(a!.closedAt!) ? b : a))!;
    unblockedBy.set(last.id, [...(unblockedBy.get(last.id) ?? []), dependent.id]);
  }

  return issues
    .filter((i): i is Issue & { closedAt: string } => i.status === 'closed' && i.closedAt !== undefined && now - Date.parse(i.closedAt) <= windowMs)
    .map((i) => ({
      id: i.id,
      title: i.title,
      closedAt: i.closedAt,
      age: formatLandedAge(now - Date.parse(i.closedAt)),
      unblocked: (unblockedBy.get(i.id) ?? []).sort(),
    }))
    .sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt));
}
