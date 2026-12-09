/**
 * Union resolution of a spec-page merge conflict (bw-zkmw).
 *
 * Two beads that each add a section to the same `docs/design/*.md` page, or each remove a different item from its
 * "Not built" list, touch neighbouring lines, and git calls that a conflict although neither side needs judgement.
 * `resolveHunk` settles exactly that case: relative to the common base, each side of a conflict hunk only ADDS lines or
 * only REMOVES lines, so the result keeps both sides' additions and both sides' removals.
 *
 * Anything else stays a conflict (undefined): a side that replaces a line (a removal with an insertion beside it) has
 * made an edit, and two edits to the same text need the agent. This is deliberately not git's `merge=union`
 * attribute, which keeps both sides of real edits too.
 */

/** The spec pages this applies to: the direct children of docs/design/. */
export function isSpecPage(file: string): boolean {
  return /^docs\/design\/[^/]+\.md$/.test(file);
}

/** Larger hunks than this (base lines x side lines) are left to the agent rather than diffed. */
const MAX_CELLS = 4_000_000;

interface Edit {
  /** keep[i]: base line i survives on this side. */
  keep: boolean[];
  /** ins[g]: lines this side inserts before base line g (g = base.length: at the end). */
  ins: string[][];
}

/** The base-to-side edit by longest common subsequence; undefined when the hunk is too large to diff. */
function diff(base: string[], side: string[]): Edit | undefined {
  const n = base.length;
  const m = side.length;
  if ((n + 1) * (m + 1) > MAX_CELLS) {
    return undefined;
  }
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = base[i] === side[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const keep = new Array<boolean>(n).fill(false);
  const ins: string[][] = Array.from({ length: n + 1 }, () => []);
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && base[i] === side[j]) {
      keep[i] = true;
      i++;
      j++;
    } else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      ins[i].push(side[j++]);
    } else {
      i++; // base line removed
    }
  }
  return { keep, ins };
}

/** True when a removal and an insertion touch: the side edited a line rather than only adding or only removing. */
function replaces(e: Edit): boolean {
  const n = e.keep.length;
  for (let i = 0; i < n; i++) {
    if (e.keep[i]) {
      continue;
    }
    let end = i;
    while (end + 1 < n && !e.keep[end + 1]) {
      end++;
    }
    for (let g = i; g <= end + 1; g++) {
      if (e.ins[g].length > 0) {
        return true;
      }
    }
    i = end;
  }
  return false;
}

/** The union of `ours` and `theirs` over `base`, or undefined when either side edited rather than only added or removed. */
export function resolveHunk(ours: string[], base: string[], theirs: string[]): string[] | undefined {
  const o = diff(base, ours);
  const t = diff(base, theirs);
  if (o === undefined || t === undefined || replaces(o) || replaces(t)) {
    return undefined;
  }
  const out: string[] = [];
  for (let g = 0; g <= base.length; g++) {
    out.push(...o.ins[g]);
    if (o.ins[g].join('\n') !== t.ins[g].join('\n')) {
      out.push(...t.ins[g]);
    }
    if (g < base.length && o.keep[g] && t.keep[g]) {
      out.push(base[g]);
    }
  }
  return out;
}

/**
 * Resolve every conflict hunk of a file written with `merge.conflictStyle=diff3`; undefined when any hunk stays
 * a conflict or the markers do not parse. Line endings are preserved by splitting on `\n` and keeping any `\r`.
 */
export function resolveConflictedText(text: string): string | undefined {
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].startsWith('<<<<<<< ')) {
      out.push(lines[i++]);
      continue;
    }
    const ours: string[] = [];
    const base: string[] = [];
    const theirs: string[] = [];
    let part = ours;
    let closed = false;
    for (i++; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('||||||| ') && part === ours) {
        part = base;
      } else if (/^=======\r?$/.test(line) && part === base) {
        part = theirs;
      } else if (line.startsWith('>>>>>>> ') && part === theirs) {
        closed = true;
        i++;
        break;
      } else {
        part.push(line);
      }
    }
    if (!closed) {
      return undefined; // not diff3-style, or truncated
    }
    const merged = resolveHunk(ours, base, theirs);
    if (merged === undefined) {
      return undefined;
    }
    out.push(...merged);
  }
  return out.join('\n');
}
