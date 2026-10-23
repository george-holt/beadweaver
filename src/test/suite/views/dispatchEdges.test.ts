import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend } from '../../../backend/bdBackend';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { CARD_H, CARD_W, LANE_COLUMN_X, LaneInput, PlacedLane, PlacedTile, buildLanesView, laneInputs, layoutLanes } from '../../../views/dispatchGraphModel';
import { CORNER_R, EDGE_MARGIN, MIN_SEPARATION, Route, Seg, fromStub, routeEdge, routeEdges, toStub } from '../../../views/dispatchEdges';
import { pairAmbiguity, scoreFixture } from '../../../views/edgeMetrics';
import { buildEdgeFixtures } from '../../fixtures/edges/fixtures';
import { LIVE_SESSIONS, NOW } from '../dispatch/model/fixture';

// Compiled to out/test/suite/views; the fixture stays under src/.
const FIXTURES = path.resolve(__dirname, '../../../../src/test/fixtures');
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };

type Pt = { x: number; y: number };

function at(s: Seg, t: number): Pt {
  const u = 1 - t;
  const f = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { x: f(s.p0.x, s.p1.x, s.p2.x, s.p3.x), y: f(s.p0.y, s.p1.y, s.p2.y, s.p3.y) };
}

/** Points along every segment, at most 2px apart (the control polygon's length bounds the arc length). */
function samples(route: Route): Pt[] {
  const out: Pt[] = [];
  for (const s of route.segments) {
    const len = Math.hypot(s.p1.x - s.p0.x, s.p1.y - s.p0.y) + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y) + Math.hypot(s.p3.x - s.p2.x, s.p3.y - s.p2.y);
    const n = Math.max(2, Math.ceil(len / 1));
    for (let i = 0; i <= n; i++) {
      out.push(at(s, i / n));
    }
  }
  return out;
}

/** Samples strictly inside any card grown by EDGE_MARGIN (the edge's own two cards get no margin: it touches them at its ends). */
function violations(route: Route, cards: ReadonlyMap<string, PlacedTile>, from: string, to: string): string[] {
  const bad: string[] = [];
  for (const p of samples(route)) {
    for (const [id, c] of cards) {
      const m = id === from || id === to ? 0 : EDGE_MARGIN;
      if (p.x > c.x - m + 1e-6 && p.x < c.x + CARD_W + m - 1e-6 && p.y > c.y - m + 1e-6 && p.y < c.y + CARD_H + m - 1e-6) {
        bad.push(`${from}>${to} at ${p.x.toFixed(1)},${p.y.toFixed(1)} inside ${id}`);
        break;
      }
    }
  }
  return bad;
}

function checkAll(cards: ReadonlyMap<string, PlacedTile>, edges: { from: string; to: string }[]): string[] {
  return edges.flatMap((e) => violations(routeEdge(e.from, e.to, cards), cards, e.from, e.to));
}

/**
 * Whether any orthogonal path joins `from`'s exit to `to`'s entry clear of every card's margin box
 * (the edge's own two cards: their bare box) -- an oracle independent of the router (bw-gkqm.3).
 * Every box edge is a grid line, so each cell between consecutive lines is wholly inside some box or
 * wholly free, and a flood fill over free cells is exact. At EDGE_MARGIN=12 a middle-row card's
 * attachment point can be walled in on all four sides; no router can reach it, so the exhaustive
 * tests below skip exactly those pairs (and pin which ones).
 */
