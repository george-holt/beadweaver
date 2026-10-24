import * as assert from 'assert';
import { CARD_H, CARD_W, PlacedTile } from '../../../views/dispatchGraphModel';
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
    assert.deepStrictEqual(jumps[0], { keys: ['h'], axis: 'h', line: 50, lo: 50 - JUMP_R, hi: 50 + JUMP_R });
  });

  test('when the horizontal edge has room, only it jumps: the vertical edge it crosses is drawn unchanged', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v', route(flat({ x: 50, y: 0 }, { x: 50, y: 100 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.ok(jumps.every((j) => j.keys.every((k) => k === 'h')));
  });

  test('two crossings on one run closer than 2*JUMP_R merge into one wider jump spanning both', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v1', route(flat({ x: 40, y: 0 }, { x: 40, y: 100 }))],
      ['v2', route(flat({ x: 40 + 2 * JUMP_R - 1, y: 0 }, { x: 40 + 2 * JUMP_R - 1, y: 100 }))],
    ]);
    const jumps = computeJumps(routes);
    assert.strictEqual(jumps.length, 1);
    assert.strictEqual(jumps[0].lo, 40 - JUMP_R);
    assert.strictEqual(jumps[0].hi, 40 + 2 * JUMP_R - 1 + JUMP_R);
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

  test('a crossing within JUMP_R of a corner on the horizontal edge\'s run jumps on the vertical run instead (bw-gkqm.9)', () => {
    // h's own run goes from x=0 to x=20 (a corner at 20), then turns; a crossing right at x=18 is
    // within JUMP_R (5) of that corner: no room on h, so v -- with room at y 50 -- takes the arc.
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 20, y: 50 }), flat({ x: 20, y: 50 }, { x: 20, y: 80 }))],
      ['v', route(flat({ x: 18, y: 0 }, { x: 18, y: 100 }))],
    ]);
    assert.deepStrictEqual(computeJumps(routes), [{ keys: ['v'], axis: 'v', line: 18, lo: 50 - JUMP_R, hi: 50 + JUMP_R }]);
  });

  test('a crossing within JUMP_R of the horizontal run\'s own endpoint (start or the arrowhead dot) jumps on the vertical run instead (bw-gkqm.9)', () => {
    const x = 100 - (JUMP_R - 1);
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
      ['v', route(flat({ x, y: 0 }, { x, y: 100 }))],
    ]);
    assert.deepStrictEqual(computeJumps(routes), [{ keys: ['v'], axis: 'v', line: x, lo: 50 - JUMP_R, hi: 50 + JUMP_R }]);
  });

  test('no jump at all when neither run has room: a corner of each within JUMP_R of the crossing', () => {
    const routes = new Map<string, Route>([
      ['h', route(flat({ x: 0, y: 50 }, { x: 20, y: 50 }), flat({ x: 20, y: 50 }, { x: 20, y: 80 }))],
      ['v', route(flat({ x: 18, y: 0 }, { x: 18, y: 52 }), flat({ x: 18, y: 52 }, { x: 60, y: 52 }))],
    ]);
    assert.deepStrictEqual(computeJumps(routes), []);
  });

  test('pathWithJumps bows a vertical arc to the right, going down or up (bw-gkqm.9)', () => {
    const down = route(flat({ x: 18, y: 0 }, { x: 18, y: 100 }));
    const up = route(flat({ x: 18, y: 100 }, { x: 18, y: 0 }));
    const j = [{ keys: ['v'], axis: 'v' as const, line: 18, lo: 45, hi: 55 }];
    assert.strictEqual(pathWithJumps('v', down, j), 'M 18 0 L 18 45 A 5 5 0 0 1 18 55 L 18 100');
    assert.strictEqual(pathWithJumps('v', up, j), 'M 18 100 L 18 55 A 5 5 0 0 0 18 45 L 18 0');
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
    // 'v' is a cross-epic edge from card A (right edge at x=CARD_W) to card B (left edge x=600); its full
    // route has a vertical at x=50 that crosses 'h' -- but that route is only drawn when expanded.
    const cards = new Map<string, PlacedTile>([
      ['A', { x: 0, y: 200 }],
      ['B', { x: 600, y: 400 }],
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
      assert.deepStrictEqual(drawn.get('A>B#from')!.segments.map((s) => [s.p0, s.p3]), [[{ x: CARD_W, y: 200 + CARD_H / 2 }, { x: CARD_W + STUB_LEN, y: 200 + CARD_H / 2 }]]);
      assert.deepStrictEqual(drawn.get('A>B#to')!.segments.map((s) => [s.p0, s.p3]), [[{ x: 600, y: 400 + CARD_H / 2 }, { x: 600 - STUB_LEN, y: 400 + CARD_H / 2 }]]);
      assert.strictEqual(computeJumps(drawn).length, 0);
    });

    test('once expanded (hovered or on the selection path), its full path is drawn and the crossing jumps', () => {
      const drawn = drawnSkeletons(edges, routes, cards, () => true);
      assert.strictEqual(drawn.get('A>B'), routes.get('A>B'));
      assert.deepStrictEqual(computeJumps(drawn).map((j) => j.keys), [['h>i']]);
    });
  });

  test('pathWithJumps leaves an edge with no jumps on its own run exactly as routeEdge drew it', () => {
    const r = route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }));
    r.d = 'M 0 50 L 100 50';
    assert.strictEqual(pathWithJumps('h', r, []), r.d);
  });

  test('pathWithJumps bumps an arc into the horizontal run at the jump\'s span, leaving the rest of the path data untouched', () => {
    const r = route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }));
    const d = pathWithJumps('h', r, [{ keys: ['h'], axis: 'h', line: 50, lo: 45, hi: 55 }]);
    assert.strictEqual(d, 'M 0 50 L 45 50 A 5 5 0 0 1 55 50 L 100 50');
  });

  suite('a bundle crossing a vertical draws one arc jump (bw-gkqm.9)', () => {
    // Mates s>t1 and s>t2 ride one trunk along y=50 from x=0 to x=100, then split; an unrelated edge's
    // vertical at x=50 crosses the trunk. Before bundling-aware jumps, each mate got its own arc there.
    const routes = new Map<string, Route>([
      ['s>t1', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }), flat({ x: 100, y: 50 }, { x: 100, y: 0 }))],
      ['s>t2', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }), flat({ x: 100, y: 50 }, { x: 100, y: 120 }))],
      ['u>w', route(flat({ x: 50, y: -20 }, { x: 50, y: 150 }))],
    ]);

    test('one jump at x 45..55 on y 50, carried by both mates', () => {
      const jumps = computeJumps(routes);
      assert.strictEqual(jumps.length, 1);
      assert.deepStrictEqual(jumps[0], { keys: ['s>t1', 's>t2'], axis: 'h', line: 50, lo: 50 - JUMP_R, hi: 50 + JUMP_R });
    });

    test('each mate draws that same arc, so the trunk shows one bump', () => {
      const jumps = computeJumps(routes);
      const arc = 'L 45 50 A 5 5 0 0 1 55 50';
      assert.ok(pathWithJumps('s>t1', routes.get('s>t1')!, jumps).includes(arc));
      assert.ok(pathWithJumps('s>t2', routes.get('s>t2')!, jumps).includes(arc));
    });

    test('a horizontal crossing a vertical bundle (two mates on one x) gets one arc, not two', () => {
      const vBundle = new Map<string, Route>([
        ['h', route(flat({ x: 0, y: 50 }, { x: 100, y: 50 }))],
        ['p>q1', route(flat({ x: 50, y: 0 }, { x: 50, y: 100 }), flat({ x: 50, y: 100 }, { x: 80, y: 100 }))],
        ['p>q2', route(flat({ x: 50, y: 0 }, { x: 50, y: 130 }), flat({ x: 50, y: 130 }, { x: 80, y: 130 }))],
      ]);
      const jumps = computeJumps(vBundle);
      assert.deepStrictEqual(jumps, [{ keys: ['h'], axis: 'h', line: 50, lo: 45, hi: 55 }]);
    });
  });

  test('pathWithJumps bows the arc upward on a right-to-left run too', () => {
    const r = route(flat({ x: 100, y: 50 }, { x: 0, y: 50 }));
    const d = pathWithJumps('h', r, [{ keys: ['h'], axis: 'h', line: 50, lo: 45, hi: 55 }]);
    assert.strictEqual(d, 'M 100 50 L 55 50 A 5 5 0 0 0 45 50 L 0 50');
  });
});
