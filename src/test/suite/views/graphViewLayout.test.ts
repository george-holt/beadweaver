import * as assert from 'assert';
import { buildGraphFixtures } from '../../fixtures/edges/fixtures';
import { BEAD_NODE_H, BEAD_NODE_W, GROUP_HEAD_H, GROUP_HEAD_X, GROUP_HEAD_Y, GraphViewLayout, LayoutBead, LayoutEdge, LayoutGroup, gridColumns, layoutGraphView } from '../../../views/dependencyLayout';
import { checkRoutes } from '../../../views/depRouteChecks';
import { RouterGraph } from '../../../views/depRouter';

const SIZE = { nodeWidth: BEAD_NODE_W, nodeHeight: BEAD_NODE_H };

/** The Graph view's canvas (bw-pter): stacked epic boxes (bw-zmze), the Dependencies view's own-epic layout and router inside each. */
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

  // bw-tzap.6: each lane's header is the epic header control, EPIC_NODE_W x EPIC_NODE_H at GROUP_HEAD_X/Y.
  for (const f of fixtures) {
    test(`${f.name}: no card overlaps its lane's header, and every lane is wide enough for the header (bw-tzap.6)`, async () => {
      const l = await layoutOf(f.name);
      const epicOf = new Map(f.inputs.beads.map((b) => [b.id, b.epic]));
      for (const lane of l.groups) {
        // bw-cdjv: the header is the strip across the lane's top, GROUP_HEAD_H tall.
        const head = { x: lane.x, y: lane.y + GROUP_HEAD_Y, w: lane.w, h: GROUP_HEAD_H };
        assert.ok(lane.w >= BEAD_NODE_W + 2 * GROUP_HEAD_X, `${lane.id}: ${lane.w}px is narrower than a card plus insets`);
        for (const n of l.nodes.filter((x) => epicOf.get(x.id) === lane.id)) {
          const apart = n.x >= head.x + head.w || n.x + n.w <= head.x || n.y >= head.y + head.h || n.y + n.h <= head.y;
          assert.ok(apart, `${n.id} overlaps ${lane.id}'s header`);
        }
      }
    });
  }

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

  test('an epic is two parts: the beads with a dependency, then every other bead in a grid below them (bw-bctf)', async () => {
    const l = await layoutOf('fan-in-12');
    const at = new Map(l.nodes.map((n) => [n.id, n]));
    const linked = [...Array.from({ length: 12 }, (_, i) => `r${i}`), 'l0'];
    const rest = Array.from({ length: 9 }, (_, i) => `x${i}`);
    const bottom = Math.max(...linked.map((id) => at.get(id)!.y + at.get(id)!.h));
    for (const id of rest) {
      assert.ok(at.get(id)!.y >= bottom, `${id} sits below every bead with a dependency`);
    }
    assert.ok(at.get('l0')!.x > at.get('r0')!.x, 'a blocker is left of what waits on it');
  });

  // bw-zmze: stacked, not packed toward 16:10 (which ran a row of epics off the panel's right edge), and still no
  // full-width lane per epic.
  for (const name of ['many-small-epics', 'complex-demo']) {
    test(`${name}: epics stack top to bottom in one column, in epic order`, async () => {
      const l = await layoutOf(name);
      const f = fixtures.find((x) => x.name === name)!;
      const owned = new Set(f.inputs.beads.map((b) => b.epic));
      assert.deepStrictEqual(
        l.groups.map((g) => g.id),
        f.inputs.groups.filter((g) => owned.has(g.id)).map((g) => g.id),
      );
      assert.strictEqual(new Set(l.groups.map((g) => g.x)).size, 1, 'every box starts at one x');
      for (let i = 1; i < l.groups.length; i++) assert.ok(l.groups[i].y >= l.groups[i - 1].y + l.groups[i - 1].h, `${l.groups[i].id} is below ${l.groups[i - 1].id}`);
    });
  }

  test('complex-demo: each epic box is as wide as its own content, not the widest box or the canvas', async () => {
    const l = await layoutOf('complex-demo');
    assert.ok(new Set(l.groups.map((g) => g.w)).size > 1, JSON.stringify(l.groups.map((g) => g.w)));
    assert.ok(l.groups.some((g) => g.w < l.width / 2), 'a box narrower than half the canvas');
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
    // bw-uktu: the fourth is the pane width the grid wraps at, read once when the layout is computed. Still no camera or scale.
    assert.strictEqual(layoutGraphView.length, 4, 'the adapter takes the graph and the pane width the grid wraps at: no camera or scale');
  });
});

