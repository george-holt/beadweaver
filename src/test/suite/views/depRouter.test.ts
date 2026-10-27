import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_ROUTER_OPTIONS, RouterGraph, routeDependencies } from '../../../views/depRouter';
import { checkRoutes, drawnPaths } from '../../../views/depRouteChecks';

const EDGES = path.resolve(__dirname, '../../../../src/test/fixtures/edges');

interface RouteFixture extends RouterGraph {
  name: string;
  nodeWidth: number;
  nodeHeight: number;
  edges: [string, string][];
}

/** The bw clusters from the prototype (the biggest cluster and five epics' own graphs) and one synthetic fan-in. */
const FIXTURES: RouteFixture[] = fs
  .readdirSync(EDGES)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(fs.readFileSync(path.join(EDGES, f), 'utf8')));

const route = (f: RouteFixture) => routeDependencies(f, { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight });
const check = (f: RouteFixture) => checkRoutes(f, route(f), { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight });

suite('depRouter: the Dependencies view router and its rule checks (bw-trds.1)', () => {
  test('the fixtures are the six bw graphs and the synthetic high-fan-in graph, no ja-* data', () => {
    assert.deepStrictEqual(
      FIXTURES.map((f) => f.name),
      ['bw-biggest-cluster', 'bw-epic-bw-1wr', 'bw-epic-bw-hs8', 'bw-epic-bw-jegk', 'bw-epic-bw-rdcs', 'bw-epic-bw-zywh', 'synthetic-high-fan-in'],
    );
    const synthetic = FIXTURES.find((f) => f.name === 'synthetic-high-fan-in')!;
    const fanIn = Math.max(...synthetic.nodes.map((n) => synthetic.edges.filter(([, t]) => t === n.id).length));
    assert.ok(fanIn >= 7, `the synthetic graph's widest fan-in is ${fanIn}`);
  });

  suite('criterion 1: every dependency is represented, one arrowhead per destination', () => {
    for (const f of FIXTURES)
      test(`${f.name}: ${f.edges.length} dependencies, 0 represented or arrowhead violations`, () => {
        const result = check(f);
        assert.deepStrictEqual(
          result.violations.filter((v) => v.rule === 'represented' || v.rule === 'arrowhead'),
          [],
        );
        const routes = route(f);
        assert.strictEqual(routes.routes.length, f.edges.length);
        const targets = new Set(f.edges.map(([, t]) => t));
        assert.strictEqual(drawnPaths(routes).filter((p) => p.head > 0).length, targets.size, 'one arrowhead per destination');
      });

    test('the synthetic fan-ins are bundled: t1, t2 and u each draw one stem carrying all their dependencies', () => {
      const f = FIXTURES.find((x) => x.name === 'synthetic-high-fan-in')!;
      const stems = route(f).shared.filter((p) => p.kind === 'stem');
      for (const [target, count] of [['t1', 6], ['t2', 6], ['u', 7]] as const) {
        const stem = stems.filter((s) => s.target === target);
        assert.strictEqual(stem.length, 1, target);
        assert.strictEqual(stem[0].members.length, count, target);
      }
    });

    test('the check catches a missing stem and a missing route (it is not vacuous)', () => {
      const f = FIXTURES.find((x) => x.name === 'synthetic-high-fan-in')!;
      const routes = route(f);
      const broken = { ...routes, shared: routes.shared.filter((p) => !(p.kind === 'stem' && p.target === 'u')), routes: routes.routes.slice(1) };
      const result = checkRoutes(f, broken, { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight });
      assert.ok(result.counts.arrowhead >= 1, 'u has no arrowhead');
      assert.ok(result.counts.represented >= 1, 'edge 0 has no logical route');
    });
  });

  suite('criterion 2: an approach shaft of at least 18, rails of different destinations at least 18 apart', () => {
    for (const f of FIXTURES)
      test(`${f.name}: 0 approach or rail-spacing violations`, () => {
        const result = check(f);
        assert.deepStrictEqual(
          result.violations.filter((v) => v.rule === 'approach' || v.rule === 'rail-spacing'),
          [],
        );
        assert.ok(result.minShaft >= 18 - 1e-6, `shortest shaft ${result.minShaft}`);
        assert.ok(result.minRailGap >= 18 - 1e-6, `closest rails ${result.minRailGap}`);
      });

    test('t1 and t2 want overlapping heights of the same corridor, so their rails take lanes at least 18 apart', () => {
      const f = FIXTURES.find((x) => x.name === 'synthetic-high-fan-in')!;
      const rails = route(f).rails;
      const t1 = rails.find((r) => r.target === 't1')!;
      const t2 = rails.find((r) => r.target === 't2')!;
      assert.ok(t1.top < t2.bottom && t2.top < t1.bottom, 'premise: the two corridors overlap in height');
      assert.ok(Math.abs(t1.x - t2.x) >= 18 - 1e-6, `rails ${Math.abs(t1.x - t2.x)} apart`);
      assert.ok(Number.isFinite(check(f).minRailGap), 'premise: the check measured an overlapping pair');
    });

    test('the check catches a short shaft and rails too close', () => {
      const f = FIXTURES.find((x) => x.name === 'synthetic-high-fan-in')!;
      const routes = route(f);
      const stem = routes.shared.find((p) => p.kind === 'stem' && p.target === 't1')!;
      const t2Rail = routes.rails.find((r) => r.target === 't2')!;
      const moved = (p: typeof stem, dx: number) => ({ ...p, last: { ...p.last, x: p.last.x + dx }, points: p.points.map((q) => (Math.abs(q.x - t2Rail.x) < 1e-6 ? { ...q, x: q.x + dx } : q)), pieces: p.pieces.map((q) => (q.kind === 'L' ? { ...q, a: Math.abs(q.a.x - t2Rail.x) < 1e-6 ? { ...q.a, x: q.a.x + dx } : q.a, b: Math.abs(q.b.x - t2Rail.x) < 1e-6 ? { ...q.b, x: q.b.x + dx } : q.b } : q)) });
      const shortShaft = { ...stem, last: { ...stem.last, x: stem.tip.x - stem.head - 5 } };
      const t1Rail = routes.rails.find((r) => r.target === 't1')!;
      const shared = routes.shared.map((p) => (p === stem ? shortShaft : p.target === 't2' && p.kind !== 'stem' ? moved(p, t1Rail.x - t2Rail.x + 4) : p));
      const stemT2 = shared.findIndex((p) => p.kind === 'stem' && p.target === 't2');
      shared[stemT2] = { ...shared[stemT2], points: shared[stemT2].points.map((q, i) => (i === 0 ? { ...q, x: t1Rail.x + 4 } : q)) };
      const result = checkRoutes(f, { ...routes, shared }, { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight });
      assert.ok(result.counts.approach >= 1, 'shaft of 5');
      assert.ok(result.counts['rail-spacing'] >= 1, 'rails 4 apart');
    });
  });

  suite('criterion 3: curves clear every other node by 10', () => {
    for (const f of FIXTURES)
      test(`${f.name}: 0 clearance violations`, () => {
        const result = check(f);
        assert.deepStrictEqual(result.violations, [], 'no violation of any rule');
        assert.ok(result.minClearance >= 10 - 1e-6, `closest approach ${result.minClearance}`);
      });

    test('the check samples curves: a node moved onto a corner is caught', () => {
      const f = FIXTURES.find((x) => x.name === 'bw-biggest-cluster')!;
      const routes = route(f);
      const corner = drawnPaths(routes).flatMap((p) => p.pieces.filter((q) => q.kind !== 'L').map((q) => ({ p, q })))[0];
      assert.ok(corner, 'premise: the cluster has a corner');
      const mid = { x:(corner.q.a.x + 2 * corner.q.b.x + corner.q.c.x) / 4, y: (corner.q.a.y + 2 * corner.q.b.y + corner.q.c.y) / 4 };
      const bystander = routes.nodes.find((n) => n.id !== corner.p.source && n.id !== corner.p.target)!;
      const nodes = routes.nodes.map((n) => (n === bystander ? { ...n, x: mid.x + f.nodeWidth / 2 + 5, y: mid.y } : n));
      const result = checkRoutes(f, { ...routes, nodes }, { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight });
      assert.ok(result.counts.clearance >= 1, 'a box 5px from a curve');
    });
  });

  suite('criterion 4: deterministic, and no viewport argument', () => {
    for (const f of FIXTURES)
      test(`${f.name}: the same input routes to identical geometry`, () => {
        const first = route(f);
        const second = route(JSON.parse(JSON.stringify(f)));
        assert.deepStrictEqual(second, first);
        assert.strictEqual(JSON.stringify(second), JSON.stringify(first));
      });

    test('routeDependencies takes the graph and its options only: no scale, zoom or viewport', () => {
      assert.ok(routeDependencies.length <= 2, `arity ${routeDependencies.length}`);
      for (const key of Object.keys(DEFAULT_ROUTER_OPTIONS)) assert.ok(!/scale|zoom|viewport|pan/i.test(key), key);
      const f = FIXTURES[0];
      // Compile-time half: a third argument (a viewport) is a type error, so `npm test`'s compile would fail if the
      // signature grew one.
      const typeCheckOnly = () =>
        // @ts-expect-error -- the router takes no viewport
        routeDependencies(f, {}, { scale: 2 });
      void typeCheckOnly;
      // @ts-expect-error -- and no scale among its options
      const typeCheckOptions = () => routeDependencies(f, { scale: 2 });
      void typeCheckOptions;
    });
  });
});
