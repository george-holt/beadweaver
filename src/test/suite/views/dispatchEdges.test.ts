import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend } from '../../../backend/bdBackend';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { CARD_H, CARD_W, GRAPH_SCALE, LANE_COLUMN_X, LaneInput, PlacedLane, PlacedTile, buildLanesView, laneInputs, layoutLanes } from '../../../views/dispatchGraphModel';
import { CORNER_R, EDGE_MARGIN, MIN_SEPARATION, RUN_PAD, Route, Seg, approachZones, fromStub, routeEdge, routeEdges, toStub } from '../../../views/dispatchEdges';
import { minClearance, ownBorderRuns, pairAmbiguity, scoreFixture, zoneClearance } from '../../../views/edgeMetrics';
import { buildEdgeFixtures } from '../../fixtures/edges/fixtures';
import { LIVE_SESSIONS, NOW } from '../dispatch/model/fixture';

// Compiled to out/test/suite/views; the fixture stays under src/.
const FIXTURES = path.resolve(__dirname, '../../../../src/test/fixtures');
/** bw-hgdz: every hand-placed coordinate below is its rev-4 number times the canvas scale; routing scales with it. */
const S = GRAPH_SCALE;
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

/** The 14px Ready->In-flight gutter, the only one narrower than two margins (bw-gkqm.8). */
const NARROW = { lo: LANE_COLUMN_X[0] + CARD_W, hi: LANE_COLUMN_X[1] };

/**
 * Samples strictly inside any card grown by EDGE_MARGIN (the edge's own two cards get no margin: it touches them at
 * its ends). bw-gkqm.8: when the narrow gutter is the edge's own approach -- its blocker's right edge or its
 * dependent's left edge is one of the gutter's walls -- the sides of the cards lining it get half its width, 7px.
 */
