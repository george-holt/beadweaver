import * as assert from 'assert';
import { footprintsOverlap, globsOverlap } from '../../../dispatch/footprint';

/**
 * Exhaustive invariants of the footprint glob overlap check (bw-jztx.8; src/dispatch/footprint.ts, whose header is the
 * spec: docs/design/conventions.md "Footprints (shelved)" says the module and its tests are kept so reviving the idea is
 * cheap). Every glob of 1-3 segments over a small alphabet, every pair of them, checked against an independent matcher
 * written from the header's glob syntax, not from `segmentsOverlap`.
 */

// footprint.ts:5-9: `*` any run and `?` one char within a segment, `**` a whole segment of zero or more segments.
const GLOB_SEGMENTS = ['a', 'b', '*', '?', 'a*', '**'];
// Concrete names: what a path's segments can be.
const NAMES = ['a', 'b', 'ab'];

function sequences(alphabet: string[], maxLen: number): string[][] {
  const out: string[][] = [];
  let level: string[][] = [[]];
  for (let n = 1; n <= maxLen; n++) {
    level = level.flatMap((p) => alphabet.map((s) => [...p, s]));
    out.push(...level);
  }
  return out;
}

const GLOBS = sequences(GLOB_SEGMENTS, 3).map((s) => s.join('/'));
const PATHS = sequences(NAMES, 3);

/** One segment pattern against one name: `*` any run, `?` any one char (footprint.ts:96). */
function nameMatches(pattern: string, name: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  return re.test(name);
}

/** footprint.ts:6-8: a glob whose last segment is a plain name also covers everything beneath it (`/**` implied). */
function matches(glob: string, path: readonly string[]): boolean {
  const segs = glob.split('/');
  if (!/[*?]/.test(segs[segs.length - 1])) {
    segs.push('**');
  }
  const go = (i: number, j: number): boolean => {
    if (i === segs.length) {
      return j === path.length;
    }
    if (segs[i] === '**') {
      return go(i + 1, j) || (j < path.length && go(i, j + 1));
    }
    return j < path.length && nameMatches(segs[i], path[j]) && go(i + 1, j + 1);
  };
  return go(0, 0);
}

const isPrefix = (p: readonly string[], q: readonly string[]): boolean => p.length <= q.length && p.every((s, i) => s === q[i]);

suite('footprint overlap invariants, every small glob pair (bw-jztx.8)', () => {
  const started = performance.now();
  // Symmetry and reflexivity first: they need no oracle.
  const asymmetric: string[] = [];
  const notSelf: string[] = [];
  for (const a of GLOBS) {
    if (!globsOverlap(a, a)) {
      notSelf.push(a);
    }
    for (const b of GLOBS) {
      if (globsOverlap(a, b) !== globsOverlap(b, a)) {
        asymmetric.push(`${a} | ${b}`);
      }
    }
  }
  const sweepMs = performance.now() - started;

  test('the enumeration is non-trivial', () => {
    assert.ok(GLOBS.length > 250 && PATHS.length === 39, `${GLOBS.length} globs, ${PATHS.length} paths`);
  });

  // footprint.ts:9 "Two footprints overlap if some path could be matched by both": a relation between two globs, so symmetric.
  test('overlap is symmetric', () => {
    assert.deepStrictEqual(asymmetric, []);
  });

  // The same definition: any glob matches at least one path (itself, with `*` read as a name, `**` as none), so it overlaps itself.
  test('a footprint overlaps itself', () => {
    assert.deepStrictEqual(notSelf, []);
    assert.deepStrictEqual(
      GLOBS.filter((g) => footprintsOverlap([g], [g]) === undefined),
      [],
    );
  });

  // footprint.ts:9 + :7-8: a path some glob matches is matched by both the path (as a glob) and that glob, so they overlap.
  test('a path overlaps any glob that matches it', () => {
    const bad: string[] = [];
    for (const path of PATHS) {
      for (const g of GLOBS) {
        if (matches(g, path) && !globsOverlap(path.join('/'), g)) {
          bad.push(`${path.join('/')} vs ${g}`);
        }
      }
    }
    assert.deepStrictEqual(bad, []);
  });

  // Two plain paths name a directory each (:7-8), so they overlap exactly when one is the other's ancestor (or equal).
  test('two plain paths overlap exactly when one contains the other', () => {
    const bad: string[] = [];
    for (const p of PATHS) {
      for (const q of PATHS) {
        if (globsOverlap(p.join('/'), q.join('/')) !== (isPrefix(p, q) || isPrefix(q, p))) {
          bad.push(`${p.join('/')} vs ${q.join('/')}`);
        }
      }
    }
    assert.deepStrictEqual(bad, []);
  });

  // footprint.ts:8 "Case-insensitive (Windows)", and :68-70 `\` and a leading `./` are not part of the name.
  test('case, backslashes and a leading ./ do not change the answer', () => {
    const bad: string[] = [];
    for (const a of GLOBS) {
      for (const b of GLOBS.filter((_, n) => n % 7 === 0)) {
        const plain = globsOverlap(a, b);
        if (globsOverlap(a.toUpperCase(), b) !== plain || globsOverlap(`./${a.replace(/\//g, '\\')}`, b) !== plain) {
          bad.push(`${a} | ${b}`);
        }
      }
    }
    assert.deepStrictEqual(bad, []);
  });

  // footprint.ts:51 "First overlapping pair [a, b] between two footprints, or undefined when disjoint".
  test('footprintsOverlap names a pair that overlaps, and is undefined exactly when no pair does', () => {
    const bad: string[] = [];
    const sets = [[GLOBS[0]], [GLOBS[1], GLOBS[40]], GLOBS.slice(100, 104), GLOBS.slice(200, 206), []];
    for (const a of sets) {
      for (const b of sets) {
        const hit = footprintsOverlap(a, b);
        const any = a.some((x) => b.some((y) => globsOverlap(x, y)));
        const ok = hit === undefined ? !any : a.includes(hit[0]) && b.includes(hit[1]) && globsOverlap(hit[0], hit[1]);
        if (!ok) {
          bad.push(`${a.join(',')} | ${b.join(',')}`);
        }
      }
    }
    assert.deepStrictEqual(bad, []);
  });

  test('the whole sweep runs in well under a second, so it runs on every npm test', () => {
    assert.ok(sweepMs < 1000, `symmetry and reflexivity sweep over ${GLOBS.length ** 2} pairs: ${Math.round(sweepMs)} ms`);
  });
});
