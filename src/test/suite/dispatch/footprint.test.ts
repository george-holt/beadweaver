import * as assert from 'assert';
import { footprintsOverlap, globsOverlap, parseFootprint } from '../../../dispatch/footprint';

suite('globsOverlap', () => {
  test('identical globs overlap', () => {
    assert.strictEqual(globsOverlap('src/dispatch/footprint.ts', 'src/dispatch/footprint.ts'), true);
    assert.strictEqual(globsOverlap('src/**/*.ts', 'src/**/*.ts'), true);
  });

  test('nested: a directory glob overlaps anything beneath it, in either order', () => {
    assert.strictEqual(globsOverlap('src/**', 'src/dispatch/footprint.ts'), true);
    assert.strictEqual(globsOverlap('src/dispatch/footprint.ts', 'src/**'), true);
    assert.strictEqual(globsOverlap('src/**/*.ts', 'src/dispatch/*.ts'), true);
  });

  test('a bare path names a directory and covers its contents', () => {
    assert.strictEqual(globsOverlap('src/dispatch', 'src/dispatch/footprint.ts'), true);
    assert.strictEqual(globsOverlap('src/dispatch/', 'src/dispatch/*.ts'), true);
  });

  test('disjoint globs do not overlap', () => {
    assert.strictEqual(globsOverlap('src/dispatch/**', 'src/views/**'), false);
    assert.strictEqual(globsOverlap('src/*.ts', 'docs/*.md'), false);
    assert.strictEqual(globsOverlap('src/**/*.ts', 'src/**/*.md'), false);
  });

  test('a single star does not cross directories', () => {
    assert.strictEqual(globsOverlap('src/*.ts', 'src/dispatch/footprint.ts'), false);
    assert.strictEqual(globsOverlap('src/*', 'src/a/b.ts'), false); // wildcard last segment names files only
  });

  test('wildcards inside a segment intersect', () => {
    assert.strictEqual(globsOverlap('src/foo*.ts', 'src/*bar.ts'), true);
    assert.strictEqual(globsOverlap('src/foo*.ts', 'src/bar*.ts'), false);
    assert.strictEqual(globsOverlap('src/a?.ts', 'src/ab.ts'), true);
    assert.strictEqual(globsOverlap('src/a?.ts', 'src/abc.ts'), false);
  });

  test('separators and case are normalised (Windows paths)', () => {
    assert.strictEqual(globsOverlap('src\\Dispatch\\**', './src/dispatch/Footprint.ts'), true);
  });
});

suite('footprintsOverlap', () => {
  test('returns the first overlapping pair, or undefined when disjoint', () => {
    assert.deepStrictEqual(footprintsOverlap(['docs/**', 'src/a.ts'], ['src/**']), ['src/a.ts', 'src/**']);
    assert.strictEqual(footprintsOverlap(['docs/**'], ['src/**']), undefined);
    assert.strictEqual(footprintsOverlap([], ['src/**']), undefined);
  });
});

suite('parseFootprint', () => {
  test('accepts a JSON array string or an array of path globs', () => {
    assert.deepStrictEqual(parseFootprint('["src/a.ts","docs/**"]'), { ok: true, globs: ['src/a.ts', 'docs/**'] });
    assert.deepStrictEqual(parseFootprint(['src/a.ts']), { ok: true, globs: ['src/a.ts'] });
  });

  test('absent, empty or malformed footprints are refused with a reason ("no footprint, no launch")', () => {
    for (const bad of [undefined, null, '', '[]', [], 'src/a.ts', '{"a":1}', [1], [''], ['/abs/path'], ['../up'], ['a/{b,c}'], ['!neg']]) {
      const r = parseFootprint(bad);
      assert.strictEqual(r.ok, false, JSON.stringify(bad));
      assert.ok(!r.ok && r.reason.length > 0);
    }
  });
});