function violations(route: Route, cards: ReadonlyMap<string, PlacedTile>, from: string, to: string): string[] {
  const bad: string[] = [];
  const zone = cards.get(from)!.x + CARD_W === NARROW.lo || cards.get(to)!.x === NARROW.hi;
  const half = (NARROW.hi - NARROW.lo) / 2;
  for (const p of samples(route)) {
    for (const [id, c] of cards) {
      const m = id === from || id === to ? 0 : EDGE_MARGIN;
      const left = zone && m > 0 && c.x === NARROW.hi ? half : m;
      const right = zone && m > 0 && c.x + CARD_W === NARROW.lo ? half : m;
      if (p.x > c.x - left + 1e-6 && p.x < c.x + CARD_W + right - 1e-6 && p.y > c.y - m + 1e-6 && p.y < c.y + CARD_H + m - 1e-6) {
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

/** The flat run across a skipped column (the only straight piece spanning a card plus both pads). */
const runs = (r: Route): Seg[] => r.segments.filter((s) => s.flat && s.p3.x - s.p0.x === CARD_W + 2 * RUN_PAD);

const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);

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

  test('adjacent columns: a stub out across the margin, one cubic with dx = max(8, (tx-sx)*0.5) and horizontal tangents, a stub in (bw-gkqm.8)', () => {
    const cards = grid();
    const r = routeEdge('f0', 'n0', cards);
    const sx = cards.get('f0')!.x + CARD_W + EDGE_MARGIN;
    const tx = cards.get('n0')!.x - EDGE_MARGIN;
    const y = cards.get('f0')!.y + CARD_H / 2;
    const dx = Math.max(8, (tx - sx) * 0.5);
    assert.strictEqual(r.segments.length, 3);
    assert.strictEqual(r.d, `M ${sx - EDGE_MARGIN} ${y} L ${sx} ${y} C ${sx + dx} ${y}, ${tx - dx} ${y}, ${tx} ${y} L ${tx + EDGE_MARGIN} ${y}`);
  });

  test('skipping a column runs flat between cx-6 and cx+CW+6', () => {
    const cards = grid();
    const flat = runs(routeEdge('r1', 'n1', cards));
    assert.strictEqual(flat.length, 1);
    assert.strictEqual(flat[0].p0.x, LANE_COLUMN_X[1] - RUN_PAD);
    assert.strictEqual(flat[0].p3.x, LANE_COLUMN_X[1] + CARD_W + RUN_PAD);
    assert.strictEqual(flat[0].p0.y, flat[0].p3.y);
  });

  test('the free y keeps the current y when clear, else clears the blocking card by the margin (bw-gkqm.3: one of several lanes above or below it, not only the nearest)', () => {
    const cards = new Map<string, PlacedTile>([
      ['a', { x: LANE_COLUMN_X[0], y: 100 * S }],
      ['b', { x: LANE_COLUMN_X[2], y: 100 * S }],
    ]);
    assert.strictEqual(runs(routeEdge('a', 'b', cards))[0].p0.y, 133 * S);
    cards.set('between', { x: LANE_COLUMN_X[1], y: 100 * S });
    const y = runs(routeEdge('a', 'b', cards))[0].p0.y;
    assert.ok(y <= 100 * S - EDGE_MARGIN || y >= 100 * S + CARD_H + EDGE_MARGIN, `got ${y}`);
  });

  test('the default edge never crosses a card: every forward pair in a full grid', () => {
    const cards = grid();
    const all = [...cards.keys()];
    const edges = all.flatMap((f) => all.filter((t) => cards.get(t)!.x > cards.get(f)!.x).map((t) => ({ from: f, to: t })));
    assert.ok(edges.length > 40, `edges ${edges.length}`);
    assert.deepStrictEqual(checkAll(cards, edges), []);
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
    assert.deepStrictEqual(checkAll(cards, edges), []);
  });

  test('edgeCrossesCard: a backward edge whose two cards share a column clears both (bw-gkqm.1)', () => {
    // demo-cli3 blocks demo-cli5 and both land in the same Next/Later bucket (same column), one row
    // apart: the dependent (cli5) above its own blocker (cli3). backward()'s clear-row search used to
    // measure only the two cards' mid-heights, not their full extent, so the row it picked could land
    // inside one of the very two cards the edge connects.
    const cards = new Map<string, PlacedTile>([
      ['dependent', { x: LANE_COLUMN_X[2], y: 100 * S }],
      ['blocker', { x: LANE_COLUMN_X[2], y: 174 * S }],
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

suite('approach zones and own borders: the sealed pocket opened, never along an own card (bw-gkqm.8)', () => {
  // Three rows of Ready (x 16..224) and In flight (x 238..446) across the 14px gutter, plus two of Next (x 524), on
  // bw-gkqm.3's 74px rows (the layout now spaces rows 90 apart, but this pins the zone rule on the shape that proved
  // it): at EDGE_MARGIN f1's entry (238, 207) is walled in by f0's and f2's margins above and below, r1's reaching
  // across the gutter to x 236, and f1 itself.
  const pocket = (): Map<string, PlacedTile> =>
    new Map<string, PlacedTile>([
      ['r0', { x: LANE_COLUMN_X[0], y: 100 * S }],
      ['r1', { x: LANE_COLUMN_X[0], y: 174 * S }],
      ['r2', { x: LANE_COLUMN_X[0], y: 248 * S }],
      ['f0', { x: LANE_COLUMN_X[1], y: 100 * S }],
      ['f1', { x: LANE_COLUMN_X[1], y: 174 * S }],
      ['f2', { x: LANE_COLUMN_X[1], y: 248 * S }],
      ['n0', { x: LANE_COLUMN_X[2], y: 100 * S }],
      ['n1', { x: LANE_COLUMN_X[2], y: 174 * S }],
    ]);
  const ends = (s: Seg): [boolean, Pt, Pt] => [s.flat, s.p0, s.p3];
  const own = (e: string): Set<string> => new Set(e.split('>'));

  test('AC2: r0>f1 runs down the gutter centre, x 231, 7px (half the gutter) from r1 and f0, on a stub at both ends', () => {
    const cards = pocket();
    const r = routeEdge('r0', 'f1', cards);
    // Both stubs cross the zone side's 7px margin, so both tips are x 231 -- the only free vertical between r1's
    // relaxed margin (224+7) and f0's (238-7) -- and the hop is the straight drop between them, from r0's mid 133 to
    // f1's mid 207. Each joint with a stub rounds at what leaves RUN_PAD of the 7px stub straight: 1.
    assert.deepStrictEqual(r.segments.map(ends), [
      [true, { x: 224 * S, y: 133 * S }, { x: 230 * S, y: 133 * S }],
      [false, { x: 230 * S, y: 133 * S }, { x: 231 * S, y: 134 * S }],
      [true, { x: 231 * S, y: 134 * S }, { x: 231 * S, y: 206 * S }],
      [false, { x: 231 * S, y: 206 * S }, { x: 232 * S, y: 207 * S }],
      [true, { x: 232 * S, y: 207 * S }, { x: 238 * S, y: 207 * S }],
    ]);
    const zones = approachZones(cards.get('r0')!, cards.get('f1')!);
    assert.deepStrictEqual(zones, [{ lo: 224 * S, hi: 238 * S, margin: 7 * S }]);
    assert.strictEqual(zoneClearance(r, cards, own('r0>f1'), zones), 7 * S);
    assert.strictEqual(minClearance(r, cards, own('r0>f1'), 1, zones), Infinity, 'the whole route lies in the gutter');
  });

  test('AC2: r0>n1 keeps 7px inside the gutter and the full 12px once out of it -- its run over In flight sits on f0\'s top margin, y 88', () => {
    const cards = pocket();
    const r = routeEdge('r0', 'n1', cards);
    const zones = approachZones(cards.get('r0')!, cards.get('n1')!);
    // Only the gutter beside r0 is a zone: the 78px In flight->Next gutter is wider than two margins.
    assert.deepStrictEqual(zones, [{ lo: 224 * S, hi: 238 * S, margin: 7 * S }]);
    assert.strictEqual(runs(r)[0].p0.y, 100 * S - EDGE_MARGIN);
    assert.strictEqual(zoneClearance(r, cards, own('r0>n1'), zones), 7 * S);
    assert.strictEqual(minClearance(r, cards, own('r0>n1'), 1, zones), EDGE_MARGIN);
  });

  test('AC2: an edge with no zone of its own gets no relaxation -- f0>n0 keeps 12px from Ready\'s cards, not 7', () => {
    assert.deepStrictEqual(approachZones(pocket().get('f0')!, pocket().get('n0')!), []);
  });

  test('AC3: every route in the pocket leaves its blocker on a straight run of >= RUN_PAD heading right, enters its dependent on one, and never runs along an own card\'s border', () => {
    const cards = pocket();
    const all = [...cards.keys()];
    const edges = all.flatMap((f) => all.filter((t) => cards.get(t)!.x > cards.get(f)!.x).map((t) => ({ from: f, to: t })));
    for (const e of edges) {
      const r = routeEdge(e.from, e.to, cards);
      const from = cards.get(e.from)!;
      const to = cards.get(e.to)!;
      const first = r.segments[0];
      const last = r.segments[r.segments.length - 1];
      const exit = { x: from.x + CARD_W, y: from.y + CARD_H / 2 };
      const entry = { x: to.x, y: to.y + CARD_H / 2 };
      assert.ok(first.flat && first.p0.x === exit.x && first.p0.y === exit.y && first.p3.y === exit.y && first.p3.x - exit.x >= RUN_PAD, `${e.from}>${e.to} first ${JSON.stringify(ends(first))}`);
      assert.ok(last.flat && last.p3.x === entry.x && last.p3.y === entry.y && last.p0.y === entry.y && entry.x - last.p0.x >= RUN_PAD, `${e.from}>${e.to} last ${JSON.stringify(ends(last))}`);
      assert.strictEqual(ownBorderRuns(r, from, to), 0, `${e.from}>${e.to}`);
    }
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
  const runY = (r: Route, col: number): number | undefined => r.segments.find((s) => s.flat && s.p0.x === X[col] - RUN_PAD && s.p3.x === X[col] + CARD_W + RUN_PAD && s.p0.y === s.p3.y)?.p0.y;

  // s in In flight at y 100 (mid 133) fans out to t1 (Later, y 100) and t2 (Later, y 300), skipping Next, where card x
  // at y 120 blocks y 108..198. The nearest clear line across Next is x's top margin, y 108 (25px off, against 65 below).
  // Before bundling, t1 took y 108 and t2 was pushed to a lane a few px above it: two near-parallel lines.
  const fanOut = (): Map<string, PlacedTile> =>
    new Map<string, PlacedTile>([
      ['s', { x: X[1], y: 100 * S }],
      ['x', { x: X[2], y: 120 * S }],
      ['t1', { x: X[3], y: 100 * S }],
      ['t2', { x: X[3], y: 300 * S }],
    ]);
  const ends = (s: Seg): [boolean, Pt, Pt] => [s.flat, s.p0, s.p3];

  test('AC1: a fan-out shares one trunk -- the same segments up to and across Next at y 108, not parallel lines', () => {
    const routes = routeEdges([{ from: 's', to: 't1' }, { from: 's', to: 't2' }], fanOut());
    const a = routes.get('s>t1')!;
    const b = routes.get('s>t2')!;
    assert.strictEqual(runY(a, 2), 108 * S);
    assert.strictEqual(runY(b, 2), 108 * S);
    // bw-gkqm.8: out of s on a stub across its margin to 458, never up s's own right edge. The hop from there to Next's
    // left pad (518, 108) sets off heading right and must climb 25px somewhere between 458 and x's margin (512): every
    // two-turn route costs the same 133 (66 + 25 + two turns), except a climb under 2*CORNER_R from either end of the
    // hop, which can't round fully and costs the radius it loses. Of the tied climbs the search settles on the last,
    // x 498 (518 - 2*CORNER_R): along y 133 to 488, round up (radius 10) to 123, climb to 118, round onto y 108 at 508,
    // on to the pad, then across Next to 738.
    assert.deepStrictEqual(
      a.segments.slice(0, 7).map(ends),
      [
        [true, { x: 446 * S, y: 133 * S }, { x: 446 * S + EDGE_MARGIN, y: 133 * S }],
        [true, { x: 458 * S, y: 133 * S }, { x: 498 * S - CORNER_R, y: 133 * S }],
        [false, { x: 498 * S - CORNER_R, y: 133 * S }, { x: 498 * S, y: 133 * S - CORNER_R }],
        [true, { x: 498 * S, y: 133 * S - CORNER_R }, { x: 498 * S, y: 108 * S + CORNER_R }],
        [false, { x: 498 * S, y: 108 * S + CORNER_R }, { x: 498 * S + CORNER_R, y: 108 * S }],
        [true, { x: 498 * S + CORNER_R, y: 108 * S }, { x: 518 * S, y: 108 * S }],
        [true, { x: 518 * S, y: 108 * S }, { x: 738 * S, y: 108 * S }],
      ],
    );
    assert.deepStrictEqual(b.segments.slice(0, 7), a.segments.slice(0, 7));
    assert.strictEqual(pairAmbiguity({ from: 's', to: 't1', route: a }, { from: 's', to: 't2', route: b }), undefined);
  });

  test('AC2: the split is rounded and sits where the paths diverge -- both drop at x 798, and t2 carries on down where t1 turns into its card', () => {
    const routes = routeEdges([{ from: 's', to: 't1' }, { from: 's', to: 't2' }], fanOut());
    const a = routes.get('s>t1')!;
    const b = routes.get('s>t2')!;
    // bw-gkqm.8: the last hop, from Next's right pad (738, 108) to t1's stub tip (798, 133), must first clear x's
    // margin (744). Dropping at 778 and turning in (two turns in the hop) and running on to 798 and dropping straight
    // onto the stub tip (one turn, plus one to turn onto the stub) both cost 133; the second reaches the goal first
    // and keeps it. So the drop is down t1's margin line, x 798 = X[3] - EDGE_MARGIN, and the joint onto the 12px stub
    // rounds at what leaves RUN_PAD of it straight: 6. t2, routed second, rides that drop (the mate's line costs half),
    // so the two split at (798, 127): t1 rounds into its stub at mid 133, t2 runs on to 327 and rounds into t2's.
    const drop = X[3] - EDGE_MARGIN;
    const r = EDGE_MARGIN - RUN_PAD;
    for (const route of [a, b]) {
      assert.deepStrictEqual(ends(route.segments[7]), [true, { x: 738 * S, y: 108 * S }, { x: drop - CORNER_R, y: 108 * S }]);
      assert.deepStrictEqual(ends(route.segments[8]), [false, { x: drop - CORNER_R, y: 108 * S }, { x: drop, y: 108 * S + CORNER_R }]);
    }
    assert.deepStrictEqual(ends(a.segments[9]), [true, { x: drop, y: 118 * S }, { x: drop, y: 133 * S - r }]);
    assert.deepStrictEqual(ends(a.segments[10]), [false, { x: drop, y: 133 * S - r }, { x: drop + r, y: 133 * S }]);
    assert.deepStrictEqual(ends(a.segments[11]), [true, { x: drop + r, y: 133 * S }, { x: X[3], y: 133 * S }]);
    assert.deepStrictEqual(ends(b.segments[9]), [true, { x: drop, y: 118 * S }, { x: drop, y: 333 * S - r }]);
    assert.deepStrictEqual(ends(b.segments[10]), [false, { x: drop, y: 333 * S - r }, { x: drop + r, y: 333 * S }]);
    assert.deepStrictEqual(ends(b.segments[11]), [true, { x: drop + r, y: 333 * S }, { x: X[3], y: 333 * S }]);
  });

  test('AC2: a merge is not pulled early -- a mate 200px below the trunk keeps its own line until the last gutter', () => {
    const cards = new Map<string, PlacedTile>([
      ['s1', { x: X[0], y: 100 * S }],
      ['s2', { x: X[0], y: 300 * S }],
      ['t', { x: X[3], y: 100 * S }],
    ]);
    const routes = routeEdges([{ from: 's1', to: 't' }, { from: 's2', to: 't' }], cards);
    const b = routes.get('s2>t')!;
    assert.strictEqual(runY(b, 1), 333 * S);
    assert.strictEqual(runY(b, 2), 333 * S);
    // bw-gkqm.8: one cubic from Next's right pad up to t's stub tip, then the stub across t's margin into t.
    const n = b.segments.length;
    assert.deepStrictEqual(ends(b.segments[n - 2]), [false, { x: X[2] + CARD_W + RUN_PAD, y: 333 * S }, { x: X[3] - EDGE_MARGIN, y: 133 * S }]);
    assert.deepStrictEqual(ends(b.segments[n - 1]), [true, { x: X[3] - EDGE_MARGIN, y: 133 * S }, { x: X[3], y: 133 * S }]);
  });

  // Three cards stacked in Next (y 120, 194, 268) leave one way past them on this side: above, at y <= 108 (120-12).
  // a (Ready, mid 133) and c (Ready, mid 207) both want that line across Next.
  const funnel = (): Map<string, PlacedTile> =>
    new Map<string, PlacedTile>([
      ['a', { x: X[0], y: 100 * S }],
      ['c', { x: X[0], y: 174 * S }],
      ['x1', { x: X[2], y: 120 * S }],
      ['x2', { x: X[2], y: 194 * S }],
      ['x3', { x: X[2], y: 268 * S }],
      ['b', { x: X[3], y: 100 * S }],
      ['d', { x: X[3], y: 174 * S }],
    ]);

  test('AC2: two unrelated edges through the same gap never share a run -- c takes y 98, MIN_SEPARATION above a\'s 108', () => {
    const cards = funnel();
    const routes = routeEdges([{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }], cards);
    const a = routes.get('a>b')!;
    const c = routes.get('c>d')!;
    assert.strictEqual(runY(a, 2), 108 * S);
    assert.strictEqual(runY(c, 2), 108 * S - MIN_SEPARATION);
    assert.strictEqual(pairAmbiguity({ from: 'a', to: 'b', route: a }, { from: 'c', to: 'd', route: c }), undefined);
    assert.deepStrictEqual(checkAll(cards, [{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }]), []);
  });

  test('AC2: the same two sources as mates (one target) merge onto one line through that gap instead, on a rounded join', () => {
    const routes = routeEdges([{ from: 'a', to: 'b' }, { from: 'c', to: 'b' }], funnel());
    const a = routes.get('a>b')!;
    const c = routes.get('c>b')!;
    assert.strictEqual(runY(a, 2), 108 * S);
    assert.strictEqual(runY(c, 2), 108 * S);
    // bw-gkqm.8: both cross In flight flat (a at 133, c at 207) and leave its right pad (452) heading right. a, routed
    // first, climbs at x 498 exactly as in the fan-out above (round up at 488, climb from 123). c, a mate, climbs the
    // same x -- 498 is the only line where its climb can ride a's (a free line within MIN_SEPARATION of it would be a
    // near-parallel pair) -- so it rounds up at 488 off y 207 and runs up into a's climb: the merge, rounded on both
    // sides, and from y 118 on the two are one line.
    const climb = 498 * S;
    assert.deepStrictEqual(ends(a.segments[3]), [true, { x: 452 * S, y: 133 * S }, { x: climb - CORNER_R, y: 133 * S }]);
    assert.deepStrictEqual(ends(a.segments[4]), [false, { x: climb - CORNER_R, y: 133 * S }, { x: climb, y: 133 * S - CORNER_R }]);
    assert.deepStrictEqual(ends(a.segments[5]), [true, { x: climb, y: 133 * S - CORNER_R }, { x: climb, y: 108 * S + CORNER_R }]);
    assert.deepStrictEqual(ends(c.segments[3]), [true, { x: 452 * S, y: 207 * S }, { x: climb - CORNER_R, y: 207 * S }]);
    assert.deepStrictEqual(ends(c.segments[4]), [false, { x: climb - CORNER_R, y: 207 * S }, { x: climb, y: 207 * S - CORNER_R }]);
    assert.deepStrictEqual(ends(c.segments[5]), [true, { x: climb, y: 207 * S - CORNER_R }, { x: climb, y: 108 * S + CORNER_R }]);
    assert.deepStrictEqual(c.segments.slice(6), a.segments.slice(6));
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

suite('edgeQuality: gallery fixtures score clean at the raised margin (bw-gkqm.3, bw-gkqm.9)', function () {
  // Pure routing, ~2.5 s for the largest fixtures in a plain run but over the 30 s default under c8's instrumentation
  // (`npm run test:coverage`: cross-epic-fanout and fan-in-10 timed out on main and on bw-ebra alike).
  this.timeout(120_000);
  for (const fixture of buildEdgeFixtures()) {
    test(`${fixture.name}: no ambiguous pairs, every right-angle crossing arced, >=12px clearance (half the gutter in an approach zone), no run along an own card's border, no more crossing places than the baseline`, () => {
      const score = scoreFixture(fixture.name, fixture.cards, fixture.edges);
      assert.strictEqual(score.ambiguity, 0, `${fixture.name}: ${score.ambiguity} ambiguous pairs`);
      assert.strictEqual(score.unjumped, 0, `${fixture.name}: ${score.unjumped} right-angle crossings without an arc`);
      // -1: no sample of that kind (narrow-gutter's edges never leave their approach zone).
      assert.ok(score.minClearance === -1 || score.minClearance >= EDGE_MARGIN, `${fixture.name}: minClearance ${score.minClearance} < ${EDGE_MARGIN}`);
      const half = (NARROW.hi - NARROW.lo) / 2;
      assert.ok(score.zoneClearance === -1 || score.zoneClearance >= half, `${fixture.name}: zoneClearance ${score.zoneClearance} < ${half}`);
      assert.strictEqual(score.ownBorder, 0, `${fixture.name}: ${score.ownBorder} runs along an own card's border`);
      const baseline = CROSSINGS_BASELINE[fixture.name];
      assert.ok(score.crossings <= baseline, `${fixture.name}: ${score.crossings} crossings > baseline ${baseline}`);
    });
  }
});
