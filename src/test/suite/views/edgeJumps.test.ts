import * as assert from 'assert';
import { PlacedTile } from '../../../views/dispatchGraphModel';
import { Route, STUB_LEN, Seg } from '../../../views/dispatchEdges';
import { JUMP_R, computeJumps, drawnSkeletons, pathWithJumps } from '../../../views/edgeJumps';

const flat = (p0: Seg['p0'], p3: Seg['p3']): Seg => ({ p0, p1: p0, p2: p3, p3, flat: true });
const route = (...segments: Seg[]): Route => ({ segments, d: '', end: segments[segments.length - 1].p3 });

suite('edgeJumps: arc jumps over a crossing (bw-gkqm.3)', () => {
  test('a horizontal run crossing a vertical run of another edge gets one jump, keyed to the horizontal edge', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v', route(flat({ x: 50, y: 0 }, { x: 50, y: 100 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.strictEqual(jumps.length, 1);
    assert.strictEqual(jumps[0].key, 'h');
    assert.strictEqual(jumps[0].y, 50);
    assert.strictEqual(jumps[0].x1, 50 - JUMP_R);
    assert.strictEqual(jumps[0].x2, 50 + JUMP_R);
  });

  test('only the horizontal edge jumps: the vertical edge never gets one, even though it is the one being crossed', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v', route(flat({ x: 50, y: 0 }, { x: 50, y: 100 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.ok(jumps.every((j) => j.key === 'h'));
  });

  test('two crossings on one run closer than 2*JUMP_R merge into one wider jump spanning both', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v1', route(flat({ x: 40, y: 0 }, { x: 40, y: 100 }))],
      ['v2', route(flat({ x: 40 + 2 * JUMP_R - 1, y: 0 }, { x: 40 + 2 * JUMP_R - 1, y: 100 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.strictEqual(jumps.length, 1);
    assert.strictEqual(jumps[0].x1, 40 - JUMP_R);
    assert.strictEqual(jumps[0].x2, 40 + 2 * JUMP_R - 1 + JUMP_R);
  });

  test('two crossings 2*JUMP_R or further apart stay as two separate jumps', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v1', route(flat({ x: 40, y: 0 }, { x: 40, y: 100 }))],
      ['v2', route(flat({ x: 40 + 2 * JUMP_R, y: 0 }, { x: 40 + 2 * JUMP_R, y: 100 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.strictEqual(jumps.length, 2);
  });

  test('no jump within JUMP_R of a corner on the jumping edge\'s own run', () => {
    // h's own run goes from x=0 to x=20 (a corner at 20), then turns; a crossing right at x=18 is
    // within JUMP_R (5) of that corner and must be dropped, not jumped.
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 20, y: 50 }), flat({ x: 20, y: 50 }, { x: 20, y: 80 }))],
      ['v', route(flat({ x: 18, y: 0 }, { x: 18, y: 100 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.strictEqual(jumps.length, 0);
  });

  test('no jump within JUMP_R of the run\'s own endpoint (start or the arrowhead dot at the end)', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v', route(flat({ x: 100 - (JUMP_R - 1), y: 0 }, { x: 100 - (JUMP_R - 1), y: 100 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.strictEqual(jumps.length, 0, 'a crossing this close to the run\'s own end (the arrowhead dot) is dropped');
  });

  test('a crossing exactly JUMP_R or further from every corner and endpoint is kept', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v', route(flat({ x: 100 - JUMP_R, y: 0 }, { x: 100 - JUMP_R, y: 100 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.strictEqual(jumps.length, 1);
  });

  test('a vertical run touching the horizontal run only at a shared endpoint (two edges from the same card) is not a crossing', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v', route(flat({ x: 0, y: 0 }, { x: 0, y: 50 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.strictEqual(jumps.length, 0);
  });

  suite('drawnSkeletons: jumps are computed only against what is drawn (bw-gkqm.4 stubs)', () => {
    // 'v' is a cross-epic edge from card A (right edge at x=208) to card B (left edge x=300); its full
    // route has a vertical at x=50 that crosses 'h' -- but that route is only drawn when expanded.
    const cards = new Map<string, PlacedTile>([
      ['A', { x: 0, y: 200 }],
      ['B', { x: 300, y: 400 }],
    ]);
    const routes = new Map<string, Route>([
      ['h>i', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['A>B', route(flat({ x: 50, y: 0 }, { x: 50, y: 100 }))],
    ]);
    const edges = [
      { from: 'h', to: 'i' },
      { from: 'A', to: 'B' },
    ];

    test('a collapsed cross-epic edge contributes its two stubs, not its hidden full path: no jump', () => {
      const drawn = drawnSkeletons(edges, routes, cards, (k) => k !== 'A>B');
      assert.ok(!drawn.has('A>B'), 'the hidden full path is not drawn');
      assert.deepStrictEqual(drawn.get('A>B#from')!.segments.map((s) => [s.p0, s.p3]), [[{ x: 208, y: 233 }, { x: 208 + STUB_LEN, y: 233 }]]);
      assert.deepStrictEqual(drawn.get('A>B#to')!.segments.map((s) => [s.p0, s.p3]), [[{ x: 300, y: 433 }, { x: 300 - STUB_LEN, y: 433 }]]);
      assert.strictEqual(computeJumps(drawn).length, 0);
    });

    test('once expanded (hovered or on the selection path), its full path is drawn and the crossing jumps', () => {
      const drawn = drawnSkeletons(edges, routes, cards, () => true);
      assert.strictEqual(drawn.get('A>B'), routes.get('A>B'));
      assert.deepStrictEqual(computeJumps(drawn).map((j) => j.key), ['h>i']);
    });
  });

  test('pathWithJumps leaves an edge with no jumps on its own run exactly as routeEdge drew it', () => {
    const r = route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }));
    r.d = 'M 0 50 L 100 50';
    assert.strictEqual(pathWithJumps('h', r, []), r.d);
  });

  test('pathWithJumps bumps an arc into the horizontal run at the jump\'s span, leaving the rest of the path data untouched', () => {
    const r = route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }));
    const d = pathWithJumps('h', r, [{ key: 'h', y: 50, x1: 45, x2: 55 }]);
    assert.strictEqual(d, 'M 0 50 L 45 50 A 5 5 0 0 1 55 50 L 100 50');
  });

  test('pathWithJumps bows the arc upward on a right-to-left run too', () => {
    const r = route(flat({ x: 100, y: 50 }, { x: 0, y: 50 }));
    const d = pathWithJumps('h', r, [{ key: 'h', y: 50, x1: 45, x2: 55 }]);
    assert.strictEqual(d, 'M 100 50 L 55 50 A 5 5 0 0 0 45 50 L 0 50');
  });
});
