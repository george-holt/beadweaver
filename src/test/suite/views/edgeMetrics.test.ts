import * as assert from 'assert';
import { PlacedTile } from '../../../views/dispatchGraphModel';
import { Route, Seg } from '../../../views/dispatchEdges';
import {
  RoutedEdge,
  countCrossings,
  countSharedSegments,
  fixtureBends,
  fixtureLength,
  fixtureMinClearance,
  minClearance,
  routeBends,
  routeLength,
  routesCross,
  routesShareSegment,
  scoreFixture,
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

  suite('routesShareSegment', () => {
    test('two overlapping horizontal runs on the same line', () => {
      const a = route(flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      const b = route(flat({ x: 30, y: 50 }, { x: 60, y: 50 }));
      assert.strictEqual(routesShareSegment(a, b), true);
    });

    test('two flat runs on the same line that only touch at a point do not share a segment', () => {
      const a = route(flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      const b = route(flat({ x: 40, y: 50 }, { x: 60, y: 50 }));
      assert.strictEqual(routesShareSegment(a, b), false);
    });

    test('runs on different lines never share a segment', () => {
      const a = route(flat({ x: 0, y: 50 }, { x: 40, y: 50 }));
      const b = route(flat({ x: 0, y: 60 }, { x: 40, y: 60 }));
      assert.strictEqual(routesShareSegment(a, b), false);
    });
  });

  test('countCrossings and countSharedSegments count pairs over a small set of edges', () => {
    const edges: RoutedEdge[] = [
      { from: 'a', to: 'b', route: route(flat({ x: 0, y: 0 }, { x: 10, y: 10 })) }, // crosses c
      { from: 'c', to: 'd', route: route(flat({ x: 0, y: 10 }, { x: 10, y: 0 })) }, // crosses a; shares no run with either
      { from: 'e', to: 'f', route: route(flat({ x: 0, y: 20 }, { x: 40, y: 20 })) }, // shares a run with g
      { from: 'g', to: 'h', route: route(flat({ x: 30, y: 20 }, { x: 60, y: 20 })) },
    ];
    assert.strictEqual(countCrossings(edges), 1);
    assert.strictEqual(countSharedSegments(edges), 1);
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

  test('scoreFixture: a single edge over two cards with nothing else around scores cleanly', () => {
    const cards = new Map<string, PlacedTile>([
      ['a', { x: 0, y: 0 }],
      ['b', { x: 300, y: 0 }],
    ]);
    const score = scoreFixture('tiny', cards, [{ from: 'a', to: 'b' }]);
    assert.strictEqual(score.fixture, 'tiny');
    assert.strictEqual(score.edges, 1);
    assert.strictEqual(score.crossings, 0);
    assert.strictEqual(score.sharedSegments, 0);
    assert.strictEqual(score.minClearance, -1); // no card other than the edge's own two
    assert.strictEqual(score.bends, 1); // a single adjacent-ish hop is one cubic
  });

  test('scoreFixture drops an edge whose endpoint is not placed, same as the view', () => {
    const cards = new Map<string, PlacedTile>([['a', { x: 0, y: 0 }]]);
    const score = scoreFixture('missing-endpoint', cards, [{ from: 'a', to: 'ghost' }]);
    assert.strictEqual(score.edges, 0);
  });
});
