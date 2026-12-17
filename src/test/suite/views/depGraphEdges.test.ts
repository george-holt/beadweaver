import * as assert from 'assert';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
import { crossingFixture, skipLevelFixture } from '../../fixtures/edges/dependencyViewFixture';
import { complexFoldedFixture } from '../../fixtures/edges/complexScenarioFixture';
import { Box, Pt, layoutBeads } from '../../../views/dependencyLayout';
import { GRAPH_SCALE, GROUP_HEAD_H, GROUP_HEAD_X, GROUP_HEAD_Y } from '../../../views/dispatchGraphModel';
import { STUB_LABEL_LINE_H, StubLabelPlacement, clipToBox, edgeStubs, showsFullPath, stubLabelPlacement } from '../../../views/depGraphEdges';
import { DrawnPiece, JUMP_R, depJumps, depPathsWithJumps, pathFor, roundedPathFor } from '../../../views/depGraphJumps';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const DEP_BEAD_EDGES_FILE = path.join(ROOT, 'webview', 'dispatch', 'depBeadEdges.tsx');

/**
 * Compiles `webview/dispatch/depBeadEdges.tsx` to an in-memory CommonJS module and loads it, the same way
 * `beadweaverMark.test.ts` loads its own webview component: `webview/` sits outside this program's
 * `rootDir` (src/), so it is bundled and loaded this way at test run time rather than with a static
 * `import`, which `tsc -p ./` would reject (TS6059). `depGraphEdges.ts` (a `src/` module) is left external
 * to `require` so this test exercises the exact same compiled module the geometry assertions below import
 * directly, not a bundled copy of it.
 */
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
  const code = result.outputFiles[0].text;
  const mod = new Module(DEP_BEAD_EDGES_FILE, undefined);
  mod.filename = DEP_BEAD_EDGES_FILE;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(DEP_BEAD_EDGES_FILE));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (mod as any)._compile(code, DEP_BEAD_EDGES_FILE);
  return mod.exports;
}

suite('depGraphEdges: box-clipped stubs for a cross-epic edge (bw-gkqm.5)', () => {
  test('clipToBox: a straight horizontal run is cut exactly at the right border it exits through', () => {
    const box: Box = { id: 'a', x: 0, y: 0, w: 100, h: 50 };
    const clipped = clipToBox([{ x: 20, y: 25 }, { x: 180, y: 25 }], box);
    assert.deepStrictEqual(clipped, [{ x: 20, y: 25 }, { x: 100, y: 25 }]);
  });

  test('clipToBox: a bend inside the box, then an exit through the bottom border', () => {
    const box: Box = { id: 'a', x: 0, y: 0, w: 100, h: 50 };
    const clipped = clipToBox(
      [
        { x: 10, y: 10 },
        { x: 10, y: 40 },
        { x: 90, y: 40 },
        { x: 90, y: 120 },
      ],
      box,
    );
    assert.deepStrictEqual(clipped, [
      { x: 10, y: 10 },
      { x: 10, y: 40 },
      { x: 90, y: 40 },
      { x: 90, y: 50 },
    ]);
  });

  test('clipToBox: a path that never leaves the box comes back unchanged', () => {
    const box: Box = { id: 'a', x: 0, y: 0, w: 100, h: 50 };
    const points = [{ x: 10, y: 10 }, { x: 10, y: 30 }, { x: 60, y: 30 }];
    assert.deepStrictEqual(clipToBox(points, box), points);
  });

  test('edgeStubs: each end stays inside its own box and never reaches the other', () => {
    const fromBox: Box = { id: 'a', x: 0, y: 0, w: 60, h: 40 };
    const toBox: Box = { id: 'b', x: 400, y: 0, w: 60, h: 40 };
    const points: Pt[] = [{ x: 50, y: 20 }, { x: 200, y: 20 }, { x: 200, y: 20 }, { x: 410, y: 20 }];
    const { fromStub, toStub } = edgeStubs(points, fromBox, toBox);
    for (const p of fromStub) {
      assert.ok(p.x >= fromBox.x && p.x <= fromBox.x + fromBox.w, `fromStub point ${JSON.stringify(p)} left fromBox`);
      assert.ok(!(p.x >= toBox.x && p.x <= toBox.x + toBox.w), `fromStub point ${JSON.stringify(p)} reached toBox`);
    }
    for (const p of toStub) {
      assert.ok(p.x >= toBox.x && p.x <= toBox.x + toBox.w, `toStub point ${JSON.stringify(p)} left toBox`);
      assert.ok(!(p.x >= fromBox.x && p.x <= fromBox.x + fromBox.w), `toStub point ${JSON.stringify(p)} reached fromBox`);
    }
  });

  test('showsFullPath: only a same-group edge is full by default; a cross-group one needs revealed=true', () => {
    assert.strictEqual(showsFullPath(false, false), true);
    assert.strictEqual(showsFullPath(false, true), true);
    assert.strictEqual(showsFullPath(true, false), false);
    assert.strictEqual(showsFullPath(true, true), true);
  });
});

