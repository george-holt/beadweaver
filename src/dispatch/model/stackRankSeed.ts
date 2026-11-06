/**
 * Seeding and re-sorting the stack rank (bw-kkqa.2, docs/design/dispatch-views.md 4.8 "Sort by score"). An unranked
 * epic or bead is shown at its priority-then-score position among the ranked ones; it keeps no stored rank until the
 * human moves it (then it is seeded, `seedWrites`) or asks for Sort by score (`sortWrites`, which rewrites a whole
 * scope). A ranked item is never moved automatically: the ranked ones keep their order and their places. Pure: no
 * `vscode`, no I/O.
 */

import { isStackRank, rankBetween } from './stackRank';

/** One sibling to place: its stored rank (absent = unranked), bd priority (0 is first), WSJF score (higher is first). */
export interface SeedItem {
  id: string;
  rank?: string;
  priority: number;
  score: number;
  /** Tie-break after score, ascending (an ISO timestamp, or `ageTie`); then `id`. */
  tie?: string;
}

/** Priority ascending, then score descending, then `tie` ascending, then id: the order Sort by score writes. */
export function comparePriorityScore(a: SeedItem, b: SeedItem): number {
  return a.priority - b.priority || b.score - a.score || (a.tie ?? '').localeCompare(b.tie ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const rankOf = (i: SeedItem): string | undefined => (isStackRank(i.rank) ? i.rank : undefined);

/**
 * Display order: the ranked items by rank, with each unranked item inserted before the first ranked item it precedes
 * in priority-then-score order (else after the last). Unranked items landing in the same gap stay in that order.
 */
export function seededOrder(items: readonly SeedItem[]): SeedItem[] {
  const ranked = items.filter((i) => rankOf(i) !== undefined).sort((a, b) => (rankOf(a)! < rankOf(b)! ? -1 : rankOf(a)! > rankOf(b)! ? 1 : comparePriorityScore(a, b)));
  const unranked = items.filter((i) => rankOf(i) === undefined).sort(comparePriorityScore);
  const out: SeedItem[] = [];
  let u = 0;
  for (const r of ranked) {
    while (u < unranked.length && comparePriorityScore(unranked[u], r) < 0) {
      out.push(unranked[u++]);
    }
    out.push(r);
  }
  return out.concat(unranked.slice(u));
}

export interface SeedWrite {
  id: string;
  rank: string;
}

/**
 * The ranks that pin `ordered` (a `seededOrder`) in place: each unranked item gets a rank strictly between its
 * nearest ranked neighbours (and above the previous seeded one), so the stored ranks alone reproduce the order.
 * Ranked items are never written.
 */
export function seedWrites(ordered: readonly SeedItem[]): SeedWrite[] {
  const writes: SeedWrite[] = [];
  let prev: string | undefined;
  for (let n = 0; n < ordered.length; n++) {
    const own = rankOf(ordered[n]);
    if (own !== undefined) {
      prev = own;
      continue;
    }
    const next = ordered.slice(n + 1).map(rankOf).find((r) => r !== undefined);
    prev = rankBetween(prev, next);
    writes.push({ id: ordered[n].id, rank: prev });
  }
  return writes;
}

/** Sort by score: fresh ranks, ascending, for every item in `scope` in priority-then-score order, whatever it held before. */
export function sortWrites(scope: readonly SeedItem[]): SeedWrite[] {
  let prev: string | undefined;
  return [...scope].sort(comparePriorityScore).map((i) => {
    prev = rankBetween(prev, undefined);
    return { id: i.id, rank: prev };
  });
}

/** A `tie` that puts older beads first and a bead of unknown age last (the queue's old tie-break, bw-jztx.5). */
export function ageTie(ageDays: number | undefined): string {
  return ageDays === undefined ? 'z' : String(Math.max(0, 1e7 - Math.round(ageDays * 1000))).padStart(10, '0');
}
