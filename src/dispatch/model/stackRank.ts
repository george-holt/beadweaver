/**
 * Stack rank (bw-aggm, docs/design/conventions.md "Stack rank"): the stored order of epics among epics and of
 * beads within their epic. A rank is a lowercase string read as a base-26 fraction (a=0 ... z=25), compared
 * lexicographically, never ending in `a`; there is always a rank strictly between any two, so moving one item
 * between two neighbours rewrites only that item (the neighbours' ranks are untouched). Pure: no `vscode`, no I/O.
 * Ported from the midpoint step of the fractional-indexing scheme, over this one alphabet.
 */

const DIGITS = 'abcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

/** Whether `rank` is a well-formed stack rank: one or more a-z, not ending in `a`. */
export function isStackRank(rank: unknown): rank is string {
  return typeof rank === 'string' && /^[a-z]*[b-z]$/.test(rank);
}

/** The well-formed stack rank in a bead's metadata value, or `undefined` (absent or malformed counts as unranked). */
export function stackRankOf(raw: unknown): string | undefined {
  return isStackRank(raw) ? raw : undefined;
}

/** Ranked before unranked; two ranked by rank; two unranked tie (the caller falls back to today's order). */
export function compareStackRank(a: string | undefined, b: string | undefined): number {
  if (a === undefined || b === undefined) {
    return a === b ? 0 : a === undefined ? 1 : -1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function midpoint(a: string, b: string | undefined): string {
  if (b !== undefined) {
    let n = 0;
    while ((a[n] ?? 'a') === b[n]) {
      n++;
    }
    if (n > 0) {
      return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
    }
  }
  const digitA = a.length > 0 ? DIGITS.indexOf(a[0]) : 0;
  const digitB = b !== undefined ? DIGITS.indexOf(b[0]) : BASE;
  if (digitB - digitA > 1) {
    return DIGITS[Math.round((digitA + digitB) / 2)];
  }
  if (b !== undefined && b.length > 1) {
    return b.slice(0, 1);
  }
  return DIGITS[digitA] + midpoint(a.slice(1), undefined);
}

/**
 * A rank strictly between `before` and `after` (either may be absent: the very top, the very bottom, or an empty
 * list). Throws when both are given and `before` is not below `after`, or either is malformed.
 */
export function rankBetween(before?: string, after?: string): string {
  if ((before !== undefined && !isStackRank(before)) || (after !== undefined && !isStackRank(after))) {
    throw new Error(`malformed stack rank: ${before ?? ''} / ${after ?? ''}`);
  }
  if (before !== undefined && after !== undefined && before >= after) {
    throw new Error(`stack rank ${before} is not below ${after}`);
  }
  return midpoint(before ?? '', after);
}
