import * as assert from 'assert';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
import { complexFoldedFixture } from '../../fixtures/edges/complexScenarioFixture';
import { BEAD_NODE_H, BEAD_NODE_W, Box, EpicRoutes, GROUP_PAD_TOP, Pt, layoutBeads, layoutGraphView, routeEpicEdges } from '../../../views/dependencyLayout';

import { routeDependencies } from '../../../views/depRouter';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const DEP_BEAD_EDGES_FILE = path.join(ROOT, 'webview', 'dispatch', 'depBeadEdges.tsx');

/** `webview/dispatch/depBeadEdges.tsx` bundled to CommonJS and loaded, as depGraphEdges.test.ts does (TS6059 keeps a static import out). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function loadDepBeadEdges(): any {
  const result = esbuildLib.buildSync({
    entryPoints: [DEP_BEAD_EDGES_FILE],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    logLevel: 'silent',
  });
  const mod = new Module(DEP_BEAD_EDGES_FILE, undefined);
  mod.filename = DEP_BEAD_EDGES_FILE;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(DEP_BEAD_EDGES_FILE));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (mod as any)._compile(result.outputFiles[0].text, DEP_BEAD_EDGES_FILE);
  return mod.exports;
}

/** A card-sized bead box with its top-left at (x, y). */
const card = (id: string, x: number, y: number): Box => ({ id, x, y, w: BEAD_NODE_W, h: BEAD_NODE_H });

/**
 * One group `a`, laid out left to right in three columns 600px apart: a1 and a2 both block b (a fan-in), b and d
 * both block c (another fan-in), and x in group `g` blocks c from across epics. In-group lines: four edges, two
 * destinations, each a fan-in.
 */
function fanInScene() {
  const nodes: Box[] = [card('a1', 0, 0), card('a2', 0, 300), card('b', 600, 150), card('d', 600, 450), card('c', 1200, 300), card('x', 1200, 900)];
  const groupOf = (id: string): string => (id === 'x' ? 'g' : 'a');
  const edges: { from: string; to: string; points: Pt[] }[] = [
    { from: 'a1', to: 'b', points: [] },
    { from: 'a2', to: 'b', points: [] },
    { from: 'b', to: 'c', points: [] },
    { from: 'd', to: 'c', points: [] },
    { from: 'x', to: 'c', points: [{ x: 1616, y: 966 }, { x: 1650, y: 966 }, { x: 1650, y: 850 }, { x: 1150, y: 850 }, { x: 1150, y: 366 }, { x: 1200, y: 366 }] },
  ];
  const groupBoxes: Box[] = [
    { id: 'a', x: -20, y: -60, w: 1656, h: 650 },
    { id: 'g', x: 1180, y: 860, w: 456, h: 192 },
  ];
  const routes = routeEpicEdges(nodes, edges, groupOf);
  return { nodes, edges, groupOf, groupBoxes, routes };
}

function renderScene(opts: { routes?: EpicRoutes[]; selected?: string; revealed?: boolean } = {}): string {
  const { DepBeadEdges } = loadDepBeadEdges();
  const s = fanInScene();
  const direct = (from: string, to: string) => opts.selected !== undefined && (from === opts.selected || to === opts.selected);
  return render(
    h(DepBeadEdges, {
      edges: s.edges,
      groupBoxes: s.groupBoxes,
      groupOf: s.groupOf,
      routes: opts.routes ?? s.routes,
      dim: (from: string, to: string) => opts.selected !== undefined && !direct(from, to),
      lit: direct,
      revealed: () => opts.revealed ?? false,
      labelOf: (id: string) => id,
    }),
  );
}

/** Each tag of `tag` in `markup` with its attributes (entities decoded), in document order; a quoted value may hold `>`. */
function tags(markup: string, tag: string): Record<string, string>[] {
  const decode = (v: string) => v.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  return [...markup.matchAll(new RegExp(`<${tag}((?:\\s+[\\w-]+="[^"]*")*)\\s*/?>`, 'g'))].map((m) =>
    Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], decode(a[2])])),
  );
}

const has = (cls: string | undefined, word: string): boolean => (cls ?? '').split(/\s+/).includes(word);