function connected(cards: ReadonlyMap<string, PlacedTile>, from: string, to: string): boolean {
  const boxes = [...cards].map(([id, c]) => {
    const m = id === from || id === to ? 0 : EDGE_MARGIN;
    return { x0: c.x - m, x1: c.x + CARD_W + m, y0: c.y - m, y1: c.y + CARD_H + m };
  });
  const f = cards.get(from)!;
  const t = cards.get(to)!;
  const a = { x: f.x + CARD_W, y: f.y + CARD_H / 2 };
  const b = { x: t.x, y: t.y + CARD_H / 2 };
  const lines = (vals: number[]): number[] => {
    const s = [...new Set(vals)].sort((p, q) => p - q);
    return [s[0] - 1, ...s, s[s.length - 1] + 1];
  };
  const xs = lines([...boxes.flatMap((r) => [r.x0, r.x1]), a.x, b.x]);
  const ys = lines([...boxes.flatMap((r) => [r.y0, r.y1]), a.y, b.y]);
  const free = (i: number, j: number): boolean => {
    const cx = (xs[i] + xs[i + 1]) / 2;
    const cy = (ys[j] + ys[j + 1]) / 2;
    return !boxes.some((r) => cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1);
  };
  const ai = xs.indexOf(a.x);
  const aj = ys.indexOf(a.y);
  const bi = xs.indexOf(b.x) - 1;
  const bj = ys.indexOf(b.y);
  const key = (i: number, j: number): number => i * ys.length + j;
  const goals = new Set([key(bi, bj - 1), key(bi, bj)].filter((k) => free(Math.floor(k / ys.length), k % ys.length)));
  const queue: Array<[number, number]> = [[ai, aj - 1], [ai, aj]].filter(([i, j]) => free(i, j)) as Array<[number, number]>;
  const seen = new Set(queue.map(([i, j]) => key(i, j)));
  while (queue.length > 0) {
    const [i, j] = queue.pop()!;
    if (goals.has(key(i, j))) {
      return true;
    }
    for (const [ni, nj] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
      if (ni >= 0 && nj >= 0 && ni < xs.length - 1 && nj < ys.length - 1 && !seen.has(key(ni, nj)) && free(ni, nj)) {
        seen.add(key(ni, nj));
        queue.push([ni, nj]);
      }
    }
  }
  return false;
}

/** The flat run across a skipped column (the only straight piece spanning a card plus both pads). */
const runs = (r: Route): Seg[] => r.segments.filter((s) => s.flat && s.p3.x - s.p0.x === CARD_W + 12);

const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);

suite('connected: the sealed-pair oracle the exhaustive tests skip by (bw-gkqm.3)', () => {
  const grid = (): Map<string, PlacedTile> => layoutLanes([{ id: 'a', columns: [ids('r', 3), ids('f', 3), ids('n', 3), ids('l', 3)], plan: [] }]).cards;

  test('r0>f1 in a 3-row grid is sealed: f1\'s entry is walled in by f0, f2 and r1\'s margins', () => {
    assert.strictEqual(connected(grid(), 'r0', 'f1'), false);
  });

  test('r1>f1 (same row, straight across the gutter) is connected', () => {
    assert.strictEqual(connected(grid(), 'r1', 'f1'), true);
  });

  test('r0>n0 (skipping a column over the top of the grid) is connected', () => {
    assert.strictEqual(connected(grid(), 'r0', 'n0'), true);
  });
});