/** A group's header rect: the Graph view's lane head, inside the box at GROUP_HEAD_X/Y and GROUP_HEAD_H tall
 * (bw-uczr.15; it was a label above the box, `top: -18px`, the shape the "full-width orthogonal run through the
 * 'Documentation' label" bug, bw-gkqm's own cited screenshot, hit). */
function labelRect(box: Box): { x: number; y: number; w: number; h: number } {
  // The header text, not the box's whole width (bw-tzap.4): epic boxes stack, so a line leaves one through its top or
  // bottom border, and only where the title is does that cross the header.
  return { x: box.x + GROUP_HEAD_X, y: box.y + GROUP_HEAD_Y, w: Math.min(box.w - 2 * GROUP_HEAD_X, 220), h: GROUP_HEAD_H };
}

function segsIntersectRect(a: Pt, b: Pt, r: { x: number; y: number; w: number; h: number }): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.x, r.x + r.w - a.x, a.y - r.y, r.y + r.h - a.y];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) {
        return false;
      }
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) {
          return false;
        }
        if (t > t0) {
          t0 = t;
        }
      } else {
        if (t < t0) {
          return false;
        }
        if (t < t1) {
          t1 = t;
        }
      }
    }
  }
  return true;
}

function polylineIntersectsRect(points: readonly Pt[], r: { x: number; y: number; w: number; h: number }): boolean {
  for (let i = 1; i < points.length; i++) {
    if (segsIntersectRect(points[i - 1], points[i], r)) {
      return true;
    }
  }
  return false;
}

function pointInBox(p: Pt, box: Box): boolean {
  return p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
}