/** The bw-qazu shape: a blocker (t3) two columns before its dependent (x), a card (mid) in the column between. */
function headerBandShape() {
  const groups = [{ id: 'e', title: 'e' }];
  const beads = ['t3', 'mid', 'x', 'k', 'mm'].map((id) => ({ id, epic: 'e' }));
  const edges = [['mm', 'mid'], ['mid', 'x'], ['t3', 'k'], ['t3', 'x']].map(([from, to]) => ({ from, to }));
  return { groups, beads, edges };
}

/** Every 2px along each routed path in `routes`, and the header band (box top .. top + GROUP_PAD_TOP) it falls in, if any. */
function samplesInHeader(routes: EpicRoutes[], boxes: readonly Box[]): { id: string; at: Pt }[] {
  const hits: { id: string; at: Pt }[] = [];
  for (const r of routes)
    for (const path of [...r.routes.routes, ...r.routes.branches, ...r.routes.shared])
      path.points.slice(1).forEach((b, k) => {
        const a = path.points[k];
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
        for (let i = 0; i <= n; i++) {
          const at = { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n };
          for (const box of boxes) if (at.x > box.x && at.x < box.x + box.w && at.y > box.y && at.y < box.y + GROUP_PAD_TOP) hits.push({ id: box.id, at });
        }
      });
  return hits;
}

suite('depBeadEdges: in-epic lines keep out of the epic header (bw-qvsa)', () => {
  test('Dependencies view: no in-epic routed path runs through the header band', async () => {
    const { groups, beads, edges } = headerBandShape();
    const l = await layoutBeads(groups, beads, edges);
    const routes = routeEpicEdges(l.nodes, l.edges, () => 'e', l.groups);
    assert.strictEqual(routes.reduce((n, r) => n + r.edges.length, 0), edges.length, 'every in-epic line is routed');
    assert.deepStrictEqual(samplesInHeader(routes, l.groups).slice(0, 3), []);
  });

  test('the bw-qazu shape placed by hand (blocker, a card between, dependent, one row): the line leaves through the footer, never the header', () => {
    const second = GROUP_PAD_TOP + BEAD_NODE_H + 16;
    const pitch = BEAD_NODE_W + 68; // the layout's column gap (COLUMN_GAP) is not exported
    const box: Box = { id: 'e', x: 0, y: 0, w: 40 + 2 * pitch + BEAD_NODE_W + 40, h: second + BEAD_NODE_H + 20 };
    // A second row under all three leaves no corridor between the rows, so the short way round is over the top.
    const nodes = [0, 1, 2].flatMap((c) => [card(['t3', 'mid', 'x'][c], 40 + c * pitch, GROUP_PAD_TOP), card(`u${c}`, 40 + c * pitch, second)]);
    const edges = [{ from: 't3', to: 'x' }];
    const without = routeEpicEdges(nodes, edges, () => 'e');
    assert.ok(samplesInHeader(without, [box]).length > 0, 'precondition: unguarded, the router runs the line through the header band');
    const routes = routeEpicEdges(nodes, edges, () => 'e', [box]);
    assert.strictEqual(routes.length, 1, 'still routed, not left to layout points');
    assert.deepStrictEqual(samplesInHeader(routes, [box]).slice(0, 3), []);
  });

  test('the dep-route gallery fixture bw-header-band: no routed path enters its keep-out band', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fixture = require(path.join(ROOT, 'src', 'test', 'fixtures', 'edges', 'bw-header-band.json'));
    const routes = routeDependencies(fixture, { nodeWidth: fixture.nodeWidth, nodeHeight: fixture.nodeHeight });
    const [band] = fixture.keepOut as { left: number; right: number; top: number; bottom: number }[];
    const inside = routes.routes.flatMap((p) => p.points).filter((p) => p.x > band.left && p.x < band.right && p.y > band.top && p.y < band.bottom);
    assert.deepStrictEqual(inside, []);
    assert.ok(routes.routes.length === 1 && routes.routes[0].points.some((p) => p.y > 112 + fixture.nodeHeight / 2), 'the line goes round under the second row');
  });

  test('Graph view: no in-epic routed path runs through the header band', async () => {
    const { groups, beads, edges } = headerBandShape();
    const l = await layoutGraphView(groups, beads, edges);
    assert.strictEqual(l.routes.reduce((n, r) => n + r.edges.length, 0), edges.length, 'every in-epic line is routed');
    assert.deepStrictEqual(samplesInHeader(l.routes, l.groups).slice(0, 3), []);
  });
});

