import * as assert from 'assert';
import { Module } from 'module';
import * as fs from 'fs';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
import { LayoutBead, LayoutEdge, LayoutGroup, layoutBeads, layoutBeadsView, layoutGraphView } from '../../../views/dependencyLayout';
import { impliedAt, splitImplied } from '../../../views/transitiveReduction';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const FILE = path.join(ROOT, 'webview', 'dispatch', 'depBeadEdges.tsx');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function loadDepBeadEdges(): any {
  const result = esbuildLib.buildSync({
    entryPoints: [FILE],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    logLevel: 'silent',
  });
  const mod = new Module(FILE, undefined);
  mod.filename = FILE;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(FILE));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (mod as any)._compile(result.outputFiles[0].text, FILE);
  return mod.exports;
}

const e = (from: string, to: string): LayoutEdge => ({ from, to });
const ids = (xs: readonly LayoutEdge[]) => xs.map((x) => `${x.from}>${x.to}`).sort();

suite('implied dependency lines (bw-ubdh)', function () {
  this.timeout(60_000);

  // bw-mysd's shape: 2->4->7 and the skip 2->7.
  const mysd = [e('m2', 'm4'), e('m4', 'm7'), e('m2', 'm7'), e('m3', 'm7')];

  test('AC1: with no selection an edge A->C is implied when another path A->...->C exists, and the path is kept', () => {
    const { kept, implied } = splitImplied(mysd);
    assert.deepStrictEqual(ids(implied), ['m2>m7']);
    assert.deepStrictEqual(ids(kept), ['m2>m4', 'm3>m7', 'm4>m7']);
  });

  test('AC1: a longer alternative path implies it too, and an edge with no other path is never implied (AC5)', () => {
    const { kept, implied } = splitImplied([e('a', 'b'), e('b', 'c'), e('c', 'd'), e('a', 'd'), e('x', 'd')]);
    assert.deepStrictEqual(ids(implied), ['a>d']);
    assert.deepStrictEqual(ids(kept), ['a>b', 'b>c', 'c>d', 'x>d']);
  });

  test('AC5: a cycle never leaves a bead cut off from what it reaches', () => {
    const edges = [e('x', 'y'), e('y', 'x'), e('x', 'z'), e('y', 'z')];
    const { kept } = splitImplied(edges);
    const reach = (from: string, es: readonly LayoutEdge[]) => {
      const seen = new Set<string>([from]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const q of es) if (seen.has(q.from) && !seen.has(q.to)) (seen.add(q.to), (grew = true));
      }
      return [...seen].sort();
    };
    for (const n of ['x', 'y']) assert.deepStrictEqual(reach(n, kept), reach(n, edges), `${n} reaches the same beads`);
  });

  test('AC1: the result does not depend on the order the edges arrive in', () => {
    const a = splitImplied(mysd);
    const b = splitImplied([...mysd].reverse());
    assert.deepStrictEqual(ids(a.implied), ids(b.implied));
  });

  test('AC2: a selection reveals exactly the implied lines that have the selected bead as an end', () => {
    const { implied } = splitImplied(mysd);
    assert.deepStrictEqual(ids(impliedAt('m2', implied)), ['m2>m7']);
    assert.deepStrictEqual(ids(impliedAt('m7', implied)), ['m2>m7']);
    assert.deepStrictEqual(ids(impliedAt('m4', implied)), [], 'the middle bead is not an end');
    assert.deepStrictEqual(ids(impliedAt(undefined, implied)), [], 'clearing the selection hides it again');
  });

  const groups: LayoutGroup[] = [{ id: 'E', title: 'E' }];
  const beads = (names: string[]): LayoutBead[] => names.map((id) => ({ id, epic: 'E' }));
  const names = ['m2', 'm3', 'm4', 'm7'];

  test('AC1/AC3: the layout draws the reduced edge set and routes the implied line on its own', async () => {
    const l = await layoutGraphView(groups, beads(names), mysd);
    assert.deepStrictEqual(ids(l.edges), ['m2>m4', 'm3>m7', 'm4>m7']);
    assert.deepStrictEqual(ids(l.implied), ['m2>m7']);
    assert.ok(l.implied[0].points.length >= 2, 'the implied line has a route');
  });

  test('AC3: columns and routes come from the reduced edge set: adding the implied line moves no card and reroutes no line', async () => {
    const withIt = await layoutGraphView(groups, beads(names), mysd);
    const without = await layoutGraphView(groups, beads(names), mysd.filter((x) => x.to !== 'm7' || x.from !== 'm2'));
    assert.deepStrictEqual(withIt.nodes, without.nodes);
    assert.deepStrictEqual(withIt.edges, without.edges);
    assert.deepStrictEqual(withIt.routes, without.routes);
    assert.deepStrictEqual(withIt.width, without.width);
    assert.deepStrictEqual(withIt.height, without.height);
  });

  test('bw-pqwb AC1: the Dependencies view at rest draws no A->C line when A->B->C implies it, and places cards from the reduced set', async () => {
    const abc = [e('A', 'B'), e('B', 'C'), e('A', 'C')];
    const l = await layoutBeadsView(groups, beads(['A', 'B', 'C']), abc);
    assert.deepStrictEqual(ids(l.edges), ['A>B', 'B>C'], 'the implied line is not among the drawn lines');
    assert.deepStrictEqual(ids(l.implied), ['A>C']);
    assert.ok(l.implied[0].points.length >= 2, 'and has a route of its own');
    const reduced = await layoutBeads(groups, beads(['A', 'B', 'C']), [e('A', 'B'), e('B', 'C')]);
    assert.deepStrictEqual(l.nodes, reduced.nodes, 'cards are placed from the reduced set');
    assert.deepStrictEqual(l.edges.map((x) => x.points), reduced.edges.map((x) => x.points), 'and the other lines routed from it');
  });

  test('bw-pqwb AC1: selecting A or C draws that line dotted, as the Graph view does', async () => {
    const l = await layoutBeadsView(groups, beads(['A', 'B', 'C']), [e('A', 'B'), e('B', 'C'), e('A', 'C')]);
    assert.deepStrictEqual(ids(impliedAt('A', l.implied)), ['A>C']);
    assert.deepStrictEqual(ids(impliedAt('C', l.implied)), ['A>C']);
    assert.deepStrictEqual(ids(impliedAt('B', l.implied)), []);
    const src = fs.readFileSync(path.join(ROOT, 'webview', 'dispatch', 'depGraph.tsx'), 'utf8');
    assert.match(src, /<DepBeadEdges[^>]*\bimplied\b/s, 'depGraph.tsx draws the implied lines through DepBeadEdges implied');
    assert.match(src, /impliedAt\(state\.selected,/, 'only those the selection has an end of');
  });

  test('AC2: a line drawn as implied is marked by its dotted class, not colour alone, and lit like a direct line', () => {
    const { DepBeadEdges } = loadDepBeadEdges();
    const line = { from: 'a', to: 'c', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 80, y: 30 }] };
    const markup = render(
      h(DepBeadEdges, { edges: [line], implied: true, groupBoxes: [], groupOf: () => 'g', dim: () => false, lit: () => true, revealed: () => true, labelOf: (id: string) => id }),
    );
    assert.match(markup, /class="dep-edge[^"]*\bimplied\b[^"]*"/, 'the path carries the implied class');
    assert.match(markup, /class="dep-edge[^"]*\blit\b[^"]*"/, 'and is lit');
    assert.match(markup, /class="dep-arrow[^"]*\bimplied\b/, 'its arrowhead too');
    const plain = render(h(DepBeadEdges, { edges: [line], groupBoxes: [], groupOf: () => 'g', dim: () => false, revealed: () => true, labelOf: (id: string) => id }));
    assert.doesNotMatch(plain, /implied/);
  });
});