suite('depGraphEdges: on the dependency-view gallery fixture (bw-gkqm.5)', () => {
  async function layout() {
    const fixture = skipLevelFixture();
    const { groups, beads } = fixture;
    // The fixture's three chains are three dependency groups, which layoutBeads now stacks (bw-tzap.4); these tests are
    // about a cross-epic line passing other epics' boxes, so two in-epic edges join them into one group, as before.
    const edges = [...fixture.edges, { from: 'a1', to: 'a2' }, { from: 'a1', to: 'a3' }];
    const result = await layoutBeads(groups, beads, edges);
    const epicOf = new Map(beads.map((b): [string, string] => [b.id, b.epic]));
    const boxAt = new Map(result.groups.map((b): [string, Box] => [b.id, b]));
    return { groups, beads, edges, result, epicOf, boxAt };
  }

  test('premise: the skip-level fixture has a cross-epic edge whose full, unclipped path actually crosses another group\'s label (seen red first)', async () => {
    // Proves the fixture is meaningful, and reproduces the epic's own cited bug exactly: ELK places group
    // `d` higher than `a`/`b`/`c` (its beads need less height), so `a2 -> d2`'s unclipped path has to climb
    // through y=60 to reach it -- squarely inside `b`'s and `c`'s label band (`labelRect`, computed from
    // depGraph.css's `top: -18px`), well above either's own box. Before the stub rule this is exactly what
    // rendered: a line crossing a group label it has nothing to do with (dependencies-dark.png). The AC1
    // tests below assert this stops happening once `edgeStubs` clips the rest-drawn pieces.
    // bw-hgdz: at the 2x geometry the label text does not scale, so this fixture's a2->d2 run (y 144) now clears b's
    // and c's real 14px label (y 147..161) by 3px. The premise is about the fixture's shape -- a cross-epic line
    // passing just over foreign groups, where their labels sit -- so it checks the label band at the canvas scale.
    const band = (box: Box) => ({ x: box.x, y: box.y - 18 * GRAPH_SCALE, w: box.w, h: 18 * GRAPH_SCALE });
    const { result, epicOf, boxAt } = await layout();
    let sawForeignLabelHit = 0;
    for (const e of result.edges) {
      const [fromEpic, toEpic] = [epicOf.get(e.from)!, epicOf.get(e.to)!];
      if (fromEpic === toEpic) {
        continue;
      }
      for (const [groupId, box] of boxAt) {
        if (groupId === fromEpic || groupId === toEpic) {
          continue;
        }
        if (polylineIntersectsRect(e.points as Pt[], band(box))) {
          sawForeignLabelHit++;
        }
      }
    }
    assert.ok(sawForeignLabelHit > 0, 'premise: expected at least one cross-epic edge to cross a group label it does not belong to, unclipped');
  });

  test('AC1: at rest, no cross-epic edge stub enters a group box it does not belong to', async () => {
    const { result, epicOf, boxAt } = await layout();
    for (const e of result.edges) {
      const [fromEpic, toEpic] = [epicOf.get(e.from)!, epicOf.get(e.to)!];
      if (fromEpic === toEpic) {
        continue; // same-group edges draw in full; they stay inside their one shared box (dependencyLayout.ts, layoutBeads's own doc comment).
      }
      const [fromBox, toBox] = [boxAt.get(fromEpic)!, boxAt.get(toEpic)!];
      const { fromStub, toStub } = edgeStubs(e.points, fromBox, toBox);
      for (const [groupId, box] of boxAt) {
        if (groupId === fromEpic) {
          assert.ok(toStub.every((p) => !pointInBox(p, box)), `${e.from}>${e.to}: toStub enters ${groupId}'s box`);
        } else if (groupId === toEpic) {
          assert.ok(fromStub.every((p) => !pointInBox(p, box)), `${e.from}>${e.to}: fromStub enters ${groupId}'s box`);
        } else {
          assert.ok(fromStub.every((p) => !pointInBox(p, box)), `${e.from}>${e.to}: fromStub enters unrelated ${groupId}'s box`);
          assert.ok(toStub.every((p) => !pointInBox(p, box)), `${e.from}>${e.to}: toStub enters unrelated ${groupId}'s box`);
        }
      }
    }
  });

  test('AC1: label intersections = 0, at rest, for every edge (same-group full paths and cross-group stubs alike)', async () => {
    const { result, epicOf, boxAt } = await layout();
    const labelRects = [...boxAt.values()].map(labelRect);
    for (const e of result.edges) {
      const [fromEpic, toEpic] = [epicOf.get(e.from)!, epicOf.get(e.to)!];
      const atRest: Pt[][] =
        fromEpic === toEpic
          ? [e.points as Pt[]]
          : (() => {
              const { fromStub, toStub } = edgeStubs(e.points, boxAt.get(fromEpic)!, boxAt.get(toEpic)!);
              return [fromStub, toStub];
            })();
      for (const piece of atRest) {
        for (const rect of labelRects) {
          assert.ok(!polylineIntersectsRect(piece, rect), `${e.from}>${e.to}: a rest-drawn piece crosses a group label`);
        }
      }
    }
  });

  // bw-uczr.13: with the Graph view's card filling its group to 10px of the border, a stub label drawn from its
  // cut point into the box printed over the card there ("demo-i18n5" over "Blocked by 2", Documentation, in the
  // complex bw-demo). A 10-character label (that id's length) at the 12px meta font's ~7px per character.
  test('stub labels: at rest, no far-end label prints over any bead card', async () => {
    const { result, epicOf, boxAt } = await layout();
    const LABEL_W = 10 * 7;
    const rectOf = (p: StubLabelPlacement) => ({ x: p.anchor === 'end' ? p.x - LABEL_W : p.x, y: p.y - STUB_LABEL_LINE_H, w: LABEL_W, h: STUB_LABEL_LINE_H });
    const overlaps = (a: { x: number; y: number; w: number; h: number }, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const e of result.edges) {
      const [fromEpic, toEpic] = [epicOf.get(e.from)!, epicOf.get(e.to)!];
      if (fromEpic === toEpic) {
        continue;
      }
      const [fromBox, toBox] = [boxAt.get(fromEpic)!, boxAt.get(toEpic)!];
      const { fromStub, toStub } = edgeStubs(e.points, fromBox, toBox);
      const labels = [rectOf(stubLabelPlacement(fromStub[fromStub.length - 1], fromBox, 'from')), rectOf(stubLabelPlacement(toStub[0], toBox, 'to'))];
      for (const [n, label] of labels.entries()) {
        for (const node of result.nodes) {
          assert.ok(!overlaps(label, node), `${e.from}>${e.to}: its ${n === 0 ? 'from' : 'to'}-stub label ${JSON.stringify(label)} prints over ${node.id}`);
        }
      }
    }
  });

  test('AC3: positions are unchanged by this bead -- a fixed snapshot of the fixture\'s node and group positions', async () => {
    const { result } = await layout();
    const nodeAt = new Map(result.nodes.map((n): [string, Box] => [n.id, n]));
    const groupAt = new Map(result.groups.map((g): [string, Box] => [g.id, g]));
    // Captured from this fixture's own real layoutBeads output (unchanged by this bead: dependencyLayout.ts
    // is not touched). A future change that moves a node or a group box here is a layout regression, not
    // a rendering one, and should fail this test rather than the rendering tests above.
    // Re-captured by bw-uczr.13, which lays each bead out at the Graph view card size (208x66, was 128x30): a
    // group is now one card plus its 10px side padding wide (228), and groups sit 80px apart (was 44) so the
    // gutter holds a stub's far-end label. Re-captured by bw-hgdz at the 2x card (416x132) and 2x spacing: every
    // number is twice the 1x snapshot's (16, 228, 258, ...) but for ELK's own rounding of the a/b/c row (165, not 166).
    // Re-captured by bw-tzap.4 for the fixture joined into one dependency group (layout() above), whose epics stack
    // one per row, each as wide as the group, a bead's column its depth along every line.
    // Re-captured by bw-tzap.6: each group's header is the 460x78 epic header control (was 24px high), so every
    // group is 54px taller and the rows below it sit 54px lower per group above.
    // Re-captured by bw-cdjv: the header is a 36px strip and the first card sits 48px below the box top (was 122), so
    // every group is 74px shorter and the rows below sit 74px higher per group above.
    // Re-captured by bw-wwfh: the first card sits 96px below the box top (the gap doubled, with the Story row in it), so
    // every group is 48px taller and the rows below sit 48px lower per group above.
    assert.deepStrictEqual(groupAt.get('a'), { id: 'a', x: 32, y: 32, w: 1888, h: 396 });
    // Re-captured by bw-fjwc: a gap crossed by several lines grows to hold their stub labels (16px a line, 16px over).
    assert.deepStrictEqual(groupAt.get('b'), { id: 'b', x: 32, y: 492, w: 1888, h: 248 });
    assert.deepStrictEqual(groupAt.get('c'), { id: 'c', x: 32, y: 820, w: 1888, h: 396 });
    assert.deepStrictEqual(groupAt.get('d'), { id: 'd', x: 32, y: 1280, w: 1888, h: 248 });
    assert.deepStrictEqual(nodeAt.get('a1'), { id: 'a1', x: 52, y: 128, w: 416, h: 132 });
    assert.deepStrictEqual(nodeAt.get('d2'), { id: 'd2', x: 1020, y: 1376, w: 416, h: 132 });
  });
});

