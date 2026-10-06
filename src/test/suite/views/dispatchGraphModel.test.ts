import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { NO_EPIC_PAGE, TILE_H, TILE_W, buildGraphView, layoutGraph, visibleTiles } from '../../../views/dispatchGraphModel';
import { LIVE_SESSIONS, NOW, bead, blocks, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const derive = (issues: Issue[]) => deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
const model = () => derive(syntheticIssues());
/** An epic with a bead in every tier: a (ready) <- b (blocked 1) <- c (blocked 2+), plus a running bead. */
const tiered = () =>
  derive([
    bead('bw-e', { issueType: 'epic', title: 'E' }),
    bead('bw-a', { parent: 'bw-e' }),
    bead('bw-b', { parent: 'bw-e', dependencies: blocks('bw-a') }),
    bead('bw-c', { parent: 'bw-e', dependencies: blocks('bw-b') }),
    bead('bw-run', { parent: 'bw-e', status: 'in_progress', labels: ['dispatch-running'] }),
  ]);
const tilesOf = (g: ReturnType<typeof buildGraphView>) => g.tiers.flatMap((t) => t.tiles);

suite('buildGraphView: tiers', () => {
  test('every tile sits in the tier the model gives its bead, in every scope', () => {
    const m = model();
    const tierOf = new Map(m.items.map((i) => [i.id, i.tier]));
    for (const epicId of [undefined, ...m.epics.map((e) => e.id)]) {
      const g = buildGraphView(m, epicId, undefined);
      const tiles = epicId === undefined ? g.groups.flatMap((x) => x.tiles) : tilesOf(g);
      assert.ok(tiles.length > 0, `scope ${epicId} has tiles`);
      for (const t of g.tiers) {
        for (const tile of t.tiles) {
          assert.strictEqual(tierOf.get(tile.id), t.tier, `${tile.id} in tier ${t.tier}`);
        }
      }
      for (const tile of tiles) {
        assert.strictEqual(tile.tier, tierOf.get(tile.id), tile.id);
      }
    }
  });

  test('tiers run top to bottom BLOCKED 2+, BLOCKED 1, READY, IN FLIGHT', () => {
    const g = buildGraphView(tiered(), 'bw-e', undefined);
    assert.deepStrictEqual(g.tiers.map((t) => [t.tier, t.label]), [[3, 'BLOCKED 2+'], [2, 'BLOCKED 1'], [1, 'READY'], [0, 'IN FLIGHT']]);
  });

  test('a scope holds only its own epic\'s open beads (a spike\'s child counts), plus the done tile in the in-flight tier', () => {
    const m = model();
    const g = buildGraphView(m, 'bw-e2', undefined);
    const own = tilesOf(g).filter((t) => !t.outside).map((t) => t.id).sort();
    assert.deepStrictEqual(own, ['bw-kid', 'bw-spk', 'bw-x1', 'bw-x2', 'bw-xblk']);
    assert.strictEqual(g.epic?.title, 'Beta');
    assert.strictEqual(g.epic?.capstone, 'Beta capstone');
    const e1 = buildGraphView(m, 'bw-e1', undefined);
    assert.strictEqual(e1.tiers.find((t) => t.tier === 0)?.done, 1, 'bw-done is the one closed bead of Alpha');
    assert.strictEqual(e1.tiers.find((t) => t.tier === 1)?.done, undefined);
  });

  test('a tile carries its state label, its rank if eligible, and a blocker-count badge', () => {
    const issues = [
      ...syntheticIssues(),
      bead('bw-two', { parent: 'bw-e1', dependencies: blocks('bw-r1', 'bw-r2') }),
    ];
    const g = buildGraphView(derive(issues), 'bw-e1', undefined);
    const tile = (id: string) => tilesOf(g).find((t) => t.id === id)!;
    assert.strictEqual(tile('bw-two').badge, 2);
    assert.strictEqual(tile('bw-two').label, 'BLOCKED');
    assert.strictEqual(tile('bw-r1').badge, 0);
    assert.strictEqual(tile('bw-r1').label.startsWith('ELIGIBLE · #'), true);
    assert.strictEqual(tile('bw-run').label, '● IN SESSION');
    assert.ok(tile('bw-lost').label.startsWith('◌ SESSION LOST'));
    assert.strictEqual(tile('bw-noac').label, 'NO CRITERIA');
    assert.strictEqual(tile('bw-gate').label, 'NEEDS DESIGN');
    assert.strictEqual(tile('bw-draft').label, 'DRAFT');
  });
});

suite('buildGraphView: edges and blockers from outside the epic', () => {
  test('a blocker in another epic is drawn as an outside tile and its edge is cross-epic', () => {
    const g = buildGraphView(model(), 'bw-e2', undefined);
    const outside = tilesOf(g).filter((t) => t.outside);
    assert.deepStrictEqual(outside.map((t) => t.id), ['bw-r2']);
    assert.strictEqual(outside[0].outside, 'Alpha');
    assert.deepStrictEqual(g.edges, [{ from: 'bw-r2', to: 'bw-xblk', cross: true, onPath: false, onDownstream: false, onCriticalPath: true }]);
  });

  test('an edge inside one epic is not cross-epic', () => {
    const issues = [...syntheticIssues(), bead('bw-in', { parent: 'bw-e1', dependencies: blocks('bw-r1') })];
    const g = buildGraphView(derive(issues), 'bw-e1', undefined);
    assert.deepStrictEqual(
      g.edges.filter((e) => e.to === 'bw-in'),
      [{ from: 'bw-r1', to: 'bw-in', cross: false, onPath: false, onDownstream: false, onCriticalPath: true }],
    );
  });
});

suite('buildGraphView: the unblock path', () => {
  const chain = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-a', { parent: 'bw-e' }),
      bead('bw-b', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-c', { parent: 'bw-e', dependencies: blocks('bw-b') }),
      bead('bw-d', { parent: 'bw-e', dependencies: blocks('bw-c') }),
      bead('bw-side', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-shut', { parent: 'bw-e', status: 'closed' }),
      bead('bw-e2', { parent: 'bw-e', dependencies: blocks('bw-shut', 'bw-c') }),
    ]);

  test('selecting a bead highlights exactly its transitive unfinished blockers', () => {
    const g = buildGraphView(chain(), 'bw-e', 'bw-d');
    assert.deepStrictEqual(g.path.sort(), ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(tilesOf(g).filter((t) => t.onPath).map((t) => t.id).sort(), ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(tilesOf(g).filter((t) => t.selected).map((t) => t.id), ['bw-d']);
    assert.deepStrictEqual(
      g.edges.filter((e) => e.onPath).map((e) => `${e.from}>${e.to}`).sort(),
      ['bw-a>bw-b', 'bw-b>bw-c', 'bw-c>bw-d'],
    );
  });

  test('a closed blocker is not on the path, and a bead with nothing unmet has an empty path', () => {
    const m = chain();
    assert.deepStrictEqual(buildGraphView(m, 'bw-e', 'bw-e2').path.sort(), ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(buildGraphView(m, 'bw-e', 'bw-a').path, []);
    assert.deepStrictEqual(buildGraphView(m, 'bw-e', undefined).path, []);
  });

  test('a path crossing into another epic names its beads and draws them as outside tiles', () => {
    const g = buildGraphView(model(), 'bw-e2', 'bw-xblk');
    assert.deepStrictEqual(g.path, ['bw-r2']);
    assert.strictEqual(tilesOf(g).find((t) => t.id === 'bw-r2')?.onPath, true);
  });

  test('a dependency cycle does not hang and does not put the bead on its own path', () => {
    const g = buildGraphView(model(), undefined, 'bw-c1');
    assert.ok(!g.path.includes('bw-c1'));
  });
});

suite('buildGraphView: the downstream chain', () => {
  const chain = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-a', { parent: 'bw-e' }),
      bead('bw-b', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-c', { parent: 'bw-e', dependencies: blocks('bw-b') }),
      bead('bw-d', { parent: 'bw-e', dependencies: blocks('bw-c') }),
      bead('bw-side', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-shut', { parent: 'bw-e', status: 'closed', dependencies: blocks('bw-a') }),
      bead('bw-unrelated', { parent: 'bw-e' }),
    ]);

  test('selecting a bead highlights exactly its transitive open dependents', () => {
    const g = buildGraphView(chain(), 'bw-e', 'bw-a');
    assert.deepStrictEqual(g.downstream.sort(), ['bw-b', 'bw-c', 'bw-d', 'bw-side']);
    assert.deepStrictEqual(tilesOf(g).filter((t) => t.onDownstream).map((t) => t.id).sort(), ['bw-b', 'bw-c', 'bw-d', 'bw-side']);
    assert.deepStrictEqual(
      g.edges.filter((e) => e.onDownstream).map((e) => `${e.from}>${e.to}`).sort(),
      ['bw-a>bw-b', 'bw-a>bw-side', 'bw-b>bw-c', 'bw-c>bw-d'],
    );
  });

  test('a closed dependent is not downstream, and a bead nothing waits on has an empty downstream set', () => {
    const m = chain();
    assert.deepStrictEqual(buildGraphView(m, 'bw-e', 'bw-d').downstream, []);
    assert.deepStrictEqual(buildGraphView(m, 'bw-e', undefined).downstream, []);
  });

  test('a dependency cycle does not hang and does not put the bead on its own downstream set', () => {
    const g = buildGraphView(model(), undefined, 'bw-c1');
    assert.ok(!g.downstream.includes('bw-c1'));
  });
});

suite('buildGraphView: the critical path', () => {
  const branching = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-a', { parent: 'bw-e' }),
      bead('bw-b', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-c', { parent: 'bw-e', dependencies: blocks('bw-b') }),
      bead('bw-short', { parent: 'bw-e', dependencies: blocks('bw-a') }),
    ]);

  test('the critical path is the longest chain of unfinished blocks edges', () => {
    const g = buildGraphView(branching(), 'bw-e', undefined);
    assert.deepStrictEqual(g.criticalPath, ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(tilesOf(g).filter((t) => t.onCriticalPath).map((t) => t.id).sort(), ['bw-a', 'bw-b', 'bw-c']);
    assert.deepStrictEqual(
      g.edges.filter((e) => e.onCriticalPath).map((e) => `${e.from}>${e.to}`).sort(),
      ['bw-a>bw-b', 'bw-b>bw-c'],
    );
  });

  test('ties resolve deterministically to the lexicographically smallest chain', () => {
    const tied = () =>
      derive([
        bead('bw-e', { issueType: 'epic', title: 'E' }),
        bead('bw-p', { parent: 'bw-e' }),
        bead('bw-q', { parent: 'bw-e' }),
        bead('bw-r', { parent: 'bw-e', dependencies: blocks('bw-p') }),
        bead('bw-s', { parent: 'bw-e', dependencies: blocks('bw-q') }),
      ]);
    assert.deepStrictEqual(buildGraphView(tied(), 'bw-e', undefined).criticalPath, ['bw-p', 'bw-r']);
  });

  test('a dependency cycle does not hang and yields a well-formed chain', () => {
    const cyclic = () =>
      derive([
        bead('bw-e', { issueType: 'epic', title: 'E' }),
        bead('bw-p', { parent: 'bw-e', dependencies: blocks('bw-q') }),
        bead('bw-q', { parent: 'bw-e', dependencies: blocks('bw-p') }),
      ]);
    const g = buildGraphView(cyclic(), 'bw-e', undefined);
    assert.ok(g.criticalPath.length <= 2);
  });

  test('empty outside an epic scope', () => {
    assert.deepStrictEqual(buildGraphView(model(), undefined, undefined).criticalPath, []);
  });
});

suite('buildGraphView: the No epic group', () => {
  const big = () =>
    derive([
      ...Array.from({ length: 70 }, (_, n) => bead(`bw-t${String(n).padStart(3, '0')}`)),
      ...Array.from({ length: 31 }, (_, n) => bead(`bw-b${String(n).padStart(3, '0')}`, { issueType: 'bug' })),
    ]);

  test('with no epic in focus the beads that belong to none are grouped by type', () => {
    const g = buildGraphView(model(), undefined, undefined);
    assert.deepStrictEqual(g.tiers, []);
    assert.ok(g.groups.every((x) => x.tiles.every((t) => !t.outside)));
    const ids = g.groups.flatMap((x) => x.tiles.map((t) => t.id)).sort();
    assert.deepStrictEqual(ids, ['bw-c1', 'bw-c2', 'bw-def', 'bw-n1']);
  });

  test('101 beads group into pages: nothing is lost and no page exceeds the page size', () => {
    const g = buildGraphView(big(), undefined, undefined);
    assert.deepStrictEqual(g.groups.map((x) => [x.type, x.tiles.length]), [['task', 70], ['bug', 31]]);
    for (const group of g.groups) {
      assert.ok(visibleTiles(group, 1).length <= NO_EPIC_PAGE);
      assert.strictEqual(visibleTiles(group, 1).length, NO_EPIC_PAGE);
      assert.strictEqual(visibleTiles(group, 99).length, group.tiles.length);
    }
    assert.strictEqual(g.groups.reduce((n, x) => n + x.tiles.length, 0), 101);
  });

  test('a selected bead beyond the first page is still shown', () => {
    const g = buildGraphView(big(), undefined, 'bw-t069');
    const group = g.groups.find((x) => x.type === 'task')!;
    assert.ok(visibleTiles(group, 1).some((t) => t.id === 'bw-t069'));
  });
});

suite('layoutGraph', () => {
  const gap = 16;
  const view = () => buildGraphView(model(), 'bw-e1', undefined);

  test('tiles per row come from the measured width, at least one', () => {
    const wide = layoutGraph(view(), TILE_W * 3 + gap * 2);
    const row = (y: number) => [...wide.tiles.values()].filter((p) => p.y === y).length;
    assert.ok([...wide.tiles.values()].every((p) => p.x >= 0 && p.x + TILE_W <= TILE_W * 3 + gap * 2));
    assert.ok(Math.max(...[...wide.tiles.values()].map((p) => row(p.y))) <= 3);
    const narrow = layoutGraph(view(), 10);
    assert.ok([...narrow.tiles.values()].every((p) => p.x === 0));
    assert.ok(narrow.height > wide.height);
  });

  test('every tile has a position, none overlap, and tiers keep their order down the page', () => {
    const v = buildGraphView(tiered(), 'bw-e', undefined);
    const l = layoutGraph(v, 700);
    const all = tilesOf(v);
    assert.strictEqual(l.tiles.size, all.length);
    const boxes = all.map((t) => l.tiles.get(t.id)!);
    for (let a = 0; a < boxes.length; a++) {
      for (let b = a + 1; b < boxes.length; b++) {
        const apart = boxes[a].x + TILE_W <= boxes[b].x || boxes[b].x + TILE_W <= boxes[a].x || boxes[a].y + TILE_H <= boxes[b].y || boxes[b].y + TILE_H <= boxes[a].y;
        assert.ok(apart, `${all[a].id} overlaps ${all[b].id}`);
      }
    }
    const top = (tier: number) => Math.min(...v.tiers.find((t) => t.tier === tier)!.tiles.map((t) => l.tiles.get(t.id)!.y));
    assert.ok(top(3) < top(2) && top(2) < top(1) && top(1) < top(0));
  });

  test('an edge runs from the top of the blocker to the bottom of the blocked bead', () => {
    const issues = [...syntheticIssues(), bead('bw-in', { parent: 'bw-e1', dependencies: blocks('bw-r1') })];
    const v = buildGraphView(derive(issues), 'bw-e1', undefined);
    const l = layoutGraph(v, 700);
    const edge = l.edges.find((e) => e.from === 'bw-r1' && e.to === 'bw-in')!;
    const blocker = l.tiles.get('bw-r1')!;
    const waiter = l.tiles.get('bw-in')!;
    assert.deepStrictEqual([edge.x1, edge.y1], [blocker.x + TILE_W / 2, blocker.y]);
    assert.deepStrictEqual([edge.x2, edge.y2], [waiter.x + TILE_W / 2, waiter.y + TILE_H]);
    assert.ok(edge.y1 > edge.y2, 'the blocker is below what it blocks');
  });
});
