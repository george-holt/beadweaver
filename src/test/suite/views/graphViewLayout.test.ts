import * as assert from 'assert';
import { buildGraphFixtures } from '../../fixtures/edges/fixtures';
import { BEAD_NODE_H, BEAD_NODE_W, GraphViewLayout, LayoutEdge, layoutGraphView } from '../../../views/dependencyLayout';
import { checkRoutes } from '../../../views/depRouteChecks';
import { RouterGraph } from '../../../views/depRouter';

const SIZE = { nodeWidth: BEAD_NODE_W, nodeHeight: BEAD_NODE_H };

/** The Graph view's canvas (bw-pter): packed epic boxes, the Dependencies view's own-epic layout and router inside each. */
suite('layoutGraphView: the Graph view through the Dependencies view router (bw-pter)', function () {
  this.timeout(60_000);
  const fixtures = buildGraphFixtures();
  const laid = new Map<string, Promise<GraphViewLayout<LayoutEdge>>>();
  const layoutOf = (name: string) => {
    if (!laid.has(name)) {
      const f = fixtures.find((x) => x.name === name)!;
      laid.set(name, layoutGraphView(f.inputs.groups, f.inputs.beads, f.inputs.edges));
    }
    return laid.get(name)!;
  };

  for (const f of fixtures) {
    test(`${f.name}: every in-epic line is routed by depRouter, and passes every rule check`, async () => {
      const l = await layoutOf(f.name);
      const epicOf = new Map(f.inputs.beads.map((b) => [b.id, b.epic]));
      const inEpic = f.inputs.edges.map((e, i) => ({ e, i })).filter(({ e }) => epicOf.get(e.from) === epicOf.get(e.to));
      const routed = new Set(l.routes.flatMap((r) => r.edges));
      assert.deepStrictEqual(
        inEpic.filter(({ i }) => !routed.has(i)).map(({ e }) => `${e.from}>${e.to}`),
        [],
        'no in-epic line falls back to layout points',
      );
      for (const r of l.routes) {
        const graph: RouterGraph = {
          nodes: l.nodes.filter((n) => epicOf.get(n.id) === r.group).map((n) => ({ id: n.id, x: n.x + n.w / 2, y: n.y + n.h / 2 })),
          edges: r.edges.map((i): [string, string] => [l.edges[i].from, l.edges[i].to]),
        };
        assert.deepStrictEqual(checkRoutes(graph, r.routes, SIZE).violations, [], `${r.group}: no rule violation`);
      }
    });

    // Human, at bw-pter's prompt: lines from other epics into one bead are not merged into a stem (each is a stub at
    // rest); each keeps its own arrowhead, and they all land on one tip along one horizontal shaft, so they draw as one.
    test(`${f.name}: every cross-epic line is routed together by depRouter, unbundled, passes every rule check, and its arrowheads into one bead coincide`, async () => {
      const l = await layoutOf(f.name);
      if (l.cross.edges.length === 0) {
        return;
      }
      assert.ok(l.cross.routes, 'routed together, with no card moved');
      const check = checkRoutes(l.cross.graph, l.cross.routes!, { ...SIZE, shared: false });
      assert.deepStrictEqual(
        check.violations.filter((v) => v.rule !== 'arrowhead'),
        [],
      );
      const tips = new Map<string, string[]>();
      for (const p of l.cross.routes!.branches) {
        tips.set(p.target, [...(tips.get(p.target) ?? []), `${p.tip.x},${p.tip.y}`]);
        assert.ok(p.head > 0 && p.last.y === p.tip.y && p.last.x < p.tip.x, `${p.source}>${p.target}: ends in an arrowhead on a horizontal shaft`);
      }
      for (const [target, at] of tips) {
        assert.strictEqual(new Set(at).size, 1, `${target}: every arrowhead into it lands on one tip`);
      }
      for (const i of l.cross.edges) {
        assert.deepStrictEqual(l.edges[i].points, l.cross.routes!.routes[l.cross.edges.indexOf(i)].points, 'the drawn polyline is the routed one');
      }
    });

    test(`${f.name}: every bead is placed once, inside its own epic's box, never overlapping another card`, async () => {
      const l = await layoutOf(f.name);
      assert.deepStrictEqual(l.nodes.map((n) => n.id).sort(), f.inputs.beads.map((b) => b.id).sort());
      const box = new Map(l.groups.map((g) => [g.id, g]));
      const epicOf = new Map(f.inputs.beads.map((b) => [b.id, b.epic]));
      for (const n of l.nodes) {
        const g = box.get(epicOf.get(n.id)!)!;
        assert.ok(n.x >= g.x && n.y >= g.y && n.x + n.w <= g.x + g.w && n.y + n.h <= g.y + g.h, `${n.id} inside ${g.id}`);
      }
      for (let i = 0; i < l.nodes.length; i++)
        for (let j = i + 1; j < l.nodes.length; j++) {
          const [a, b] = [l.nodes[i], l.nodes[j]];
          assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} and ${b.id} overlap`);
        }
    });
  }

  test('an epic is two parts: the beads with a dependency, then every other bead in a grid to their right', async () => {
    const l = await layoutOf('fan-in-12');
    const at = new Map(l.nodes.map((n) => [n.id, n]));
    const linked = [...Array.from({ length: 12 }, (_, i) => `r${i}`), 'l0'];
    const rest = Array.from({ length: 9 }, (_, i) => `x${i}`);
    const right = Math.max(...linked.map((id) => at.get(id)!.x + BEAD_NODE_W));
    for (const id of rest) {
      assert.ok(at.get(id)!.x > right, `${id} sits right of every bead with a dependency`);
    }
    assert.ok(at.get('l0')!.x > at.get('r0')!.x, 'a blocker is left of what waits on it');
  });

  test('epics pack side by side: no full-width row per epic', async () => {
    const l = await layoutOf('many-small-epics');
    const tops = new Set(l.groups.map((g) => g.y));
    assert.ok(tops.size < l.groups.length, `ten epic boxes on ${tops.size} shelves`);
    assert.ok(l.groups.some((g) => g.w < l.width / 2), 'a box is as wide as its own content, not the canvas');
  });

  test('graph-space geometry: laying out the same graph again gives identical paths, so pan and zoom can never move a line', async () => {
    const f = fixtures.find((x) => x.name === 'complex-demo')!;
    const [a, b] = await Promise.all([layoutGraphView(f.inputs.groups, f.inputs.beads, f.inputs.edges), layoutGraphView(f.inputs.groups, f.inputs.beads, f.inputs.edges)]);
    assert.deepStrictEqual(
      b.routes.map((r) => [...r.routes.branches, ...r.routes.shared].map((p) => p.d)),
      a.routes.map((r) => [...r.routes.branches, ...r.routes.shared].map((p) => p.d)),
    );
    assert.deepStrictEqual(
      b.edges.map((e) => e.points),
      a.edges.map((e) => e.points),
    );
    assert.strictEqual(layoutGraphView.length, 3, 'the adapter takes the graph only: no camera, scale or viewport');
  });
});
