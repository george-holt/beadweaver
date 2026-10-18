import * as assert from 'assert';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import { OTHER_GROUP_ID, buildDependencyView } from '../../../views/dependencyViewModel';
import { MINIMAP_SHAPES, buildMinimapView, classifyMinimap, restoreMinimapMode } from '../../../views/minimapModel';
import { bead, blocks, NOW } from '../dispatch/model/fixture';

const PREFS = { rankMode: 'epic' as const, cap: 3, gateLabels: [], staleAfterDays: 5 };

/**
 * A small chain with an epic, a cross-epic line and a dependency cycle away from the centre, enough
 * to exercise every branch of the classification: demo-rel14 (the centre) waits on demo-rel13 and
 * the whole open epic demo-epic-cli; demo-rel13 waits on demo-rel06 and demo-rel12; demo-rel12 waits
 * on demo-rel11. demo-rel14 unlocks demo-u1 and demo-u2 directly, demo-u1 unlocks demo-u1d.
 * demo-other sits off to the side, neither blocking nor blocked by the centre. demo-cyc-a/b block
 * each other, each also blocked by the unrelated demo-cyc-src.
 */
function demoIssues() {
  return [
    bead('demo-epic-cli', { issueType: 'epic', title: 'CLI polish', priority: 2, createdAt: '2026-10-01T00:00:00Z' }),
    bead('demo-rel06'),
    bead('demo-rel11'),
    bead('demo-rel12', { dependencies: blocks('demo-rel11') }),
    bead('demo-rel13', { dependencies: blocks('demo-rel12', 'demo-rel06'), parent: 'demo-epic-cli' }),
    bead('demo-rel14', { dependencies: blocks('demo-rel13', 'demo-epic-cli') }),
    bead('demo-u1', { dependencies: blocks('demo-rel14') }),
    bead('demo-u2', { dependencies: blocks('demo-rel14') }),
    bead('demo-u1d', { dependencies: blocks('demo-u1') }),
    bead('demo-other'),
    bead('demo-cyc-src'),
    bead('demo-cyc-a', { dependencies: blocks('demo-cyc-b', 'demo-cyc-src') }),
    bead('demo-cyc-b', { dependencies: blocks('demo-cyc-a') }),
  ];
}

const model = () => deriveDispatch({ issues: demoIssues(), liveSessions: new Set<string>(), now: NOW }, PREFS);
const dependencies = () => buildDependencyView(model());

suite('minimapModel: classifying every bead focus/upstream/downstream/other (bw-uczr.9)', () => {
  test('every bead the shared slice carries lands in exactly one class', () => {
    const d = dependencies();
    const cls = classifyMinimap(d, 'demo-rel14');
    assert.strictEqual(cls.size, d.beads.length, 'one entry per bead, no duplicates, nothing missing');
  });

  test('the centre is focus; its transitive blockers (including through a whole-epic wait) are upstream; its transitive dependents are downstream; the rest is other', () => {
    const cls = classifyMinimap(dependencies(), 'demo-rel14');
    assert.strictEqual(cls.get('demo-rel14'), 'focus');
    for (const id of ['demo-rel13', 'demo-rel12', 'demo-rel11', 'demo-rel06']) {
      assert.strictEqual(cls.get(id), 'upstream', id);
    }
    for (const id of ['demo-u1', 'demo-u2', 'demo-u1d']) {
      assert.strictEqual(cls.get(id), 'downstream', id);
    }
    for (const id of ['demo-other', 'demo-cyc-src', 'demo-cyc-a', 'demo-cyc-b']) {
      assert.strictEqual(cls.get(id), 'other', id);
    }
  });

  test('a cycle on neither side of the centre stays other for both members; walking it still terminates', () => {
    const cls = classifyMinimap(dependencies(), 'demo-cyc-a');
    assert.strictEqual(cls.get('demo-cyc-a'), 'focus');
    assert.strictEqual(cls.get('demo-cyc-b'), 'upstream', 'demo-cyc-b blocks demo-cyc-a');
    assert.strictEqual(cls.get('demo-cyc-src'), 'upstream');
    // demo-cyc-b also blocks on demo-cyc-a (the cycle); walking from demo-cyc-a's dependents must not loop forever
    // or reclassify demo-cyc-b as downstream once it is already upstream.
    assert.strictEqual(cls.get('demo-rel14'), 'other');
  });

  test('no centre, or a centre id the slice does not carry, classifies every bead other', () => {
    const d = dependencies();
    for (const missing of [undefined, 'nope']) {
      const cls = classifyMinimap(d, missing);
      assert.ok([...cls.values()].every((c) => c === 'other'), String(missing));
    }
  });

  test('a whole-epic wait edge (the blocker is an epic id, not a bead) is not walked: it would otherwise point nowhere', () => {
    // demo-rel14 blocks on demo-epic-cli directly (bw-mmvr also inherits the epic's own blockers onto its
    // children, but demo-epic-cli itself has none here) -- the walk must skip that edge's `from`, not throw.
    assert.doesNotThrow(() => classifyMinimap(dependencies(), 'demo-rel14'));
  });
});

suite('minimapModel: shapes are a non-colour signal, distinct per class (bw-uczr.9 AC1)', () => {
  test('all four classes have a shape token, and no two share one', () => {
    const shapes = Object.values(MINIMAP_SHAPES).map((s) => s.shape);
    assert.strictEqual(new Set(shapes).size, 4, 'four distinct shapes for four classes');
  });

  test('focus, upstream and downstream each carry their own List marker glyph; other carries none', () => {
    assert.strictEqual(MINIMAP_SHAPES.focus.marker, '●');
    assert.strictEqual(MINIMAP_SHAPES.upstream.marker, '◀');
    assert.strictEqual(MINIMAP_SHAPES.downstream.marker, '▶');
    assert.strictEqual(MINIMAP_SHAPES.other.marker, '');
  });
});

suite('minimapModel: the List mode\'s grouped view', () => {
  test('every bead appears once, grouped by the same epic buildDependencyView put it in', () => {
    const d = dependencies();
    const view = buildMinimapView(d, 'demo-rel14');
    const total = view.groups.reduce((n, g) => n + g.beads.length, 0);
    assert.strictEqual(total, d.beads.length);
    const flatIds = view.groups.flatMap((g) => g.beads.map((b) => b.id));
    assert.strictEqual(new Set(flatIds).size, flatIds.length, 'no bead listed twice across groups');
    const epicGroup = view.groups.find((g) => g.id === 'demo-epic-cli')!;
    assert.ok(epicGroup.beads.some((b) => b.id === 'demo-rel13'), 'demo-rel13 is demo-epic-cli\'s child');
    const other = view.groups.find((g) => g.id === OTHER_GROUP_ID)!;
    assert.ok(other.beads.some((b) => b.id === 'demo-other'));
  });

  test('the flat beads list carries the same classification as classifyMinimap', () => {
    const d = dependencies();
    const view = buildMinimapView(d, 'demo-rel14');
    const cls = classifyMinimap(d, 'demo-rel14');
    for (const b of view.beads) {
      assert.strictEqual(b.cls, cls.get(b.id));
    }
  });
});

suite('minimapModel: restoring the Map/List toggle', () => {
  test('a saved, still-valid mode is kept; anything else falls back to Map', () => {
    assert.strictEqual(restoreMinimapMode('list'), 'list');
    assert.strictEqual(restoreMinimapMode('map'), 'map');
    for (const bad of [undefined, null, 'graph', 42, {}]) {
      assert.strictEqual(restoreMinimapMode(bad), 'map', String(bad));
    }
  });
});