suite('routeEdge: rev-4 §2 Edges', () => {
  const grid = (): Map<string, PlacedTile> => layoutLanes([{ id: 'a', columns: [ids('r', 3), ids('f', 3), ids('n', 3), ids('l', 3)], plan: [] }]).cards;

  test('starts at the blocker right edge mid-height, ends at the dependent left edge mid-height', () => {
    const cards = grid();
    const r = routeEdge('r0', 'f1', cards);
    const from = cards.get('r0')!;
    const to = cards.get('f1')!;
    assert.deepStrictEqual(r.segments[0].p0, { x: from.x + CARD_W, y: from.y + CARD_H / 2 });
    assert.deepStrictEqual(r.end, { x: to.x, y: to.y + CARD_H / 2 });
    assert.deepStrictEqual(r.segments[r.segments.length - 1].p3, r.end);
  });

  test('adjacent columns: one cubic with dx = max(8, (tx-sx)*0.5) and horizontal tangents', () => {
    const cards = grid();
    const r = routeEdge('f0', 'n0', cards);
    const sx = cards.get('f0')!.x + CARD_W;
    const tx = cards.get('n0')!.x;
    const y = cards.get('f0')!.y + CARD_H / 2;
    const dx = Math.max(8, (tx - sx) * 0.5);
    assert.strictEqual(r.segments.length, 1);
    assert.strictEqual(r.d, `M ${sx} ${y} C ${sx + dx} ${y}, ${tx - dx} ${y}, ${tx} ${y}`);
  });

  test('skipping a column runs flat between cx-6 and cx+CW+6', () => {
    const cards = grid();
    const flat = runs(routeEdge('r1', 'n1', cards));
    assert.strictEqual(flat.length, 1);
    assert.strictEqual(flat[0].p0.x, LANE_COLUMN_X[1] - 6);
    assert.strictEqual(flat[0].p3.x, LANE_COLUMN_X[1] + CARD_W + 6);
    assert.strictEqual(flat[0].p0.y, flat[0].p3.y);
  });

  test('the free y keeps the current y when clear, else clears the blocking card by the margin (bw-gkqm.3: one of several lanes above or below it, not only the nearest)', () => {
    const cards = new Map<string, PlacedTile>([
      ['a', { x: LANE_COLUMN_X[0], y: 100 }],
      ['b', { x: LANE_COLUMN_X[2], y: 100 }],
    ]);
    assert.strictEqual(runs(routeEdge('a', 'b', cards))[0].p0.y, 133);
    cards.set('between', { x: LANE_COLUMN_X[1], y: 100 });
    const y = runs(routeEdge('a', 'b', cards))[0].p0.y;
    assert.ok(y <= 100 - EDGE_MARGIN || y >= 100 + CARD_H + EDGE_MARGIN, `got ${y}`);
  });

  test('the default edge never crosses a card: every forward pair in a full grid', () => {
    const cards = grid();
    const all = [...cards.keys()];
    const edges = all.flatMap((f) => all.filter((t) => cards.get(t)!.x > cards.get(f)!.x).map((t) => ({ from: f, to: t })));
    assert.ok(edges.length > 40, `edges ${edges.length}`);
    // bw-gkqm.3: exactly the pairs touching a middle row's own attachment point are sealed at EDGE_MARGIN=12.
    const sealed = edges.filter((e) => !connected(cards, e.from, e.to)).map((e) => `${e.from}>${e.to}`);
    assert.deepStrictEqual(sealed, ['r0>f1', 'r1>f0', 'r1>f2', 'r1>n0', 'r1>n1', 'r1>n2', 'r1>l0', 'r1>l1', 'r1>l2', 'r2>f1']);
    assert.deepStrictEqual(checkAll(cards, edges.filter((e) => connected(cards, e.from, e.to))), []);
  });

  test('the converted scenario fixture: every routed edge clears every card', () => {
    const issues: Issue[] = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'scenario-v3.issues.json'), 'utf8'));
    const view = buildLanesView(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS), {});
    const cards = layoutLanes(laneInputs(view, true)).cards;
    const edges = view.edges.filter((e) => cards.has(e.from) && cards.has(e.to));
    assert.ok(edges.length > 0, 'the fixture has edges');
    assert.deepStrictEqual(checkAll(cards, edges), []);
  });

  test('a dense synthetic fixture (three lanes, band cards, long skips, steep drops) clears every card', () => {
    const lanes: LaneInput[] = ['a', 'b', 'c'].map((l) => ({
      id: l,
      columns: [ids(`${l}r`, 7), ids(`${l}f`, 6), ids(`${l}n`, 8), ids(`${l}l`, 5)],
      plan: ids(`${l}p`, 6),
    }));
    const cards = layoutLanes(lanes).cards;
    const all = [...cards.keys()];
    const edges: { from: string; to: string }[] = [];
    all.forEach((f, i) => {
      all
        .filter((t) => cards.get(t)!.x > cards.get(f)!.x)
        .forEach((t, j) => {
          if ((i * 7 + j * 3) % 5 === 0) {
            edges.push({ from: f, to: t });
          }
        });
    });
    assert.ok(edges.length > 200, `edges ${edges.length}`);
    // bw-gkqm.3: skip only pairs the oracle proves sealed, and pin how many, so a regression can't hide in the skip.
    const open = edges.filter((e) => connected(cards, e.from, e.to));
    assert.strictEqual(edges.length - open.length, 230, 'sealed pairs');
    assert.deepStrictEqual(checkAll(cards, open), []);
  });

  test('edgeCrossesCard: a backward edge whose two cards share a column clears both (bw-gkqm.1)', () => {
    // demo-cli3 blocks demo-cli5 and both land in the same Next/Later bucket (same column), one row
    // apart: the dependent (cli5) above its own blocker (cli3). backward()'s clear-row search used to
    // measure only the two cards' mid-heights, not their full extent, so the row it picked could land
    // inside one of the very two cards the edge connects.
    const cards = new Map<string, PlacedTile>([
      ['dependent', { x: LANE_COLUMN_X[2], y: 100 }],
      ['blocker', { x: LANE_COLUMN_X[2], y: 174 }],
    ]);
    assert.ok(cards.get('dependent')!.x === cards.get('blocker')!.x, 'premise: same column');
    assert.deepStrictEqual(checkAll(cards, [{ from: 'blocker', to: 'dependent' }]), []);
  });

  test('edgeCrossesCard: no routed edge in the demo-complex fixture (the dispatch-graph-v4 capture scenario) crosses a card', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-edges-'));
    fs.mkdirSync(path.join(root, '.beads'));
    const COMPLEX = path.join(FIXTURES, 'bd-ready-complex');
    const backend = new BdBackend(root, async (args) => ({ stdout: fs.readFileSync(path.join(COMPLEX, args[0] === 'ready' ? 'ready.json' : 'list.json'), 'utf8') }));
    const issues = await backend.list();
    const model = deriveDispatch({ issues, liveSessions: new Set(), now: Date.parse('2026-10-10T00:00:00Z') }, PREFS);
    const view = buildLanesView(model, {});
    const cards = layoutLanes(laneInputs(view, true)).cards;
    const edges = view.edges.filter((e) => cards.has(e.from) && cards.has(e.to));
    assert.ok(edges.length > 0, 'the fixture has edges');
    assert.ok(
      edges.some((e) => cards.get(e.from)!.x === cards.get(e.to)!.x),
      'premise: the fixture has a same-column edge (demo-cli3 > demo-cli5), the shape that reproduced the strike-through',
    );
    assert.deepStrictEqual(checkAll(cards, edges), []);
  });

  test('a backward edge (dependent in an earlier column than its blocker, via Needs planning) clears every card', () => {
    const cards = layoutLanes([{ id: 'a', columns: [ids('r', 3), ids('f', 3), ids('n', 3), ids('l', 3)], plan: ids('p', 10) }]).cards;
    // Band cards cycle column n%4 regardless of row: p6 is column 2 row 1; p0 is column 0 row 0 — p6 blocking
    // p0 is a dependent two columns earlier than its blocker, with p1-p5 occupying the columns between.
    assert.ok(cards.get('p6')!.x > cards.get('p0')!.x, 'fixture must actually be backward');
    const edges = [
      { from: 'p6', to: 'p0' },
      { from: 'p9', to: 'p2' },
      { from: 'p5', to: 'p1' },
    ];
    assert.deepStrictEqual(checkAll(cards, edges), []);
  });
});

