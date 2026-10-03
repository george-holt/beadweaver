/**
 * Footprint format: `metadata.footprint` is a JSON array of path globs relative to the repo
 * root (docs/design/conventions.md#footprints). Pure; no I/O.
 *
 * Glob syntax: `/`-separated segments; `*` and `?` within a segment; `**` as a whole segment
 * matches zero or more segments. A glob whose last segment is a plain name (no `*`/`?`) also
 * covers everything beneath it, so a bare `src/dispatch` names the directory. Case-insensitive
 * (Windows). Two footprints overlap
 * if some path could be matched by both. In v0 any overlap refuses (no hotspot config).
 */

export type ParsedFootprint = { ok: true; globs: string[] } | { ok: false; reason: string };

/** Validate raw `metadata.footprint` (a JSON array string, or an already-decoded array). */
export function parseFootprint(raw: unknown): ParsedFootprint {
  let value = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') {
      return { ok: false, reason: 'footprint is empty' };
    }
    try {
      value = JSON.parse(raw);
    } catch {
      return { ok: false, reason: 'footprint is not a JSON array of path globs' };
    }
  }
  if (value === undefined || value === null) {
    return { ok: false, reason: 'no footprint declared' };
  }
  if (!Array.isArray(value)) {
    return { ok: false, reason: 'footprint is not a JSON array of path globs' };
  }
  if (value.length === 0) {
    return { ok: false, reason: 'footprint is empty' };
  }
  for (const g of value) {
    if (typeof g !== 'string' || g.trim() === '') {
      return { ok: false, reason: 'footprint entries must be non-empty strings' };
    }
    const norm = normalise(g);
    if (norm.startsWith('/') || /^[a-z]:/.test(norm) || norm.split('/').includes('..')) {
      return { ok: false, reason: `footprint glob "${g}" must be relative to the repo root` };
    }
    if (/[{}[\]!]/.test(norm)) {
      return { ok: false, reason: `footprint glob "${g}" uses unsupported syntax (only * ? ** are allowed)` };
    }
  }
  return { ok: true, globs: value as string[] };
}

/** First overlapping pair `[a, b]` between two footprints, or undefined when disjoint. */
export function footprintsOverlap(a: readonly string[], b: readonly string[]): [string, string] | undefined {
  for (const x of a) {
    for (const y of b) {
      if (globsOverlap(x, y)) {
        return [x, y];
      }
    }
  }
  return undefined;
}

/** True if some path is matched by both globs. */
export function globsOverlap(a: string, b: string): boolean {
  return segmentsOverlap(toSegments(a), 0, toSegments(b), 0);
}

function normalise(glob: string): string {
  return glob.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').toLowerCase();
}

/** Split into segments; a plain-name last segment may be a directory, so `/**` is implied. */
function toSegments(glob: string): string[] {
  const segs = normalise(glob).split('/').filter((s) => s !== '' && s !== '.');
  const last = segs[segs.length - 1];
  if (last !== undefined && !/[*?]/.test(last)) {
    segs.push('**');
  }
  return segs;
}

function segmentsOverlap(a: string[], i: number, b: string[], j: number): boolean {
  if (i === a.length || j === b.length) {
    // a leftover side can only be matched by the other if it is all `**`
    return a.slice(i).every((s) => s === '**') && b.slice(j).every((s) => s === '**');
  }
  if (a[i] === '**') {
    return segmentsOverlap(a, i + 1, b, j) || segmentsOverlap(a, i, b, j + 1);
  }
  if (b[j] === '**') {
    return segmentsOverlap(a, i, b, j + 1) || segmentsOverlap(a, i + 1, b, j);
  }
  return segmentOverlaps(a[i], 0, b[j], 0) && segmentsOverlap(a, i + 1, b, j + 1);
}

/** True if some single name matches both segment patterns (`*` any run, `?` any one char). */
function segmentOverlaps(a: string, i: number, b: string, j: number): boolean {
  if (i === a.length && j === b.length) {
    return true;
  }
  if (a[i] === '*') {
    return segmentOverlaps(a, i + 1, b, j) || (j < b.length && segmentOverlaps(a, i, b, j + 1));
  }
  if (b[j] === '*') {
    return segmentOverlaps(a, i, b, j + 1) || (i < a.length && segmentOverlaps(a, i + 1, b, j));
  }
  if (i < a.length && j < b.length && (a[i] === b[j] || a[i] === '?' || b[j] === '?')) {
    return segmentOverlaps(a, i + 1, b, j + 1);
  }
  return false;
}