suite('depBeadEdges: router output in the Dependencies view (bw-trds.3)', () => {
  test('routeEpicEdges: routes only in-group edges, keeps every card where the layout put it, and bundles both fan-ins', () => {
    const { routes, nodes } = fanInScene();
    assert.strictEqual(routes.length, 1, 'one group with in-group lines');
    const [r] = routes;
    assert.strictEqual(r.group, 'a');
    assert.deepStrictEqual(r.edges, [0, 1, 2, 3], 'the cross-epic x>c (edge 4) is left to the stub layer');
    assert.strictEqual(r.routes.stretch, 1);
    for (const n of r.routes.nodes) {
      const box = nodes.find((b) => b.id === n.id)!;
      assert.deepStrictEqual({ x: n.x, y: n.y }, { x: box.x + box.w / 2, y: box.y + box.h / 2 }, `${n.id} moved`);
    }
    assert.strictEqual(r.routes.bundleCount, 2);
  });

  test('AC1: one arrowhead per destination and one junction per bundle', () => {
    const markup = renderScene();
    const inGroupArrows = tags(markup, 'polygon').filter((t) => has(t.class, 'dep-arrow') && !has(t.class, 'cross'));
    assert.deepStrictEqual(inGroupArrows.map((t) => t['data-to']).sort(), ['b', 'c'], markup);
    const junctions = tags(markup, 'circle').filter((t) => has(t.class, 'dep-junction'));
    assert.deepStrictEqual(junctions.map((t) => t['data-to']).sort(), ['b', 'c']);
    assert.ok(junctions.every((t) => t.r === '2.2'), 'junction radius 2.2');
  });

  test('AC1: every in-group edge is drawn, its branch carrying it and its shared stem carrying the whole bundle', () => {
    const markup = renderScene();
    const members = tags(markup, 'path')
      .filter((t) => t['data-members'] !== undefined)
      .map((t) => t['data-members']);
    for (const key of ['a1>b', 'a2>b', 'b>c', 'd>c']) {
      assert.ok(members.includes(key), `no branch of its own for ${key}: ${JSON.stringify(members)}`);
    }
    assert.ok(members.includes('a1>b a2>b'), `no shared stem for b: ${JSON.stringify(members)}`);
    assert.ok(members.includes('b>c d>c'), `no shared stem for c: ${JSON.stringify(members)}`);
  });

  test('AC1: an arrowhead points right with its tip on the router\'s tip, 8px long', () => {
    const { routes } = fanInScene();
    const stem = routes[0].routes.shared.find((p) => p.kind === 'stem' && p.target === 'b')!;
    const arrow = tags(renderScene(), 'polygon').find((t) => t['data-to'] === 'b')!;
    const pts = arrow.points.split(' ').map((p) => p.split(',').map(Number));
    assert.deepStrictEqual(pts[0], [stem.tip.x, stem.tip.y]);
    assert.ok(pts.slice(1).every(([x]) => Math.abs(x - (stem.tip.x - 8)) < 1e-9), JSON.stringify(pts));
  });

  test('AC1: a line that is not routed (the cross-epic one) ends in an arrowhead too, at its waiting bead', () => {
    const atRest = tags(renderScene(), 'polygon').filter((t) => has(t.class, 'cross'));
    assert.deepStrictEqual(atRest.map((t) => t['data-to']), ['c'], 'the stub reaching c');
    assert.strictEqual(atRest[0].points.split(' ')[0], '1200,366');
    const revealed = tags(renderScene({ revealed: true }), 'polygon').filter((t) => has(t.class, 'cross'));
    assert.deepStrictEqual(revealed.map((t) => t['data-to']), ['c'], 'the full path reaching c');
  });

  test('AC1: without routes, the same edges draw from their layout points (no junctions), each still with an arrowhead', () => {
    const markup = renderScene({ routes: [] });
    assert.strictEqual(tags(markup, 'circle').filter((t) => has(t.class, 'dep-junction')).length, 0);
  });

  test('AC2: selecting a1 lights a1>b, the stem and rail piece it uses, and nothing past b', () => {
    const paths = tags(renderScene({ selected: 'a1' }), 'path').filter((t) => t['data-members'] !== undefined);
    const lit = paths.filter((t) => has(t.class, 'lit')).map((t) => t['data-members']);
    const dim = paths.filter((t) => has(t.class, 'dim')).map((t) => t['data-members']);
    assert.ok(lit.includes('a1>b'), JSON.stringify(lit));
    assert.ok(lit.includes('a1>b a2>b'), `b's shared stem: ${JSON.stringify(lit)}`);
    assert.ok(lit.every((m) => m.split(' ').includes('a1>b')), `lit only where a1>b runs: ${JSON.stringify(lit)}`);
    for (const key of ['a2>b', 'b>c', 'd>c', 'b>c d>c']) {
      assert.ok(dim.includes(key), `${key} should dim: ${JSON.stringify(dim)}`);
    }
    // A shared piece used by a lit line never dims, even though another of its members does.
    assert.ok(paths.every((t) => !(has(t.class, 'lit') && has(t.class, 'dim'))));
  });

  test('AC2: selecting b lights both its blockers\' lines and its line to c with c\'s shared stem, but not d>c', () => {
    const markup = renderScene({ selected: 'b' });
    const paths = tags(markup, 'path').filter((t) => t['data-members'] !== undefined);
    const lit = paths.filter((t) => has(t.class, 'lit')).map((t) => t['data-members']);
    for (const key of ['a1>b', 'a2>b', 'a1>b a2>b', 'b>c', 'b>c d>c']) {
      assert.ok(lit.includes(key), `${key} should light: ${JSON.stringify(lit)}`);
    }
    assert.ok(!lit.includes('d>c'), 'd>c is not b\'s line');
    const junction = tags(markup, 'circle').filter((t) => has(t.class, 'dep-junction'));
    assert.ok(junction.every((t) => has(t.class, 'lit')), 'both bundles carry one of b\'s lines');
    const arrows = tags(markup, 'polygon').filter((t) => has(t.class, 'dep-arrow') && !has(t.class, 'cross'));
    assert.ok(arrows.every((t) => has(t.class, 'lit')), JSON.stringify(arrows));
  });

  test('AC2: selecting d lights d>c and c\'s stem, dims b\'s bundle and b>c\'s own branch', () => {
    const paths = tags(renderScene({ selected: 'd' }), 'path').filter((t) => t['data-members'] !== undefined);
    const lit = paths.filter((t) => has(t.class, 'lit')).map((t) => t['data-members']);
    assert.deepStrictEqual(
      [...new Set(lit)].filter((m) => !m.includes(' ')),
      ['d>c'],
    );
    assert.ok(lit.includes('b>c d>c'));
    const dimmed = paths.filter((t) => has(t.class, 'dim')).map((t) => t['data-members']);
    for (const key of ['a1>b', 'a2>b', 'a1>b a2>b', 'b>c']) assert.ok(dimmed.includes(key), `${key}: ${JSON.stringify(dimmed)}`);
  });

  test('AC2: directNeighbours is one step each way, not the chain', () => {
    const { directNeighbours } = loadDepBeadEdges();
    const { edges } = fanInScene();
    const n = directNeighbours('b', edges);
    assert.deepStrictEqual([...n.blockers].sort(), ['a1', 'a2']);
    assert.deepStrictEqual([...n.dependents], ['c']);
    const a = directNeighbours('a1', edges);
    assert.deepStrictEqual([...a.blockers], []);
    assert.deepStrictEqual([...a.dependents], ['b'], 'c is two steps from a1 and stays out');
    assert.deepStrictEqual([...directNeighbours(undefined, edges).blockers], []);
  });

  test('bw-fwdx: neighbouring fan-ins at the layout pitch keep their shared stems, in place', () => {
    // bw-qazu's shape: dmyj and mmxu each block pwys and yqgh; feqw, pwys, thax.2, thax.3 and yqgh block xggx.
    const rows = 330;
    const nodes: Box[] = [
      card('dmyj', 0, 0),
      card('mmxu', 0, rows * 4),
      card('feqw', 484, 0),
      card('pwys', 484, rows),
      card('thax.2', 484, rows * 2),
      card('thax.3', 484, rows * 3),
      card('yqgh', 484, rows * 4),
      card('xggx', 968, rows * 2),
    ];
    const pairs: [string, string][] = [
      ['dmyj', 'pwys'], ['dmyj', 'yqgh'], ['mmxu', 'pwys'], ['mmxu', 'yqgh'],
      ['feqw', 'xggx'], ['pwys', 'xggx'], ['thax.2', 'xggx'], ['thax.3', 'xggx'], ['yqgh', 'xggx'],
    ];
    const edges = pairs.map(([from, to]) => ({ from, to, points: [] as Pt[] }));
    const [r] = routeEpicEdges(nodes, edges, () => 'a');
    assert.ok(r, 'the epic routes in place');
    assert.strictEqual(r.routes.stretch, 1, 'no card moves');
    assert.ok(r.routes.bundleCount >= 2, `bundleCount ${r.routes.bundleCount}`);
    const stems = r.routes.shared.filter((p) => p.kind === 'stem').map((p) => p.target).sort();
    assert.deepStrictEqual(stems, ['pwys', 'xggx'], 'the fan-ins with room keep their stems');
    const heads = [...r.routes.branches, ...r.routes.shared].filter((p) => p.head > 0).map((p) => p.target);
    for (const t of stems) assert.strictEqual(heads.filter((h) => h === t).length, 1, `${t}: one arrowhead`);
  });

  test('routeEpicEdges on the complex fixture: every box routes in place, one arrowhead per routed destination', async () => {
    const { groups, beads, edges } = complexFoldedFixture();
    const layout = await layoutBeads(groups, beads, edges);
    const epicOf = new Map(beads.map((b): [string, string] => [b.id, b.epic]));
    // As depGraph.tsx groups them: an epic's box in each band on its own.
    const boxOf = (id: string) => `${epicOf.get(id)}@${layout.band[id]}`;
    const routes = routeEpicEdges(layout.nodes, layout.edges, boxOf);
    const inGroup = layout.edges.filter((e) => boxOf(e.from) === boxOf(e.to)).length;
    assert.strictEqual(
      routes.reduce((n, r) => n + r.edges.length, 0),
      inGroup,
      'a group left to its layout points',
    );
    for (const r of routes) {
      assert.strictEqual(r.routes.stretch, 1);
      const heads = [...r.routes.branches, ...r.routes.shared].filter((p) => p.head > 0).map((p) => p.target);
      assert.deepStrictEqual(heads.slice().sort(), [...new Set(r.edges.map((i) => layout.edges[i].to))].sort(), `${r.group}: arrowheads`);
      assert.strictEqual(r.routes.junctions.length, r.routes.bundleCount);
    }
  });
});