suite("crossEpicStubs: at rest, a cross-epic edge's stubs never reach another lane's band (bw-gkqm.4)", () => {
  const laneOfY = (lanes: readonly PlacedLane[], y: number): string | undefined => lanes.find((l) => y >= l.y && y < l.y + l.height)?.id;

  test('every cross-epic edge across every edge-gallery fixture (bw-gkqm.2): both stubs stay inside their own end\'s lane', () => {
    let crossChecked = 0;
    for (const fixture of buildEdgeFixtures()) {
      for (const e of fixture.edges) {
        if (!fixture.cards.has(e.from) || !fixture.cards.has(e.to)) {
          continue;
        }
        const fromLane = laneOfY(fixture.lanes, fixture.cards.get(e.from)!.y);
        const toLane = laneOfY(fixture.lanes, fixture.cards.get(e.to)!.y);
        if (fromLane === undefined || toLane === undefined || fromLane === toLane) {
          continue; // within one lane: not this bead's concern (bw-gkqm.3's clearance covers it).
        }
        crossChecked++;
        const fromLabel = fromStub(e.from, fixture.cards).label;
        const toLabel = toStub(e.to, fixture.cards).label;
        for (const other of fixture.lanes.filter((l) => l.id !== fromLane)) {
          assert.ok(!(fromLabel.y >= other.y && fromLabel.y < other.y + other.height), `${fixture.name}: ${e.from}>${e.to}'s from-stub reaches lane ${other.id}`);
        }
        for (const other of fixture.lanes.filter((l) => l.id !== toLane)) {
          assert.ok(!(toLabel.y >= other.y && toLabel.y < other.y + other.height), `${fixture.name}: ${e.from}>${e.to}'s to-stub reaches lane ${other.id}`);
        }
      }
    }
    assert.ok(crossChecked > 0, 'premise: at least one cross-epic edge exists across the gallery fixtures');
  });
});

