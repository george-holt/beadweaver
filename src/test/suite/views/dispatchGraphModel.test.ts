import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import {
  IDLE_CAMERA,
  MIN_SCALE,
  NO_EPIC_PAGE,
  TILE_GAP,
  TILE_H,
  TILE_W,
  buildGraphView,
  fitCamera,
  CARD_H,
  CARD_STEP,
  CARD_W,
  LANE_COLUMN_X,
  LaneInput,
  LanesView,
  buildLanesView,
  laneInputs,
  layoutGraph,
  layoutLanes,
  neighborTile,
  scrollTileIntoView,
  visibleTiles,
} from '../../../views/dispatchGraphModel';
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

suite('buildGraphView: Show done', () => {
  const withClosedChain = () =>
    derive([
      ...syntheticIssues(),
      bead('bw-shut2', { status: 'closed', parent: 'bw-e1', dependencies: blocks('bw-done') }),
    ]);

  test('the in-flight tier carries doneTiles for every closed work item, each a DONE tile never on the path', () => {
    const g = buildGraphView(withClosedChain(), 'bw-e1', 'bw-r1');
    const inFlight = g.tiers.find((t) => t.tier === 0)!;
    assert.strictEqual(inFlight.done, 2);
    assert.deepStrictEqual(inFlight.doneTiles?.map((t) => t.id), ['bw-done', 'bw-shut2']);
    for (const t of inFlight.doneTiles!) {
      assert.strictEqual(t.state, 'closed');
      assert.strictEqual(t.label, 'DONE');
      assert.strictEqual(t.onPath, false);
    }
  });

  test('a closed bead that blocks another closed bead draws an edge between their done tiles', () => {
    const g = buildGraphView(withClosedChain(), 'bw-e1', undefined);
    assert.deepStrictEqual(
      g.edges.filter((e) => e.to === 'bw-shut2'),
      [{ from: 'bw-done', to: 'bw-shut2', cross: false, onPath: false, onDownstream: false, onCriticalPath: false }],
    );
  });

  test('layoutGraph with showDone off is unaffected: no doneTiles placed, the summary tile still sits where it always did', () => {
    const g = buildGraphView(withClosedChain(), 'bw-e1', undefined);
    const off = layoutGraph(g, 700);
    assert.strictEqual(off.tiles.has('bw-done'), false);
    assert.strictEqual(off.tiles.has('bw-shut2'), false);
    assert.ok(off.done, 'the collapsed summary tile is placed');
    assert.strictEqual(off.edges.some((e) => e.to === 'bw-shut2'), false, 'the closed-closed edge is dropped when its tiles are not placed');
  });

  test('layoutGraph with showDone on places every done tile, none overlapping, and drops the summary tile', () => {
    const g = buildGraphView(withClosedChain(), 'bw-e1', undefined);
    const on = layoutGraph(g, 700, true);
    assert.strictEqual(on.done, undefined);
    const done = on.tiles.get('bw-done')!;
    const shut2 = on.tiles.get('bw-shut2')!;
    assert.ok(done && shut2);
    const apart = done.x + TILE_W <= shut2.x || shut2.x + TILE_W <= done.x || done.y + TILE_H <= shut2.y || shut2.y + TILE_H <= done.y;
    assert.ok(apart, 'the two done tiles do not overlap');
    assert.ok(on.edges.some((e) => e.from === 'bw-done' && e.to === 'bw-shut2'), 'their edge is placed too');
  });
});

suite('neighborTile', () => {
  test('left/right move within the same row; up/down cross tiers to the nearest tile in x', () => {
    const g = buildGraphView(tiered(), 'bw-e', undefined);
    const l = layoutGraph(g, TILE_W * 2 + TILE_GAP);
    const ids = [...l.tiles.keys()];
    assert.ok(ids.length >= 3, 'fixture has enough tiles to exercise every direction');
    for (const id of ids) {
      for (const dir of ['up', 'down', 'left', 'right'] as const) {
        const next = neighborTile(l, id, dir);
        assert.ok(next === undefined || l.tiles.has(next), `${id} ${dir} -> ${next}`);
        assert.notStrictEqual(next, id, `${id} ${dir} never returns itself`);
      }
    }
    // bw-a (ready) is below bw-b (blocked 1): up from bw-a reaches bw-b's row.
    const up = neighborTile(l, 'bw-a', 'up');
    assert.strictEqual(up, 'bw-b');
    const down = neighborTile(l, 'bw-b', 'down');
    assert.strictEqual(down, 'bw-a');
  });

  test('an edge tile has no neighbour in the direction that runs off the layout', () => {
    const g = buildGraphView(tiered(), 'bw-e', undefined);
    const l = layoutGraph(g, 700);
    assert.strictEqual(neighborTile(l, 'bw-c', 'up'), undefined, 'bw-c is in the topmost tier');
    assert.strictEqual(neighborTile(l, 'bw-run', 'down'), undefined, 'bw-run is in the bottommost tier');
    assert.strictEqual(neighborTile(l, 'bw-missing', 'up'), undefined, 'an id with no placed tile has no neighbour');
  });
});

