/**
 * Reorder writes stack rank only (bw-kkqa.1, docs/design/conventions.md "Stack rank"): a drag or an
 * Alt+Up/Down move of an epic among epics, or of a bead among the beads of its epic, names where the
 * item now sits as the item directly above it (`before`) and/or directly below it (`after`), and the
 * host rewrites that one item's `stack_rank` between them. It never writes bd priority; this replaces
 * the band-boundary snap of bw-1wr.8 / bw-bhmc.6. Pure and total: no DOM, no `vscode`. The page computes
 * the neighbours with `dropNeighbours` / `keyNeighbours`; the host computes the write with `planMove`.
 */

import { isStackRank, rankBetween } from './stackRank';

/** Where a moved item now sits: below `before`, else above `after`. Both absent = the only item in its list. */
export interface Neighbours {
  before?: string;
  after?: string;
}

/** One sibling in display order; `rank` absent = unranked. */
export interface Slot {
  id: string;
  rank?: string;
}

export interface RankWrite {
  id: string;
  rank: string;
}

export type MovePlan = { ok: true; writes: RankWrite[] } | { ok: false; message: string };

/**
 * The rank writes that move `id` to sit directly below `before` (or, with no `before`, directly above
 * `after`) among `siblings`, which are in display order. Ordinarily exactly one write: `id`'s own rank,
 * strictly between its new neighbours' (they are not touched). When the item it must sit below is
 * unranked, that item and each unranked sibling above it are first seeded with ranks (unranked items
 * sort after ranked ones, so nothing else is possible). A move that leaves the order as it is writes nothing.
 */
export function planMove(siblings: readonly Slot[], id: string, before?: string, after?: string): MovePlan {
  const at = siblings.findIndex((s) => s.id === id);
  if (at < 0) {
    return { ok: false, message: `${id} is not in its list` };
  }
  const rest = siblings.filter((s) => s.id !== id);
  const index = (name: string | undefined): number => (name === undefined ? -2 : rest.findIndex((s) => s.id === name));
  const b = index(before);
  const a = index(after);
  if (b === -1 || a === -1) {
    return { ok: false, message: `${b === -1 ? before : after} is not a neighbour of ${id}` };
  }
  if (b >= 0 && a >= 0 && b >= a) {
    return { ok: false, message: `${before} is not above ${after}` };
  }
  let lower: number;
  if (b >= 0) {
    lower = b;
  } else if (a >= 0) {
    lower = a - 1;
  } else if (rest.length === 0) {
    lower = -1;
  } else {
    return { ok: false, message: `${id} was given no neighbour` };
  }
  if (lower + 1 === at) {
    return { ok: true, writes: [] };
  }

  const writes: RankWrite[] = [];
  const ranks = rest.map((s) => (isStackRank(s.rank) ? s.rank : undefined));
  if (lower >= 0 && ranks[lower] === undefined) {
    // Unranked sorts after ranked: seed from the first unranked sibling through `lower`, in display order.
    const firstUnranked = ranks.findIndex((r) => r === undefined);
    let last = ranks.reduce<string | undefined>((hi, r) => (r !== undefined && (hi === undefined || r > hi) ? r : hi), undefined);
    for (let n = firstUnranked; n <= lower; n++) {
      if (ranks[n] === undefined) {
        last = rankBetween(last, undefined);
        ranks[n] = last;
        writes.push({ id: rest[n].id, rank: last });
      }
    }
  }
  const lowRank = lower >= 0 ? ranks[lower] : undefined;
  const highRank = ranks[lower + 1];
  try {
    writes.push({ id, rank: rankBetween(lowRank, highRank) });
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  return { ok: true, writes };
}

export interface Rect {
  top: number;
  bottom: number;
}

export interface RowRect extends Rect {
  id: string;
}

/**
 * The neighbours for a drop at `pointerY` over `rows` (the visible rows of one list, top to bottom,
 * the dragged one included): the row's midpoint decides above or below it. The dragged row is skipped.
 */
export function dropNeighbours(pointerY: number, rows: readonly RowRect[], movedId: string): Neighbours {
  const others = rows.filter((r) => r.id !== movedId);
  let before: string | undefined;
  for (const r of others) {
    if (pointerY < (r.top + r.bottom) / 2) {
      return before !== undefined ? { before, after: r.id } : { after: r.id };
    }
    before = r.id;
  }
  return before !== undefined ? { before } : {};
}

/**
 * Alt+Up/Down on a focused handle: `order` is the visible list's ids, top to bottom. `undefined` when
 * the key is not Alt+Up/Down, `id` is not in the list, or the move would leave it.
 */
export function keyNeighbours(key: string, altKey: boolean, order: readonly string[], id: string): Neighbours | undefined {
  if (!altKey || (key !== 'ArrowUp' && key !== 'ArrowDown')) {
    return undefined;
  }
  return moveNeighbours(key === 'ArrowUp' ? 'up' : 'down', order, id);
}

/**
 * One place up or down: Move Epic Up / Move Epic Down, and the Alt+Up/Down above (bw-jxpx). `order` is the list's ids,
 * top to bottom; `id` ends directly above its upper neighbour (`after`) or directly below its lower one (`before`).
 * `undefined` when `id` is not in the list or is already at that end.
 */
export function moveNeighbours(direction: 'up' | 'down', order: readonly string[], id: string): Neighbours | undefined {
  const n = order.indexOf(id);
  if (n < 0) {
    return undefined;
  }
  if (direction === 'up') {
    return n === 0 ? undefined : { after: order[n - 1] };
  }
  return n === order.length - 1 ? undefined : { before: order[n + 1] };
}