suite('depBeadEdges: stub labels in a gap shared by two epic boxes (bw-fjwc)', () => {
  test('four lines crossing one gap within 80px: no two labels overlap and each names its far end once per line', () => {
    const { DepBeadEdges } = loadDepBeadEdges();
    const upper: Box = { id: 'u', x: 0, y: 0, w: 800, h: 200 };
    const lower: Box = { id: 'l', x: 0, y: 300, w: 800, h: 200 };
    const ends: [string, string][] = [['feqw', 'kxcp'], ['pwys', 'kxcp'], ['pwys', 'rcmp'], ['thax', 'smtx']];
    const edges = ends.map(([from, to], i) => ({ from, to, points: [{ x: 100 + i * 20, y: 100 }, { x: 100 + i * 20, y: 400 }] }));
    const groupOf = (id: string) => (['kxcp', 'rcmp', 'smtx'].includes(id) ? 'l' : 'u');
    const markup: string = render(h(DepBeadEdges, { edges, groupBoxes: [upper, lower], groupOf, dim: () => false, revealed: () => false, labelOf: (id: string) => id }));
    const labels = [...markup.matchAll(/<text class="dep-edge-stub-label" x="([-\d.]+)" y="([-\d.]+)" text-anchor="(\w+)">([^<]*)<\/text>/g)].map((m) => {
      const w = m[4].length * 7;
      const x = Number(m[1]);
      return { text: m[4], x: m[3] === 'end' ? x - w : x, y: Number(m[2]) - 12, w, h: 12 };
    });
    assert.strictEqual(labels.length, 8, markup);
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const [a, b] = [labels[i], labels[j]];
        assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), `${a.text} overlaps ${b.text}`);
      }
    }
    assert.deepStrictEqual(labels.map((l) => l.text).sort(), ends.flatMap(([f, t]) => [f, t]).sort());
  });
});