suite('bundling: mates share a trunk and split visibly, unrelated edges never share a run (bw-gkqm.9)', () => {
  const X = LANE_COLUMN_X;
  /** The flat run across column `col` (cx-6 to cx+CW+6), as its y. */
  const runY = (r: Route, col: number): number | undefined => r.segments.find((s) => s.flat && s.p0.x === X[col] - 6 && s.p3.x === X[col] + CARD_W + 6 && s.p0.y === s.p3.y)?.p0.y;

  // s in In flight at y 100 (mid 133) fans out to t1 (Later, y 100) and t2 (Later, y 300), skipping Next, where card x
  // at y 120 blocks y 108..198. The nearest clear line across Next is x's top margin, y 108 (25px off, against 65 below).
  // Before bundling, t1 took y 108 and t2 was pushed to a lane a few px above it: two near-parallel lines.
  const fanOut = (): Map<string, PlacedTile> =>
    new Map<string, PlacedTile>([
      ['s', { x: X[1], y: 100 }],
      ['x', { x: X[2], y: 120 }],
      ['t1', { x: X[3], y: 100 }],
      ['t2', { x: X[3], y: 300 }],
    ]);
  const ends = (s: Seg): [boolean, Pt, Pt] => [s.flat, s.p0, s.p3];

  test('AC1: a fan-out shares one trunk -- the same segments up to and across Next at y 108, not parallel lines', () => {
    const routes = routeEdges([{ from: 's', to: 't1' }, { from: 's', to: 't2' }], fanOut());
    const a = routes.get('s>t1')!;
    const b = routes.get('s>t2')!;
    assert.strictEqual(runY(a, 2), 108);
    assert.strictEqual(runY(b, 2), 108);
    // Up s's right edge to 118, round onto y 108 (radius CORNER_R = 10), along it to Next's left pad, then across Next to 738.
    assert.deepStrictEqual(
      a.segments.slice(0, 4).map(ends),
      [
        [true, { x: 446, y: 133 }, { x: 446, y: 108 + CORNER_R }],
        [false, { x: 446, y: 108 + CORNER_R }, { x: 446 + CORNER_R, y: 108 }],
        [true, { x: 446 + CORNER_R, y: 108 }, { x: 518, y: 108 }],
        [true, { x: 518, y: 108 }, { x: 738, y: 108 }],
      ],
    );
    assert.deepStrictEqual(b.segments.slice(0, 4), a.segments.slice(0, 4));
    assert.strictEqual(pairAmbiguity({ from: 's', to: 't1', route: a }, { from: 's', to: 't2', route: b }), undefined);
  });

  test('AC2: the split is rounded and sits where the paths diverge -- t2 turns off at x 798, the last x clear of t1\'s card margin', () => {
    const routes = routeEdges([{ from: 's', to: 't1' }, { from: 's', to: 't2' }], fanOut());
    const a = routes.get('s>t1')!;
    const b = routes.get('s>t2')!;
    const turn = X[3] - EDGE_MARGIN; // 798: one px further and t2's drop would be inside t1's margin.
    // Both still ride y 108 past Next (t1 on to 800, where it curves down to its own card); t2 leaves at 788 on a
    // radius-10 curve down to x 798.
    assert.deepStrictEqual(ends(a.segments[4]), [true, { x: 738, y: 108 }, { x: X[3] - CORNER_R, y: 108 }]);
    assert.deepStrictEqual(ends(b.segments[4]), [true, { x: 738, y: 108 }, { x: turn - CORNER_R, y: 108 }]);
    assert.deepStrictEqual(ends(b.segments[5]), [false, { x: turn - CORNER_R, y: 108 }, { x: turn, y: 108 + CORNER_R }]);
    // Its last corner has only 12px of run left before t2's card, so it rounds at half that: 6.
    assert.deepStrictEqual(ends(b.segments[6]), [true, { x: turn, y: 108 + CORNER_R }, { x: turn, y: 333 - 6 }]);
  });

  test('AC2: a merge is not pulled early -- a mate 200px below the trunk keeps its own line until the last gutter', () => {
    const cards = new Map<string, PlacedTile>([
      ['s1', { x: X[0], y: 100 }],
      ['s2', { x: X[0], y: 300 }],
      ['t', { x: X[3], y: 100 }],
    ]);
    const routes = routeEdges([{ from: 's1', to: 't' }, { from: 's2', to: 't' }], cards);
    const b = routes.get('s2>t')!;
    assert.strictEqual(runY(b, 1), 333);
    assert.strictEqual(runY(b, 2), 333);
    const last = b.segments[b.segments.length - 1];
    assert.deepStrictEqual([last.flat, last.p0, last.p3], [false, { x: X[2] + CARD_W + 6, y: 333 }, { x: X[3], y: 133 }]);
  });

  // Three cards stacked in Next (y 120, 194, 268) leave one way past them on this side: above, at y <= 108 (120-12).
  // a (Ready, mid 133) and c (Ready, mid 207) both want that line across Next.
  const funnel = (): Map<string, PlacedTile> =>
    new Map<string, PlacedTile>([
      ['a', { x: X[0], y: 100 }],
      ['c', { x: X[0], y: 174 }],
      ['x1', { x: X[2], y: 120 }],
      ['x2', { x: X[2], y: 194 }],
      ['x3', { x: X[2], y: 268 }],
      ['b', { x: X[3], y: 100 }],
      ['d', { x: X[3], y: 174 }],
    ]);

  test('AC2: two unrelated edges through the same gap never share a run -- c takes y 98, MIN_SEPARATION above a\'s 108', () => {
    const cards = funnel();
    const routes = routeEdges([{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }], cards);
    const a = routes.get('a>b')!;
    const c = routes.get('c>d')!;
    assert.strictEqual(runY(a, 2), 108);
    assert.strictEqual(runY(c, 2), 108 - MIN_SEPARATION);
    assert.strictEqual(pairAmbiguity({ from: 'a', to: 'b', route: a }, { from: 'c', to: 'd', route: c }), undefined);
    assert.deepStrictEqual(checkAll(cards, [{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }]), []);
  });

  test('AC2: the same two sources as mates (one target) merge onto one line through that gap instead, on a rounded join', () => {
    const routes = routeEdges([{ from: 'a', to: 'b' }, { from: 'c', to: 'b' }], funnel());
    const a = routes.get('a>b')!;
    const c = routes.get('c>b')!;
    assert.strictEqual(runY(a, 2), 108);
    assert.strictEqual(runY(c, 2), 108);
    // c climbs In flight's right gutter at x 452 (In flight's right pad); a, coming along y 133, curves onto that same
    // vertical -- the merge, rounded -- and from y 118 on the two are one line. a's merge corner has only 15px of
    // vertical run before the next corner (133 to 118), so it rounds at half that: 7.5.
    const pad = X[1] + CARD_W + 6;
    assert.deepStrictEqual(ends(a.segments[2]), [false, { x: pad - 7.5, y: 133 }, { x: pad, y: 125.5 }]);
    assert.deepStrictEqual(ends(a.segments[3]), [true, { x: pad, y: 125.5 }, { x: pad, y: 108 + CORNER_R }]);
    assert.deepStrictEqual(ends(c.segments[2]), [false, { x: pad - CORNER_R, y: 207 }, { x: pad, y: 207 - CORNER_R }]);
    assert.deepStrictEqual(ends(c.segments[3]), [true, { x: pad, y: 207 - CORNER_R }, { x: pad, y: 108 + CORNER_R }]);
    assert.deepStrictEqual(c.segments.slice(4), a.segments.slice(4));
    assert.strictEqual(pairAmbiguity({ from: 'a', to: 'b', route: a }, { from: 'c', to: 'b', route: c }), undefined);
  });
});