suite('fitCamera and scrollTileIntoView: pan/zoom over a 100+ bead epic', () => {
  const huge = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      ...Array.from({ length: 120 }, (_, n) => bead(`bw-h${String(n).padStart(3, '0')}`, { parent: 'bw-e' })),
    ]);
  const layoutOf = (viewportW: number) => layoutGraph(buildGraphView(huge(), 'bw-e', undefined), viewportW);

  test('Fit shrinks an epic of 120 beads to fit a modest viewport, never enlarges past 1x', () => {
    const layout = layoutOf(700);
    assert.ok(layout.height > 1000, 'the fixture is tall enough that a 1000px viewport cannot show it at 1x');
    const cam = fitCamera(layout, 700, 1000);
    assert.ok(cam.scale > 0 && cam.scale <= 1);
    assert.ok(layout.width * cam.scale <= 700 + 1e-6);
    assert.ok(layout.height * cam.scale <= 1000 + 1e-6);

    const roomy = fitCamera(layout, layout.width * 4, layout.height * 4);
    assert.strictEqual(roomy.scale, 1, 'Fit never zooms in past 1x just because there is room');
  });

  test('Fit never shrinks below the legibility floor, even when the epic cannot fully fit: the rest is reached by panning', () => {
    const layout = layoutOf(700);
    const cam = fitCamera(layout, 700, 500);
    assert.strictEqual(cam.scale, MIN_SCALE, 'clamped to the minimum scale rather than shrinking tiles further');
    assert.ok(layout.height * cam.scale > 500, 'at the floor, a 120-bead epic still overflows a 500px viewport');
  });

  test('Fit on nothing (zero-sized layout or viewport) is the idle camera', () => {
    assert.deepStrictEqual(fitCamera({ width: 0, height: 0, tiers: [], tiles: new Map(), edges: [] }, 700, 500), IDLE_CAMERA);
    assert.deepStrictEqual(fitCamera(layoutOf(700), 0, 0), IDLE_CAMERA);
  });

  test('selecting a tile off the bottom of the viewport scrolls it fully into view', () => {
    const layout = layoutOf(700);
    const lastId = 'bw-h119';
    const before = layout.tiles.get(lastId)!;
    assert.ok(before.y + TILE_H > 500, 'the last tile starts below a 500px viewport at the idle camera');
    const cam = scrollTileIntoView(IDLE_CAMERA, layout, lastId, 700, 500);
    const top = before.y * cam.scale + cam.y;
    assert.ok(top >= 0 && top + TILE_H * cam.scale <= 500 + 1e-6, 'the tile now sits fully inside the viewport');
  });

  test('a tile already fully visible is left alone; an unplaced id leaves the camera unchanged', () => {
    const layout = layoutOf(700);
    const cam = fitCamera(layout, 2000, 2000);
    assert.deepStrictEqual(scrollTileIntoView(cam, layout, 'bw-h000', 2000, 2000), cam);
    assert.deepStrictEqual(scrollTileIntoView(cam, layout, 'bw-missing', 2000, 2000), cam);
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

suite('layoutLanes: rev-4 §2 canvas geometry', () => {
  const lane = (id: string, columns: string[][], plan: string[] = []): LaneInput => ({ id, columns: columns as LaneInput['columns'], plan });
  const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, k) => `${prefix}${k}`);

  test('the four columns sit at x 16, 238, 524, 810 and a card is 208 x 52 with a 60 step', () => {
    const l = layoutLanes([lane('e', [['r0', 'r1'], ['f0'], ['n0'], ['l0']])]);
    assert.deepStrictEqual(LANE_COLUMN_X, [16, 238, 524, 810]);
    assert.strictEqual(CARD_W, 208);
    assert.strictEqual(CARD_H, 52);
    assert.strictEqual(CARD_STEP, 60);
    assert.deepStrictEqual([l.cards.get('r0')!.x, l.cards.get('f0')!.x, l.cards.get('n0')!.x, l.cards.get('l0')!.x], [16, 238, 524, 810]);
    // the lane starts at y 40; its cards start 40 below that
    assert.strictEqual(l.lanes[0].y, 40);
    assert.strictEqual(l.cards.get('r0')!.y, 80);
    assert.strictEqual(l.cards.get('r1')!.y, 140);
  });

  test('a lane with no planning band ends 8 below its tallest column; the next lane starts there', () => {
    const l = layoutLanes([lane('a', [ids('r', 3), [], [], []]), lane('b', [['x'], [], [], []])]);
    // columns height 3 * 60 = 180; y0 = 80; lane height = 80 + 180 + 8 - 40 = 228
    assert.strictEqual(l.lanes[0].height, 228);
    assert.strictEqual(l.lanes[0].band, undefined);
    assert.strictEqual(l.lanes[1].y, 40 + 228);
    assert.strictEqual(l.height, 40 + 228 + (80 + 60 + 8 - 40));
  });

  test('the Needs planning band sits 6 below the columns, its cards wrap every 4 in the same column x, and the lane ends 16 below it', () => {
    const l = layoutLanes([lane('a', [['r0', 'r1'], [], [], []], ids('p', 5))]);
    // y0 = 80, columns height = 2 * 60 = 120, band y = 80 + 120 + 6 = 206
    assert.deepStrictEqual(l.lanes[0].band, { x: 10, y: 206, width: 1002, height: 32 + 2 * 60 + 4 });
    assert.deepStrictEqual(l.cards.get('p0'), { x: 16, y: 206 + 32 });
    assert.deepStrictEqual(l.cards.get('p3'), { x: 810, y: 206 + 32 });
    assert.deepStrictEqual(l.cards.get('p4'), { x: 16, y: 206 + 32 + 60 });
    // lane height = band y + band height + 16 - lane y
    assert.strictEqual(l.lanes[0].height, 206 + 156 + 16 - 40);
  });

  test('an empty lane still takes one row, and every card is placed exactly once', () => {
    const l = layoutLanes([lane('a', [[], [], [], []]), lane('b', [['x'], ['y'], [], []], ['z'])]);
    assert.strictEqual(l.lanes[0].height, 80 + 60 + 8 - 40);
    assert.deepStrictEqual([...l.cards.keys()].sort(), ['x', 'y', 'z']);
  });
});