// bw-uczr.18: in the epic-rows layout a cross-epic line leaves its row through the top or bottom border into the
// gap between rows; its stub's label belongs in that gap, never inside either row.
suite('depGraphEdges: stubLabelPlacement at a top or bottom cut point (bw-uczr.18)', () => {
  const upper: Box = { id: 'a', x: 0, y: 0, w: 400, h: 200 };
  const lower: Box = { id: 'b', x: 0, y: 280, w: 400, h: 200 };
  const LABEL_W = 10 * 7;
  const rectOf = (p: StubLabelPlacement) => ({ id: 'label', x: p.anchor === 'end' ? p.x - LABEL_W : p.x, y: p.y - STUB_LABEL_LINE_H, w: LABEL_W, h: STUB_LABEL_LINE_H });
  const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  test('stubLabelPlacement: a label at a bottom cut sits in the gap below, outside both boxes', () => {
    for (const end of ['from', 'to'] as const) {
      const label = rectOf(stubLabelPlacement({ x: 120, y: upper.y + upper.h }, upper, end));
      assert.ok(!overlaps(label, upper) && !overlaps(label, lower), `${end}: ${JSON.stringify(label)}`);
      assert.ok(label.y >= upper.y + upper.h && label.y + label.h <= lower.y, `${end}: ${JSON.stringify(label)} is not in the gap`);
    }
  });

  test('stubLabelPlacement: a label at a top cut sits in the gap above, outside both boxes', () => {
    for (const end of ['from', 'to'] as const) {
      const label = rectOf(stubLabelPlacement({ x: 120, y: lower.y }, lower, end));
      assert.ok(!overlaps(label, upper) && !overlaps(label, lower), `${end}: ${JSON.stringify(label)}`);
      assert.ok(label.y >= upper.y + upper.h && label.y + label.h <= lower.y, `${end}: ${JSON.stringify(label)} is not in the gap`);
    }
  });

  test('stubLabelPlacement: stacked labels at one border move further into the gap, never into the box', () => {
    const first = rectOf(stubLabelPlacement({ x: 120, y: upper.y + upper.h }, upper, 'from', 0));
    const second = rectOf(stubLabelPlacement({ x: 120, y: upper.y + upper.h }, upper, 'from', 1));
    assert.ok(!overlaps(first, second), 'two stacked labels overprint');
    assert.ok(second.y > first.y, 'below the box, the second label should sit lower');
    const top0 = rectOf(stubLabelPlacement({ x: 120, y: lower.y }, lower, 'to', 0));
    const top1 = rectOf(stubLabelPlacement({ x: 120, y: lower.y }, lower, 'to', 1));
    assert.ok(!overlaps(top0, top1) && top1.y < top0.y && !overlaps(top1, lower));
  });

  test('stubLabelPlacement: a left or right cut is unchanged (beside the box, from above / to below the line)', () => {
    assert.deepStrictEqual(stubLabelPlacement({ x: 400, y: 50 }, upper, 'from'), { x: 404, y: 46, anchor: 'start' });
    assert.deepStrictEqual(stubLabelPlacement({ x: 0, y: 50 }, upper, 'to'), { x: -4, y: 66, anchor: 'end' });
  });
});