/**
 * Crossings recorded for each gallery fixture by bw-gkqm.2 (docs/design/dispatch-views.md "Edge quality baseline"):
 * the ceiling. bw-gkqm.9 counts crossing *places*, not pairs, against these same numbers -- a place is never more than
 * the pairs crossing there, so holding places to the old pair counts is no looser.
 */
const CROSSINGS_BASELINE: Record<string, number> = {
  'today-scenario': 8,
  'cross-epic-fanout': 22,
  'deep-chain': 0,
  'fan-in-10': 0,
  'narrow-gutter': 0,
};

suite('edgeQuality: gallery fixtures score clean at the raised margin (bw-gkqm.3, bw-gkqm.9)', () => {
  for (const fixture of buildEdgeFixtures()) {
    test(`${fixture.name}: no ambiguous pairs, every right-angle crossing arced, >=12px clearance, no more crossing places than the baseline`, () => {
      const score = scoreFixture(fixture.name, fixture.cards, fixture.edges);
      assert.strictEqual(score.ambiguity, 0, `${fixture.name}: ${score.ambiguity} ambiguous pairs`);
      assert.strictEqual(score.unjumped, 0, `${fixture.name}: ${score.unjumped} right-angle crossings without an arc`);
      assert.ok(score.minClearance >= EDGE_MARGIN, `${fixture.name}: minClearance ${score.minClearance} < ${EDGE_MARGIN}`);
      const baseline = CROSSINGS_BASELINE[fixture.name];
      assert.ok(score.crossings <= baseline, `${fixture.name}: ${score.crossings} crossings > baseline ${baseline}`);
    });
  }
});