suite('buildLanesView: rev-4 §2 lanes and columns', () => {
  const colIds = (l: LanesView['lanes'][number]) => l.columns.map((c) => c.map((x) => x.id));
  const withGate = () =>
    derive([
      bead('bw-e', { issueType: 'epic', title: 'E' }),
      bead('bw-a', { parent: 'bw-e' }),
      bead('bw-b', { parent: 'bw-e', dependencies: blocks('bw-a') }),
      bead('bw-c', { parent: 'bw-e', dependencies: blocks('bw-b') }),
      bead('bw-run', { parent: 'bw-e', status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-gate', { parent: 'bw-e', labels: ['needs-design'] }),
      bead('bw-lone'),
    ]);

  test('beads land in Ready, In flight, Next, Later by group and depth; gated beads go to the Needs planning band', () => {
    const v = buildLanesView(withGate(), {});
    const e = v.lanes.find((l) => l.id === 'bw-e')!;
    assert.deepStrictEqual(colIds(e), [['bw-a'], ['bw-run'], ['bw-b'], ['bw-c']]);
    assert.deepStrictEqual(e.plan.map((c) => c.id), ['bw-gate']);
  });

  test('lanes run in epic order, then No epic last; a scope shows just its one lane', () => {
    const m = withGate();
    assert.deepStrictEqual(buildLanesView(m, {}).lanes.map((l) => l.id), ['bw-e', 'none']);
    assert.deepStrictEqual(buildLanesView(m, { scopeEpicId: 'bw-e' }).lanes.map((l) => l.id), ['bw-e']);
    assert.deepStrictEqual(buildLanesView(m, { scopeEpicId: 'none' }).lanes.map((l) => l.id), ['none']);
  });

  test('every open bead appears on the canvas exactly once, in the shipped fixture too', () => {
    for (const m of [withGate(), model()]) {
      const v = buildLanesView(m, {});
      const seen = v.lanes.flatMap((l) => [...l.columns.flat(), ...l.plan]).map((c) => c.id);
      assert.deepStrictEqual([...seen].sort(), m.items.map((i) => i.id).sort());
    }
  });

  test('a card carries the model attention and group, its state word and a codicon', () => {
    const m = withGate();
    const v = buildLanesView(m, {});
    const a = v.lanes[0].columns[0][0];
    assert.strictEqual(a.attention, 'ignore');
    assert.strictEqual(a.group, 'ready');
    assert.strictEqual(a.word, 'Ready');
    assert.strictEqual(a.icon, 'circle-large-outline');
    assert.strictEqual(v.lanes[0].columns[2][0].word, 'Blocked by 1');
  });

  test('edges join a blocker to the bead waiting on it; selecting marks the path', () => {
    const v = buildLanesView(withGate(), { selectedId: 'bw-c' });
    assert.deepStrictEqual(v.edges.map((e) => `${e.from}>${e.to}`), ['bw-a>bw-b', 'bw-b>bw-c']);
    assert.ok(v.edges.every((e) => e.onPath));
    assert.deepStrictEqual(v.path, ['bw-a', 'bw-b']);
  });

  test('laneInputs adds a lane\'s done cards to the end of In flight only when Show done is on', () => {
    const m = derive([bead('bw-e', { issueType: 'epic', title: 'E' }), bead('bw-a', { parent: 'bw-e' }), bead('bw-d', { parent: 'bw-e', status: 'closed' })]);
    const v = buildLanesView(m, {});
    assert.deepStrictEqual(laneInputs(v, false)[0].columns[1], []);
    assert.deepStrictEqual(laneInputs(v, true)[0].columns[1], ['bw-d']);
  });
});