// bw-uktu: beads with no dependency sit as many across as fit the pane at 1x, in place of a fixed four.
suite('layoutGraphView: the grid of beads with no dependency wraps to the pane width (bw-uktu)', function () {
  this.timeout(60_000);
  const groups: LayoutGroup[] = [{ id: 'e', title: 'Epic e' }];
  const free = (n: number): LayoutBead[] => Array.from({ length: n }, (_, i) => ({ id: `f${String(i).padStart(2, '0')}`, epic: 'e' }));
  /** How many cards share the first grid line. */
  const across = (l: GraphViewLayout<LayoutEdge>): number => {
    const grid = l.nodes.filter((n) => n.id.startsWith('f'));
    return grid.filter((n) => n.y === grid[0].y).length;
  };
  // The narrowest pane that takes n cards across: the canvas margin, the box's padding and insets, n cards and n-1 gaps.
  const paneFor = (n: number): number => 484 * n + 52;

  test('gridColumns: as many cards as fit the pane at full size, and at least one', () => {
    for (const n of [1, 2, 3, 5]) {
      assert.strictEqual(gridColumns(paneFor(n)), n, `a ${paneFor(n)}px pane takes ${n}`);
      assert.strictEqual(gridColumns(paneFor(n) + 483), n, 'and no more until a whole further card fits');
    }
    assert.strictEqual(gridColumns(paneFor(2) - 1), 1, 'one pixel short of two is one');
    assert.strictEqual(gridColumns(300), 1, 'a pane narrower than a card still gets one');
    assert.strictEqual(gridColumns(1872), 3, 'a 1920px screen, sidebar closed');
    assert.strictEqual(gridColumns(2512), 5, 'a 2560px screen, sidebar closed');
  });

  for (const n of [1, 2, 3, 5]) {
    test(`a ${paneFor(n)}px pane: ${n} across, and the canvas is no wider than the pane`, async () => {
      const l = await layoutGraphView(groups, free(12), [], paneFor(n));
      assert.strictEqual(across(l), n);
      assert.ok(l.width + 16 <= paneFor(n), `canvas ${l.width}px plus its margin passes the ${paneFor(n)}px pane`);
    });
  }

  test('a long dependency chain in the same box no longer makes the grid wider than the pane', async () => {
    const chain = Array.from({ length: 7 }, (_, i) => `c${i}`);
    const beads: LayoutBead[] = [...chain.map((id) => ({ id, epic: 'e' })), ...free(12)];
    const edges: LayoutEdge[] = chain.slice(1).map((to, i) => ({ from: chain[i], to }));
    const pane = paneFor(2);
    const l = await layoutGraphView(groups, beads, edges, pane);
    assert.ok(l.width > pane, 'premise: the chain is wider than the pane');
    assert.strictEqual(across(l), 2);
    for (const n of l.nodes.filter((x) => x.id.startsWith('f'))) {
      assert.ok(n.x + n.w + 8 <= pane, `${n.id} ends at ${n.x + n.w}px, past the ${pane}px pane`);
    }
  });

  test('with no pane width given, the grid is four across or as wide as the chain, as before', async () => {
    assert.strictEqual(across(await layoutGraphView(groups, free(12), [])), 4);
  });
});
