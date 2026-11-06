import * as assert from 'assert';
import type { Issue } from '../../backend/types';
import { areasOf, type AreaDefs } from '../../gates/areas';
import { footprintOf } from '../../dispatch/footprintSource';

/** bw-uvke.3: which areas a bead is in, by label or by path glob. */
const areas: AreaDefs = {
  docs: { paths: ['docs/**'] },
  'kit-hooks': { paths: ['kit/hooks/**'], labels: ['kit'] },
  security: { labels: ['security'] },
};

suite('gate areas', () => {
  test('a label match puts the bead in the area', () => {
    assert.deepStrictEqual(areasOf({ labels: ['security'] }, [], areas), ['security']);
  });

  test('a glob match puts the bead in the area', () => {
    assert.deepStrictEqual(areasOf({}, ['docs/design/gates.md'], areas), ['docs']);
  });

  test('both a label and a glob match report the area once', () => {
    assert.deepStrictEqual(areasOf({ labels: ['kit'] }, ['kit/hooks/x.js'], areas), ['kit-hooks']);
  });

  test('neither matches: no area', () => {
    assert.deepStrictEqual(areasOf({ labels: ['bug'] }, ['src/a.ts'], areas), []);
    assert.deepStrictEqual(areasOf({}, [], undefined), []);
  });

  test('a bead in two areas reports both', () => {
    assert.deepStrictEqual(areasOf({ labels: ['security'] }, ['docs/a.md'], areas), ['docs', 'security']);
  });

  test('a declared footprint glob matches an area glob it could touch', () => {
    assert.deepStrictEqual(areasOf({}, ['kit/**'], areas), ['kit-hooks']);
  });
});

suite('gate areas: measured diff', () => {
  const issue: Pick<Issue, 'description' | 'metadata'> = { description: '', metadata: { footprint: ['docs/**'] } };

  test('a measured diff touching kit/hooks/x.js beats a declared docs-only footprint', () => {
    const declared = footprintOf(issue);
    assert.deepStrictEqual(areasOf({}, declared, areas), ['docs']);
    const measured = footprintOf(issue, ['kit/hooks/x.js']);
    assert.deepStrictEqual(areasOf({}, measured, areas), ['kit-hooks']);
  });
});