suite('depGraphEdges: DepBeadEdges webview layer (bw-gkqm.5)', () => {
  const groupBoxes: Box[] = [
    { id: 'a', x: 0, y: 0, w: 60, h: 40 },
    { id: 'b', x: 300, y: 0, w: 60, h: 40 },
  ];
  const edges: { from: string; to: string; points: Pt[] }[] = [
    { from: 'n1', to: 'n2', points: [{ x: 50, y: 20 }, { x: 150, y: 20 }, { x: 310, y: 20 }] },
  ];
  const groupOf = (id: string): string => (id === 'n1' ? 'a' : 'b');
  const neverDim = () => false;

  test('AC1: at rest (not hovered, no selection), a cross-epic edge draws as two stub pieces, not one full path', () => {
    const { DepBeadEdges } = loadDepBeadEdges();
    const markup = render(h(DepBeadEdges, { edges, groupBoxes, groupOf, dim: neverDim, revealed: () => false, labelOf: (id: string) => id }));
    assert.ok(markup.includes('dep-edge-group stub'), `expected a stub group in: ${markup}`);
    assert.ok(!markup.includes('dep-edge-group full'), `expected no full group in: ${markup}`);
    assert.strictEqual((markup.match(/<path/g) ?? []).length, 2, 'expected two separate stub paths');
  });

  test('AC2: hovering either end reveals the full path instead of the stub', () => {
    const { DepBeadEdges } = loadDepBeadEdges();
    const hoveredFrom = render(
      h(DepBeadEdges, { edges, groupBoxes, groupOf, dim: neverDim, revealed: (from: string) => from === 'n1', labelOf: (id: string) => id }),
    );
    assert.ok(hoveredFrom.includes('dep-edge-group full'), `expected a full group when the from-end is hovered: ${hoveredFrom}`);
    assert.ok(!hoveredFrom.includes('dep-edge-group stub'), `expected no stub group when revealed: ${hoveredFrom}`);

    const hoveredTo = render(
      h(DepBeadEdges, { edges, groupBoxes, groupOf, dim: neverDim, revealed: (_from: string, to: string) => to === 'n2', labelOf: (id: string) => id }),
    );
    assert.ok(hoveredTo.includes('dep-edge-group full'), `expected a full group when the to-end is hovered: ${hoveredTo}`);
  });

  test('AC2: an edge on the current selection path is also revealed in full', () => {
    const { DepBeadEdges } = loadDepBeadEdges();
    const markup = render(h(DepBeadEdges, { edges, groupBoxes, groupOf, dim: neverDim, revealed: () => true, labelOf: (id: string) => id }));
    assert.ok(markup.includes('dep-edge-group full'));
  });

  test('a same-group edge always draws in full, revealed or not', () => {
    const { DepBeadEdges, pathFor } = loadDepBeadEdges();
    const sameGroupEdges = [{ from: 'n1', to: 'n3', points: [{ x: 10, y: 10 }, { x: 50, y: 10 }] }];
    const sameGroupOf = () => 'a';
    const markup = render(h(DepBeadEdges, { edges: sameGroupEdges, groupBoxes, groupOf: sameGroupOf, dim: neverDim, revealed: () => false, labelOf: (id: string) => id }));
    assert.ok(markup.includes('dep-edge-group full'));
    assert.ok(markup.includes(pathFor(sameGroupEdges[0].points).replace(/&/g, '&amp;')));
  });
});

