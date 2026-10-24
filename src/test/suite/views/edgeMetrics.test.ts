import * as assert from 'assert';
import { GRAPH_SCALE, PlacedTile } from '../../../views/dispatchGraphModel';
import { MIN_SEPARATION, Route, Seg } from '../../../views/dispatchEdges';
import {
  RoutedEdge,
  countAmbiguous,
  countCrossings,
  countUnjumped,
  crossingPlaces,
  fixtureBends,
  fixtureLength,
  fixtureMinClearance,
  minClearance,
  ownBorderRuns,
  pairAmbiguity,
  routeBends,
  routeLength,
  routesCross,
  scoreFixture,
  zoneClearance,
} from '../../../views/edgeMetrics';
import { computeJumps } from '../../../views/edgeJumps';

const flat = (p0: Seg['p0'], p3: Seg['p3']): Seg => ({ p0, p1: p0, p2: p3, p3, flat: true });
const cubic = (p0: Seg['p0'], p1: Seg['p1'], p2: Seg['p2'], p3: Seg['p3']): Seg => ({ p0, p1, p2, p3, flat: false });
const route = (...segments: Seg[]): Route => ({ segments, d: '', end: segments[segments.length - 1].p3 });

suite('edgeMetrics: crossings, shared segments, clearance, bends, length (bw-gkqm.2)', () => {
  suite('routeLength', () => {
    test('a two-flat-run route: the exact sum of the two Euclidean lengths', () => {
      const r = route(flat({ x: 0, y: 0 }, { x: 10, y: 0 }), flat({ x: 10, y: 0 }, { x: 10, y: 5 }));
      assert.strictEqual(routeLength(r), 15);
    });

    test('a straight-line cubic (control points collinear with its ends): the chord length', () => {
      const r = route(cubic({ x: 0, y: 0 }, { x: 25, y: 0 }, { x: 75, y: 0 }, { x: 100, y: 0 }));
      assert.ok(Math.abs(routeLength(r) - 100) < 0.01, `got ${routeLength(r)}`);
    });
  });

  test('routeBends counts only the non-flat segments', () => {
    const r = route(flat({ x: 0, y: 0 }, { x: 10, y: 0 }), cubic({ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 10 }, { x: 40, y: 10 }), flat({ x: 40, y: 10 }, { x: 50, y: 10 }));
    assert.strictEqual(routeBends(r), 1);
  });

  test('a jump is a bump on a run, not a bend: the same run scores identical bends and length whether or not a crossing edge gives it a jump (bw-gkqm.3)', () => {
    const h = route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }));
    const withCrossing = new Map<string, Route>([
      ['h', h],
      ['v', route(flat({ x: 50, y: 0 }, { x: 50, y: 100 }))],
    ]);
    const jumps = computeJumps(withCrossing);
    assert.ok(jumps.length > 0, 'premise: this fixture does get a jump');
    assert.strictEqual(routeBends(h), 0);
    assert.strictEqual(routeLength(h), 100);
  });

  suite('minClearance', () => {
    const CARD_W = 208;
    const CARD_H = 66;

    test('a flat run 10px above a card: clearance is the exact vertical gap', () => {
      const r = route(flat({ x: 0, y: 20 }, { x: 100, y: 20 }));
      const cards = new Map<string, PlacedTile>([['x', { x: 0, y: 30 }]]);
      assert.strictEqual(minClearance(r, cards, new Set()), 10);
    });

    test('a card beyond the route\'s x-span: clearance is the hypotenuse to its nearest corner', () => {
      const r = route(flat({ x: 0, y: 0 }, { x: 10, y: 0 }));
      const cards = new Map<string, PlacedTile>([['x', { x: 16, y: 6 }]]);
      // Nearest point on the route to the rect is (10, 0); nearest corner of the rect is (16, 6): dx=6, dy=6.
      assert.ok(Math.abs(minClearance(r, cards, new Set()) - Math.hypot(6, 6)) < 1e-6);
    });

    test('the route\'s own two cards are excluded even when they are the only ones present', () => {
      const r = route(flat({ x: 0, y: 0 }, { x: 10, y: 0 }));
      const cards = new Map<string, PlacedTile>([['x', { x: 0, y: 0 }]]);
      assert.strictEqual(minClearance(r, cards, new Set(['x'])), Infinity);
    });

    void CARD_W;
    void CARD_H;
  });

  suite('routesCross', () => {
    test('two diagonals crossing at their midpoint', () => {
      const a = route(flat({ x: 0, y: 0 }, { x: 10, y: 10 }));
      const b = route(flat({ x: 0, y: 10 }, { x: 10, y: 0 }));
      assert.strictEqual(routesCross(a, b), true);
    });

    test('a horizontal run crossing a vertical one on integer coordinates (the crossing is a sample vertex of both) still crosses (bw-gkqm.9)', () => {
      const a = route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }));
      const b = route(flat({ x: 50, y: 0 }, { x: 50, y: 100 }));
      assert.strictEqual(routesCross(a, b), true);
      assert.strictEqual(routesCross(b, a), true);
    });

    test('a vertical run that only ends on a horizontal one (a T, or a split off a trunk) does not cross it', () => {
      const a = route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }));
      const b = route(flat({ x: 50, y: 50 }, { x: 50, y: 100 }));
      assert.strictEqual(routesCross(a, b), false);
    });

    test('two parallel flat runs never cross', () => {
      const a = route(flat({ x: 0, y: 0 }, { x: 10, y: 0 }));
      const b = route(flat({ x: 0, y: 5 }, { x: 10, y: 5 }));
      assert.strictEqual(routesCross(a, b), false);
    });

    test('two edges sharing a start card (same point, diverging) do not count as crossing', () => {
      const a = route(flat({ x: 0, y: 0 }, { x: 10, y: 10 }));
      const b = route(flat({ x: 0, y: 0 }, { x: 10, y: -10 }));
      assert.strictEqual(routesCross(a, b), false);
    });
  });

  suite('pairAmbiguity (bw-gkqm.9: replaces shared segments)', () => {
    const edge = (from: string, to: string, ...segments: Seg[]): RoutedEdge => ({ from, to, route: route(...segments) });

    test('two unrelated edges overlapping on one line: overlap', () => {
      const a = edge('a', 'b', flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      const b = edge('c', 'd', flat({ x: 30, y: 50 }, { x: 60, y: 50 }));
      assert.strictEqual(pairAmbiguity(a, b), 'overlap');
    });

    test('two mates (same source) on one line going the same way: a trunk, not ambiguous', () => {
      const a = edge('s', 't1', flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      const b = edge('s', 't2', flat({ x: 0, y: 50 }, { x: 60, y: 50 }));
      assert.strictEqual(pairAmbiguity(a, b), undefined);
    });

    test('two mates (same target) merging onto one line: a trunk, not ambiguous', () => {
      const a = edge('s1', 't', flat({ x: 20, y: 50 }, { x: 100, y: 50 }));
      const b = edge('s2', 't', flat({ x: 0, y: 50 }, { x: 100, y: 50 }));
      assert.strictEqual(pairAmbiguity(a, b), undefined);
    });

    test('two mates on one line going opposite ways: overlap', () => {
      const a = edge('s', 't1', flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      const b = edge('s', 't2', flat({ x: 60, y: 50 }, { x: 10, y: 50 }));
      assert.strictEqual(pairAmbiguity(a, b), 'overlap');
    });

    test('a chain (one edge\'s target is the other\'s source) is not a bundle: overlap', () => {
      const a = edge('a', 'b', flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      const b = edge('b', 'c', flat({ x: 10, y: 50 }, { x: 60, y: 50 }));
      assert.strictEqual(pairAmbiguity(a, b), 'overlap');
    });

    test(`parallel runs ${MIN_SEPARATION - 1}px apart with overlapping extents: near-parallel, mates or not`, () => {
      const a = edge('s', 't1', flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      const b = edge('s', 't2', flat({ x: 0, y: 50 + MIN_SEPARATION - 1 }, { x: 40, y: 50 + MIN_SEPARATION - 1 }));
      assert.strictEqual(pairAmbiguity(a, b), 'near-parallel');
      const c = edge('u', 'w', flat({ x: 20, y: 50 + MIN_SEPARATION - 1 }, { x: 80, y: 50 + MIN_SEPARATION - 1 }));
      assert.strictEqual(pairAmbiguity(a, c), 'near-parallel');
    });

    test(`parallel runs exactly ${MIN_SEPARATION}px apart: separate lines, not ambiguous`, () => {
      const a = edge('a', 'b', flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      const b = edge('c', 'd', flat({ x: 0, y: 50 + MIN_SEPARATION }, { x: 40, y: 50 + MIN_SEPARATION }));
      assert.strictEqual(pairAmbiguity(a, b), undefined);
    });

    test('near-parallel vertical runs count too', () => {
      const a = edge('a', 'b', flat({ x: 50, y: 0 }, { x: 50, y: 40 }));
      const b = edge('c', 'd', flat({ x: 52, y: 10 }, { x: 52, y: 60 }));
      assert.strictEqual(pairAmbiguity(a, b), 'near-parallel');
    });

    test('runs on one line that only touch at a point, or close lines whose extents do not overlap: not ambiguous', () => {
      const a = edge('a', 'b', flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      assert.strictEqual(pairAmbiguity(a, edge('c', 'd', flat({ x: 40, y: 50 }, { x: 60, y: 50 }))), undefined);
      assert.strictEqual(pairAmbiguity(a, edge('c', 'd', flat({ x: 41, y: 52 }, { x: 60, y: 52 }))), undefined);
    });
  });

  suite('crossing places and unjumped crossings (bw-gkqm.9: places, not pairs)', () => {
    const e = (from: string, to: string, ...segments: Seg[]): RoutedEdge => ({ from, to, route: route(...segments) });

    test('a bundle of two mates on one horizontal trunk crossed by one vertical: one place (two pairs)', () => {
      const edges = [
        e('s', 't1', flat({ x: 0, y: 50 }, { x: 100, y: 50 }), flat({ x: 100, y: 50 }, { x: 100, y: 0 })),
        e('s', 't2', flat({ x: 0, y: 50 }, { x: 100, y: 50 }), flat({ x: 100, y: 50 }, { x: 100, y: 120 })),
        e('u', 'w', flat({ x: 50, y: -20 }, { x: 50, y: 150 })),
      ];
      assert.deepStrictEqual(crossingPlaces(edges), [{ x: 50, y: 50, square: true }]);
      assert.strictEqual(countCrossings(edges), 1);
    });

    test(`two separate lines ${MIN_SEPARATION}px apart crossed by one vertical: two places`, () => {
      const edges = [
        e('a', 'b', flat({ x: 0, y: 50 }, { x: 100, y: 50 })),
        e('c', 'd', flat({ x: 0, y: 50 + MIN_SEPARATION }, { x: 100, y: 50 + MIN_SEPARATION })),
        e('u', 'w', flat({ x: 50, y: -20 }, { x: 50, y: 150 })),
      ];
      assert.strictEqual(countCrossings(edges), 2);
    });

    test('two diagonals crossing at their midpoint: one place, not square', () => {
      const edges = [e('a', 'b', flat({ x: 0, y: 0 }, { x: 10, y: 10 })), e('c', 'd', flat({ x: 0, y: 10 }, { x: 10, y: 0 }))];
      const places = crossingPlaces(edges);
      assert.strictEqual(places.length, 1);
      assert.strictEqual(places[0].square, false);
      assert.ok(Math.abs(places[0].x - 5) < 0.6 && Math.abs(places[0].y - 5) < 0.6, JSON.stringify(places[0]));
    });

    test('a right-angle crossing with an arc is marked; one with no room for an arc on either run is unjumped', () => {
      const marked = [e('a', 'b', flat({ x: 0, y: 50 }, { x: 100, y: 50 })), e('c', 'd', flat({ x: 50, y: 0 }, { x: 50, y: 100 }))];
      assert.strictEqual(countUnjumped(marked), 0);
      const cramped = [
        e('a', 'b', flat({ x: 0, y: 50 }, { x: 20, y: 50 }), flat({ x: 20, y: 50 }, { x: 20, y: 80 })),
        e('c', 'd', flat({ x: 18, y: 0 }, { x: 18, y: 52 }), flat({ x: 18, y: 52 }, { x: 60, y: 52 })),
      ];
      // Two places, (18,50) and (20,52), 2.8px apart: one place, square, and no run has room for its arc.
      assert.strictEqual(countCrossings(cramped), 1);
      assert.strictEqual(countUnjumped(cramped), 1);
    });

    test('two curves crossing at an angle need no arc: not counted as unjumped', () => {
      const edges = [e('a', 'b', flat({ x: 0, y: 0 }, { x: 10, y: 10 })), e('c', 'd', flat({ x: 0, y: 10 }, { x: 10, y: 0 }))];
      assert.strictEqual(countUnjumped(edges), 0);
    });
  });

  test('countCrossings and countAmbiguous count places and pairs over a small set of edges', () => {
    const edges: RoutedEdge[] = [
      { from: 'a', to: 'b', route: route(flat({ x: 0, y: 0 }, { x: 10, y: 10 })) }, // crosses c
      { from: 'c', to: 'd', route: route(flat({ x: 0, y: 10 }, { x: 10, y: 0 })) }, // crosses a; shares no run with either
      { from: 'e', to: 'f', route: route(flat({ x: 0, y: 20 }, { x: 40, y: 20 })) }, // overlaps g (unrelated)
      { from: 'g', to: 'h', route: route(flat({ x: 30, y: 20 }, { x: 60, y: 20 })) },
      { from: 'e', to: 'k', route: route(flat({ x: 0, y: 40 }, { x: 40, y: 40 })) }, // e's mate, on its own line: fine
    ];
    assert.strictEqual(countCrossings(edges), 1);
    assert.strictEqual(countAmbiguous(edges), 1);
  });

  test('fixtureLength and fixtureBends sum over every routed edge', () => {
    const edges: RoutedEdge[] = [
      { from: 'a', to: 'b', route: route(flat({ x: 0, y: 0 }, { x: 10, y: 0 })) },
      { from: 'c', to: 'd', route: route(flat({ x: 0, y: 0 }, { x: 5, y: 0 }), cubic({ x: 5, y: 0 }, { x: 6, y: 0 }, { x: 9, y: 2 }, { x: 10, y: 2 })) },
    ];
    assert.strictEqual(fixtureLength(edges), 10 + routeLength(edges[1].route));
    assert.strictEqual(fixtureBends(edges), 1);
  });

  test('fixtureMinClearance is the minimum over every edge, each excluding its own two cards', () => {
    const edges: RoutedEdge[] = [
      { from: 'a', to: 'b', route: route(flat({ x: 0, y: 20 }, { x: 100, y: 20 })) },
      { from: 'c', to: 'd', route: route(flat({ x: 0, y: 200 }, { x: 100, y: 200 })) },
    ];
    const cards = new Map<string, PlacedTile>([
      ['a', { x: -10, y: 0 }],
      ['b', { x: 100, y: 0 }],
      ['near-first', { x: 0, y: 25 }], // top at 25: 5px below the a>b line (y 20), and (height 66) far short of the c>d line (y 200)
      ['near-second', { x: 0, y: 210 }], // top at 210: 10px below the c>d line, and far above the a>b line
    ]);
    // Edge a>b sees "near-first" at distance 5 (25-20); edge c>d sees "near-second" at distance 10 (210-200).
    assert.strictEqual(fixtureMinClearance(edges, cards), 5);
  });

  /** bw-hgdz: the tests below place real-size cards, so their coordinates are rev-4's times the canvas scale. */
  const S = GRAPH_SCALE;

  test('scoreFixture: a single edge over two cards with nothing else around scores cleanly', () => {
    const cards = new Map<string, PlacedTile>([
      ['a', { x: 0 * S, y: 0 * S }],
      ['b', { x: 300 * S, y: 0 * S }],
    ]);
    const score = scoreFixture('tiny', cards, [{ from: 'a', to: 'b' }]);
    assert.strictEqual(score.fixture, 'tiny');
    assert.strictEqual(score.edges, 1);
    assert.strictEqual(score.crossings, 0);
    assert.strictEqual(score.ambiguity, 0);
    assert.strictEqual(score.minClearance, -1); // no card other than the edge's own two
    assert.strictEqual(score.bends, 1); // a single adjacent-ish hop is one cubic
  });

  suite('ownBorderRuns (bw-gkqm.8)', () => {
    // s (x 238..446, y 100..166) blocks t (x 810..1018, y 100..166): exit (446, 133), entry (810, 133).
    const s: PlacedTile = { x: 238 * S, y: 100 * S };
    const t: PlacedTile = { x: 810 * S, y: 100 * S };

    test('bw-gkqm.9\'s first leg up the blocker\'s own right edge scores twice: no stub out, and a run on that border', () => {
      const r = route(flat({ x: 446 * S, y: 133 * S }, { x: 446 * S, y: 108 * S }), flat({ x: 446 * S, y: 108 * S }, { x: 800 * S, y: 108 * S }), flat({ x: 800 * S, y: 108 * S }, { x: 800 * S, y: 133 * S }), flat({ x: 800 * S, y: 133 * S }, { x: 810 * S, y: 133 * S }));
      assert.strictEqual(ownBorderRuns(r, s, t), 2);
    });

    test('a run along the dependent\'s top border scores once, and a last leg that is a curve, not a straight run in, scores once', () => {
      const r = route(
        flat({ x: 446 * S, y: 133 * S }, { x: 460 * S, y: 133 * S }),
        flat({ x: 460 * S, y: 133 * S }, { x: 460 * S, y: 100 * S }),
        flat({ x: 460 * S, y: 100 * S }, { x: 900 * S, y: 100 * S }),
        cubic({ x: 900 * S, y: 100 * S }, { x: 880 * S, y: 100 * S }, { x: 790 * S, y: 133 * S }, { x: 810 * S, y: 133 * S }),
      );
      assert.strictEqual(ownBorderRuns(r, s, t), 2);
    });

    test('a stub shorter than RUN_PAD scores; a clean route -- RUN_PAD stubs, runs off every border -- scores 0', () => {
      const short = route(flat({ x: 446 * S, y: 133 * S }, { x: 450 * S, y: 133 * S }), flat({ x: 450 * S, y: 133 * S }, { x: 804 * S, y: 133 * S }), flat({ x: 804 * S, y: 133 * S }, { x: 810 * S, y: 133 * S }));
      assert.strictEqual(ownBorderRuns(short, s, t), 1);
      const clean = route(flat({ x: 446 * S, y: 133 * S }, { x: 452 * S, y: 133 * S }), flat({ x: 452 * S, y: 133 * S }, { x: 804 * S, y: 133 * S }), flat({ x: 804 * S, y: 133 * S }, { x: 810 * S, y: 133 * S }));
      assert.strictEqual(ownBorderRuns(clean, s, t), 0);
    });
  });

  test('zoneClearance and minClearance split a route\'s samples at its zones (bw-gkqm.8)', () => {
    // A vertical in a gutter x 224..238, 7px left of "wall" (x 238.., y 0..66), turning at y 80 -- 14px below wall --
    // into a run that passes 12px above "below" (top 92) further on.
    const r = route(flat({ x: 231 * S, y: 0 * S }, { x: 231 * S, y: 80 * S }), flat({ x: 231 * S, y: 80 * S }, { x: 400 * S, y: 80 * S }));
    const cards = new Map<string, PlacedTile>([
      ['wall', { x: 238 * S, y: 0 * S }],
      ['below', { x: 300 * S, y: 92 * S }],
    ]);
    const zones = [{ lo: 224 * S, hi: 238 * S, margin: 7 * S }];
    assert.strictEqual(zoneClearance(r, cards, new Set(), zones), 7 * S);
    assert.strictEqual(minClearance(r, cards, new Set(), 1, zones), 12 * S);
    // Without the zone the gutter's 7px counts against the route like any other sample.
    assert.strictEqual(minClearance(r, cards, new Set()), 7 * S);
    assert.strictEqual(zoneClearance(r, cards, new Set(), []), Infinity);
  });

  test('scoreFixture drops an edge whose endpoint is not placed, same as the view', () => {
    const cards = new Map<string, PlacedTile>([['a', { x: 0, y: 0 }]]);
    const score = scoreFixture('missing-endpoint', cards, [{ from: 'a', to: 'ghost' }]);
    assert.strictEqual(score.edges, 0);
  });
});
