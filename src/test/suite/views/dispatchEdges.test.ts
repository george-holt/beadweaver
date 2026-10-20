import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend } from '../../../backend/bdBackend';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { CARD_H, CARD_W, LANE_COLUMN_X, LaneInput, PlacedLane, PlacedTile, buildLanesView, laneInputs, layoutLanes } from '../../../views/dispatchGraphModel';
import { EDGE_MARGIN, Route, Seg, fromStub, routeEdge, toStub } from '../../../views/dispatchEdges';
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

/** The flat run across a skipped column (the only straight piece spanning a card plus both pads). */
const runs = (r: Route): Seg[] => r.segments.filter((s) => s.flat && s.p3.x - s.p0.x === CARD_W + 12);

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

  test('the free y keeps the current y when clear, else the nearest card top-4 or bottom+4', () => {
    const cards = new Map<string, PlacedTile>([
      ['a', { x: LANE_COLUMN_X[0], y: 100 }],
      ['b', { x: LANE_COLUMN_X[2], y: 100 }],
    ]);
    assert.strictEqual(runs(routeEdge('a', 'b', cards))[0].p0.y, 133);
    cards.set('between', { x: LANE_COLUMN_X[1], y: 100 });
    const y = runs(routeEdge('a', 'b', cards))[0].p0.y;
    assert.ok(y === 96 || y === 170, `got ${y}`);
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