suite('depGraphEdges: cross-epic lines turn with rounded corners like in-epic lines (bw-pmgy)', () => {
  const boxes: Box[] = [
    { id: 'a', x: 0, y: 0, w: 100, h: 200 },
    { id: 'b', x: 300, y: 0, w: 100, h: 200 },
  ];
  // Right-angle turns inside both boxes and in the gutter between them.
  const bent: Pt[] = [{ x: 20, y: 40 }, { x: 60, y: 40 }, { x: 60, y: 120 }, { x: 200, y: 120 }, { x: 200, y: 160 }, { x: 340, y: 160 }];
  const groupOf = (id: string): string => (id.startsWith('n1') ? 'a' : 'b');
  const base = { groupBoxes: boxes, groupOf, dim: () => false, labelOf: (id: string) => id };
  const paths = (props: Record<string, unknown>): string[] => [...render(h(loadDepBeadEdges().DepBeadEdges, { ...base, ...props })).matchAll(/<path[^>]* d="([^"]*)"/g)].map((m) => m[1]);
  /** A bare right-angle turn: a straight run, then a straight run at 90 degrees, joined with no curve between. */
  const squareTurn = (d: string): boolean => {
    const steps = [...d.matchAll(/([MLC])([^MLC]*)/g)].map((m) => ({ cmd: m[1], end: m[2].trim().split(/[ ,]+/).map(Number).slice(-2) }));
    return steps.some((s, i) => {
      if (i < 2 || s.cmd !== 'L' || steps[i - 1].cmd !== 'L') {
        return false;
      }
      const [a, b, c] = [steps[i - 2].end, steps[i - 1].end, s.end];
      return (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) === 0;
    });
  };
  const edge = { from: 'n1', to: 'n2', points: bent };

  test('a cross-epic line drawn whole turns with quadratic-cubic corners, no bare M/L right angle', () => {
    const ds = paths({ edges: [edge], revealed: () => true });
    assert.strictEqual(ds.length, 1);
    assert.ok(ds[0].includes('C'), ds[0]);
    assert.ok(!squareTurn(ds[0]), ds[0]);
  });

  test('a cross-epic stub turns with rounded corners too', () => {
    const ds = paths({ edges: [edge], revealed: () => false });
    assert.strictEqual(ds.length, 2);
    assert.ok(ds.some((d) => d.includes('C')), ds.join(' | '));
    assert.ok(ds.every((d) => !squareTurn(d)), ds.join(' | '));
  });

  test('an implied line turns with rounded corners too', () => {
    const ds = paths({ edges: [edge], revealed: () => true, implied: true });
    assert.ok(ds[0].includes('C') && !squareTurn(ds[0]), ds[0]);
  });

  test('a corner never takes more than half of either run', () => {
    const d = roundedPathFor([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 100 }]);
    assert.strictEqual(d, 'M0 0 L10 0 C16.667 0 20 3.333 20 10 L20 100');
  });

  test('a straight line is unchanged: M then L, as pathFor draws it', () => {
    const pts = [{ x: 0, y: 5 }, { x: 80, y: 5 }];
    assert.strictEqual(roundedPathFor(pts), pathFor(pts));
  });
});

