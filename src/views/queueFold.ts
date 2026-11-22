/**
 * The queue fold (bw-szyr.5, docs/design/dispatch-views.md "Working reads as a conveyor belt"): the one function the
 * sidebar's Working group and the Dispatch panel's queue list both read, so they never disagree on which queued beads
 * are folded and which are shown. No `vscode` import, so it is unit-tested without a host.
 *
 * Start order: the queued bead that has waited longest starts first (the wait queue's own order, `waitQueue.ts`: oldest
 * sling first), ties by id. The conveyor reads top to bottom, lower meaning further along, so the display order is the
 * reverse of the start order: the furthest-from-starting bead at the top, the next starter lowest.
 */

import { DispatchItem, waitingFor } from '../dispatch/model/dispatch';

/** How many queued beads stay as their own rows, directly above the first running row; the rest fold by epic. */
export const QUEUE_NEXT_SHOWN = 3;

/** The id prefix of a fold row, so a tree row's id never collides with a bead's. */
export const FOLD_ROW_PREFIX = 'fold:';

/** The epic key a bead with no epic folds under. */
export const NO_EPIC_KEY = 'none';

type Queued = Pick<DispatchItem, 'id' | 'epicId' | 'queuedAgeMs'>;

/** The queued beads in start order: longest-waiting first, ties by id. */
export function queueStartOrder<T extends Queued>(queued: readonly T[]): T[] {
  return [...queued].sort((a, b) => (b.queuedAgeMs ?? 0) - (a.queuedAgeMs ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** One epic's folded queued beads: one plain leaf row, "bw-jmuy: 9 more queued". */
export interface QueueFoldRow {
  /** `undefined` for beads with no epic. */
  epicId: string | undefined;
  count: number;
  /** In start order. */
  ids: string[];
}

export interface QueueFold<T extends Queued> {
  /** Everything queued, in start order (the next starter first). */
  startOrder: T[];
  /** Folded per epic; the epic whose beads start soonest is last (lowest), like the beads themselves. */
  folds: QueueFoldRow[];
  /** The beads that keep their own rows, in display order: the next starter last. */
  shown: T[];
}

/** The fold: with `QUEUE_NEXT_SHOWN` or fewer queued, nothing folds; otherwise all but the next few fold by epic. */
export function foldQueue<T extends Queued>(queued: readonly T[], nextShown: number = QUEUE_NEXT_SHOWN): QueueFold<T> {
  const startOrder = queueStartOrder(queued);
  const keep = startOrder.length > nextShown ? startOrder.slice(0, nextShown) : startOrder;
  const folded = startOrder.slice(keep.length);
  const byEpic = new Map<string, QueueFoldRow>();
  for (const q of folded) {
    const key = q.epicId ?? NO_EPIC_KEY;
    const row = byEpic.get(key) ?? { epicId: q.epicId, count: 0, ids: [] };
    row.count++;
    row.ids.push(q.id);
    byEpic.set(key, row);
  }
  // `byEpic` is in first-seen order, which is start order: reversed, the soonest-starting epic is lowest.
  return { startOrder, folds: [...byEpic.values()].reverse(), shown: [...keep].reverse() };
}

export const foldRowId = (epicId: string | undefined): string => `${FOLD_ROW_PREFIX}${epicId ?? NO_EPIC_KEY}`;

/** "bw-jmuy: 9 more queued"; beads with no epic read "No epic: 9 more queued". */
export const foldRowLabel = (row: QueueFoldRow): string => `${row.epicId ?? 'No epic'}: ${row.count} more queued`;

/** One queued bead in the panel's queue list. */
export interface QueueListRow {
  id: string;
  title: string;
  /** 1 = starts first. */
  startPosition: number;
  /** What it waits for ("a session slot", "bw-x to land", ...), as the tree's own rows word it. */
  waitReason: string;
  /** True when the sidebar folds this bead into its epic's row. */
  folded: boolean;
}

/** One epic's queued beads in the panel. */
export interface QueueListGroup {
  epicId: string | undefined;
  epicTitle?: string;
  rows: QueueListRow[];
}

export interface QueueList {
  total: number;
  /** Top to bottom like the sidebar: the group that starts last first, the next starter's group lowest; rows likewise. */
  groups: QueueListGroup[];
}

/**
 * The panel's queue list: every queued bead, grouped by epic, laid out like the conveyor (the next starter at the
 * bottom, where the page opens scrolled to), each with its wait reason and whether the sidebar folds it. `folded` is
 * read from `foldQueue`, the same call the sidebar makes.
 */
export function queueList(items: readonly DispatchItem[], epicTitles: ReadonlyMap<string, string>): QueueList {
  const queued = items.filter((i) => i.state === 'queued');
  const { startOrder, folds } = foldQueue(queued);
  const foldedIds = new Set(folds.flatMap((f) => f.ids));
  const groups = new Map<string, QueueListGroup>();
  // Walk the start order from the furthest bead to the next starter: a group is created where its last starter sits,
  // so the group holding the next starter ends up lowest.
  const position = new Map(startOrder.map((q, n) => [q.id, n + 1]));
  for (const q of [...startOrder].reverse()) {
    const key = q.epicId ?? NO_EPIC_KEY;
    const group = groups.get(key) ?? { epicId: q.epicId, ...(q.epicId !== undefined && epicTitles.has(q.epicId) ? { epicTitle: epicTitles.get(q.epicId)! } : {}), rows: [] };
    group.rows.push({ id: q.id, title: q.title, startPosition: position.get(q.id)!, waitReason: waitingFor(q) ?? 'a session slot', folded: foldedIds.has(q.id) });
    groups.set(key, group);
  }
  // A group moves to the bottom each time one of its beads is met in the walk above: sort by its soonest starter, latest first.
  const soonest = (g: QueueListGroup): number => Math.min(...g.rows.map((r) => r.startPosition));
  return { total: startOrder.length, groups: [...groups.values()].sort((a, b) => soonest(b) - soonest(a)) };
}