suite('depGraphEdges: arc jumps where one edge crosses another (bw-gkqm.7)', () => {
  const H: DrawnPiece = { key: 'h', points: [{ x: 0, y: 50 }, { x: 100, y: 50 }] };
  const vAt = (x: number, key = `v${x}`): DrawnPiece => ({ key, points: [{ x, y: 0 }, { x, y: 100 }] });

  test('JUMP_R is the lanes graph\'s 5px', () => {
    assert.strictEqual(JUMP_R, 5);
  });

  test('a single crossing: the horizontal run gets one semicircle of radius JUMP_R, centred on the crossing; the vertical is unchanged', () => {
    const v = vAt(40);
    assert.deepStrictEqual(depJumps([H, v]), [{ keys: ['h'], axis: 'h', line: 50, lo: 35, hi: 45 }]);
    const paths = depPathsWithJumps([H, v]);
    assert.strictEqual(paths.get('h'), 'M 0 50 L 35 50 A 5 5 0 0 1 45 50 L 100 50');
    assert.strictEqual(paths.get('v40'), pathFor(v.points));
  });

  test('a run drawn right to left still bows up (same arc, reversed sweep)', () => {
    const back: DrawnPiece = { key: 'h', points: [{ x: 100, y: 50 }, { x: 0, y: 50 }] };
    assert.strictEqual(depPathsWithJumps([back, vAt(40)]).get('h'), 'M 100 50 L 45 50 A 5 5 0 0 0 35 50 L 0 50');
  });

  test('never both: only horizontal runs jump, and a vertical run never does, even where the horizontal has no room', () => {
    // The lanes graph hands a crowded crossing to the vertical run (bw-gkqm.9); this view leaves it plain.
    const bent: DrawnPiece = { key: 'h', points: [{ x: 0, y: 50 }, { x: 100, y: 50 }, { x: 100, y: 90 }] };
    const v = vAt(97);
    assert.deepStrictEqual(depJumps([bent, v]), []);
    assert.ok(depJumps([H, vAt(40), vAt(60)]).every((j) => j.axis === 'h'));
  });

  test('crossings closer than 2*JUMP_R merge into one wider arc; exactly 2*JUMP_R apart they stay two', () => {
    assert.deepStrictEqual(depJumps([H, vAt(40), vAt(48)]), [{ keys: ['h'], axis: 'h', line: 50, lo: 35, hi: 53 }]);
    assert.strictEqual(depPathsWithJumps([H, vAt(40), vAt(48)]).get('h'), 'M 0 50 L 35 50 A 9 9 0 0 1 53 50 L 100 50');
    assert.deepStrictEqual(depJumps([H, vAt(40), vAt(50)]), [
      { keys: ['h'], axis: 'h', line: 50, lo: 35, hi: 45 },
      { keys: ['h'], axis: 'h', line: 50, lo: 45, hi: 55 },
    ]);
  });

  test('no jump within JUMP_R of a bend of the horizontal run', () => {
    const bent: DrawnPiece = { key: 'h', points: [{ x: 0, y: 50 }, { x: 100, y: 50 }, { x: 100, y: 90 }] };
    // The corner (bw-pmgy) rounds the last 20px of the run (half the 40px drop), so the straight run ends at x = 80:
    // a crossing within JUMP_R of that end, or out on the curve itself, stays plain.
    assert.deepStrictEqual(depJumps([bent, vAt(96)]), []);
    assert.deepStrictEqual(depJumps([bent, vAt(94)]), []);
    assert.deepStrictEqual(depJumps([bent, vAt(76)]), []);
    assert.deepStrictEqual(depJumps([bent, vAt(74)]), [{ keys: ['h'], axis: 'h', line: 50, lo: 69, hi: 79 }]);
  });

  test('no jump within JUMP_R of an endpoint', () => {
    assert.deepStrictEqual(depJumps([H, vAt(3)]), []);
    assert.deepStrictEqual(depJumps([H, vAt(97)]), []);
  });

  test('a collinear midpoint ELK emits is not a bend', () => {
    const split: DrawnPiece = { key: 'h', points: [{ x: 0, y: 50 }, { x: 40, y: 50 }, { x: 40, y: 50 }, { x: 100, y: 50 }] };
    assert.deepStrictEqual(depJumps([split, vAt(42)]), [{ keys: ['h'], axis: 'h', line: 50, lo: 37, hi: 47 }]);
  });

  test('no jump within JUMP_R of a stub tip dot', () => {
    assert.deepStrictEqual(depJumps([H, vAt(40)], { points: [{ x: 48, y: 52 }] }), []);
    assert.strictEqual(depJumps([H, vAt(40)], { points: [{ x: 80, y: 52 }] }).length, 1);
  });

  test('no jump within JUMP_R of a stub label', () => {
    // The arc tops out at y = 45; a label whose box ends at y = 42 sits within JUMP_R of it.
    assert.deepStrictEqual(depJumps([H, vAt(40)], { rects: [{ x: 30, y: 30, w: 20, h: 12 }] }), []);
    assert.strictEqual(depJumps([H, vAt(40)], { rects: [{ x: 30, y: 10, w: 20, h: 12 }] }).length, 1);
  });

  test('computed against drawn pieces only: a crossing with a piece not passed in is no jump', () => {
    assert.deepStrictEqual(depJumps([H]), []);
  });
});

/** Every arc in rendered markup, as `x0-x1@y`: what the drawn path data carries at each crossing. */
function arcsIn(markup: string): string[] {
  return [...markup.matchAll(/L (\S+) (\S+) A \S+ \S+ 0 0 [01] (\S+) \S+/g)].map((m) => `${m[1]}-${m[3]}@${m[2]}`).sort();
}

suite('depGraphEdges: arc jumps on the dependency-view gallery fixture (bw-gkqm.7)', () => {
  const f = crossingFixture();
  const groupOf = (id: string): string => f.groupOf[id];
  const props = (revealed: boolean) => ({ edges: f.edges, groupBoxes: f.groupBoxes, groupOf, dim: () => false, revealed: () => revealed, labelOf: (id: string) => id });

  test('AC3: the merged pair draws one wide arc (x 75..93 at y 100), and the crossing 3px from a bend stays plain', () => {
    const pieces = f.edges.map((e): DrawnPiece => ({ key: `${e.from}>${e.to}`, points: e.points }));
    const jumps = depJumps(pieces);
    assert.deepStrictEqual(
      jumps.filter((j) => j.keys[0] === 'h1a>h1b'),
      [{ keys: ['h1a>h1b'], axis: 'h', line: 100, lo: 75, hi: 93 }],
    );
    assert.ok(!jumps.some((j) => j.keys.includes('bentA>bentB') || j.keys.includes('v3a>v3b')), JSON.stringify(jumps));
    const paths = depPathsWithJumps(pieces);
    assert.strictEqual(paths.get('h1a>h1b'), 'M 20 100 L 75 100 A 9 9 0 0 1 93 100 L 180 100');
    assert.strictEqual(paths.get('bentA>bentB'), roundedPathFor(f.edges[3].points));
    assert.strictEqual(paths.get('v3a>v3b'), roundedPathFor(f.edges[4].points));
  });

  test('AC2: DepBeadEdges draws through the jump function; revealing the skip-level edge adds exactly its crossing\'s arc, hiding it removes it', () => {
    const { DepBeadEdges } = loadDepBeadEdges();
    const atRest = render(h(DepBeadEdges, props(false)));
    const revealed = render(h(DepBeadEdges, props(true)));
    assert.deepStrictEqual(arcsIn(atRest), ['75-93@100']);
    assert.deepStrictEqual(arcsIn(revealed), ['395-405@100', '75-93@100']);
    // The one arc revealing adds sits on the crossing of `skip` with `cv` at (400, 100), JUMP_R either side.
    const added = arcsIn(revealed).filter((a) => !arcsIn(atRest).includes(a));
    assert.deepStrictEqual(added, [`${400 - JUMP_R}-${400 + JUMP_R}@100`]);
    assert.deepStrictEqual(arcsIn(render(h(DepBeadEdges, props(false)))), arcsIn(atRest));
  });
});
