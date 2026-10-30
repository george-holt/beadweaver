import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { foldChains } from '../../../views/chainFold';
import {
  BEAD_NODE_H,
  BEAD_NODE_W,
  BeadLayout,
  Box,
  GROUP_HEAD_H,
  GROUP_HEAD_X,
  GROUP_HEAD_Y,
  LayoutBead,
  LayoutEdge,
  LayoutGroup,
  Pt,
  ROW_GRID_COLS,
  layoutBeadRows,
  layoutBeads,
  layoutEpicParts,
  layoutEpics,
} from '../../../views/dependencyLayout';
import { CARD_H, CARD_W } from '../../../views/dispatchGraphModel';

// Compiled to out/test/suite/views; the repo root is 4 levels up (as mergeGatePlugin.test.ts's require of
// scripts/kit/build-plugin.js does from the same depth).
const ROOT = path.resolve(__dirname, '../../../..');

// Same fixture as the design spike's data export (scripts/spike/elk-layout/export-views.ts, bw-pwtv):
// 908-bead-shaped scenario with cross-epic chains, a join of two epics and a nested epic.
const { complexScenario } = require('../../../../scripts/seed-bw-demo-complex.js') as {
  complexScenario(): {
    beads: { id: string; title: string; type: string; epic?: string; status?: string; priority: string; labels?: string[]; acceptance?: string }[];
    deps: { id: string; on: string; type: string }[];
  };
};

const OTHER = 'other';
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-16T00:00:00Z');

function issues(): Issue[] {
  const { beads, deps } = complexScenario();
  return beads.map(
    (b) =>
      ({
        id: b.id,
        title: b.title,
        status: b.status ?? 'open',
        priority: Number(b.priority),
        issueType: b.type,
        acceptanceCriteria: b.acceptance ?? '',
        createdAt: '2026-10-09T00:00:00Z',
        updatedAt: '2026-10-09T00:00:00Z',
        ...(b.epic ? { parent: b.epic } : {}),
        ...(b.labels ? { labels: b.labels } : {}),
        dependencies: deps.filter((d) => d.id === b.id).map((d) => ({ dependsOnId: d.on, type: d.type })),
      }) as Issue,
  );
}

/** The complex-scenario fixture's open beads, grouped by epic ("other" for none), and the bead-level
 * dependency edges between open beads -- the shape `dependencyViewModel.ts` (a later bead) will build
 * from the dispatch model, done inline here so this adapter can be tested on its own. */
function scenario() {
  const model = deriveDispatch({ issues: issues(), liveSessions: new Set(), now: NOW }, PREFS);
  const epicIds = new Set(model.epics.map((e) => e.id));
  const groupOf = (epicId?: string) => (epicId && epicIds.has(epicId) ? epicId : OTHER);

  const groups: LayoutGroup[] = [
    ...model.epics.filter((e) => e.open + e.done > 0).map((e) => ({ id: e.id, title: e.title })),
    { id: OTHER, title: 'Other (no epic)' },
  ];
  const beads = model.items.map((i) => ({ id: i.id, epic: groupOf(i.epicId) }));
  const ids = new Set(beads.map((b) => b.id));
  const edges = beads.flatMap((b) => model.items.find((i) => i.id === b.id)!.unmet.filter((u) => ids.has(u)).map((u) => ({ from: u, to: b.id })));

  const aggregated = new Map<string, { from: string; to: string; count: number }>();
  for (const e of edges) {
    const [from, to] = [beads.find((b) => b.id === e.from)!.epic, beads.find((b) => b.id === e.to)!.epic];
    if (from === to) continue;
    const key = `${from}>${to}`;
    const existing = aggregated.get(key);
    if (existing) existing.count++;
    else aggregated.set(key, { from, to, count: 1 });
  }

  return { groups, beads, edges, epicEdges: [...aggregated.values()] };
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function assertNoOverlaps(boxes: Box[]) {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      assert.ok(!overlaps(boxes[i], boxes[j]), `${boxes[i].id} and ${boxes[j].id} overlap`);
    }
  }
}

/** Within 1px: ELK reports integer section points, this module rounds, and `w`/`h` are the fixed box size. */
function onBox(p: Pt, box: Box): boolean {
  return p.x >= box.x - 1 && p.x <= box.x + box.w + 1 && p.y >= box.y - 1 && p.y <= box.y + box.h + 1;
}

suite('dependencyLayout: ELK adapter for the dependency views (bw-uczr.2)', () => {
  test('layoutEpics: every line lands on its two group boxes, on the complex-scenario fixture', async () => {
    const { groups, epicEdges } = scenario();
    assert.strictEqual(groups.length, 10, 'premise: the fixture has 10 groups (9 epics + Other)');
    assert.strictEqual(epicEdges.length, 9, 'premise: 9 distinct cross-epic group pairs');

    const layout = await layoutEpics(groups, epicEdges);
    const boxAt = new Map(layout.groups.map((b) => [b.id, b]));

    let ok = 0;
    for (const e of layout.edges) {
      const [from, to] = [boxAt.get(e.from)!, boxAt.get(e.to)!];
      if (onBox(e.points[0], from) && onBox(e.points[e.points.length - 1], to)) ok++;
    }
    assert.strictEqual(ok, 9, `expected 9/9 lines to land on their boxes, got ${ok}/${layout.edges.length}`);
    assertNoOverlaps(layout.groups);
  });

  test('layoutEpics: an aggregated line keeps the count the caller attached (eng to i18n = 2)', async () => {
    const { groups, epicEdges } = scenario();
    const layout = await layoutEpics(groups, epicEdges);
    const engToI18n = layout.edges.find((e) => e.from === 'demo-eng' && e.to === 'demo-i18n');
    assert.strictEqual(engToI18n?.count, 2);
  });

  test('layoutBeads: every line lands on its two bead boxes, on the complex-scenario fixture', async () => {
    const { groups, beads, edges } = scenario();
    assert.strictEqual(beads.length, 77, 'premise: 77 open beads in the fixture');
    assert.strictEqual(edges.length, 60, 'premise: 60 open-to-open dependency edges');

    const layout = await layoutBeads(groups, beads, edges);
    const boxAt = new Map(layout.nodes.map((b) => [b.id, b]));

    let ok = 0;
    for (const e of layout.edges) {
      const [from, to] = [boxAt.get(e.from)!, boxAt.get(e.to)!];
      if (onBox(e.points[0], from) && onBox(e.points[e.points.length - 1], to)) ok++;
    }
    assert.strictEqual(ok, 60, `expected 60/60 lines to land on their boxes, got ${ok}/${layout.edges.length}`);
    assertNoOverlaps(layout.nodes);
    assertNoOverlaps(layout.groups);
  });

  test('layoutBeads: every bead lands inside its own group box', async () => {
    const { groups, beads, edges } = scenario();
    const layout = await layoutBeads(groups, beads, edges);
    const groupBox = new Map(layout.groups.map((b) => [b.id, b]));
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    for (const b of beads) {
      const [node, box] = [nodeAt.get(b.id)!, groupBox.get(b.epic)!];
      assert.ok(node.x >= box.x && node.x + node.w <= box.x + box.w, `${b.id} sits outside ${b.epic}'s box on x`);
      assert.ok(node.y >= box.y && node.y + node.h <= box.y + box.h, `${b.id} sits outside ${b.epic}'s box on y`);
    }
  });

  // bw-uczr.13: the beads level draws each bead with the Graph view's own card (graph.tsx's Card, CSS-sized
  // 208x66), so the layout must reserve exactly that box or cards overlap each other and their edges.
  test('layoutBeads: lays every bead out at the Graph view card size (CARD_W x CARD_H)', async () => {
    assert.deepStrictEqual([BEAD_NODE_W, BEAD_NODE_H], [CARD_W, CARD_H]);
    const { groups, beads, edges } = scenario();
    const layout = await layoutBeads(groups, beads, edges);
    for (const n of layout.nodes) assert.deepStrictEqual([n.w, n.h], [CARD_W, CARD_H], n.id);
  });

  test('layoutBeads: a group with no open beads is left out', async () => {
    const { groups, beads, edges } = scenario();
    const layout = await layoutBeads(groups, beads, edges);
    const ownedIds = new Set(beads.map((b) => b.epic));
    for (const g of groups) assert.strictEqual(layout.groups.some((b) => b.id === g.id), ownedIds.has(g.id));
  });

  // bw-uczr.6: folding the Release ladder's 18-step run (chainFold.ts) before handing the beads level
  // to layoutBeads. Without it this fixture is ~5,000px wide (the bead's own premise, confirmed here);
  // folding the ladder down to its one synthetic node cuts that to ~2,400px. The remaining width is the
  // eng -> i18n -> cli -> doc -> rel epic chain's own branching layout (none of those epics has a
  // 4-or-more straight run of its own to fold), not anything chainFold can shrink further -- AC2 was
  // lowered from under 2,000px to under 2,500px for exactly this reason (2026-10-18, George: "Folding
  // gives 4,996 -> 2,398px; the rest is four epics that fan out and merge back, which are real
  // dependencies and can't be folded. Rejected: tightening ELK spacing (makes every graph denser) and
  // reshaping the seed fixture (helps the test, not users)."); see the bead's own notes.
  // bw-uczr.13 then drew each bead with the Graph view's 208x66 card instead of the 128x30 chip, which took the
  // folded layout to ~3,500px. George, 2026-10-22: "Let it be cut off for now we'll do .14 next" -- fitting the
  // beads level to the panel (wrapping, aspect ratio) is bw-uczr.14's, so this test now pins only what folding
  // itself does, at whatever card size: it at least halves the width.
  test('layoutBeads: folding the Release ladder at least halves the complex scenario width', async () => {
    const { groups, beads, edges } = scenario();
    const unfolded = await layoutBeads(groups, beads, edges);
    const folded = foldChains(beads, edges, { neverFold: () => false });
    const layout = await layoutBeads(groups, folded.beads, folded.edges);
    assert.ok(layout.width <= unfolded.width / 2, `folded width ${layout.width} is not at most half the unfolded ${unfolded.width}`);
  });

  // bw-uczr.14: ELK's layered algorithm stacks every bead with no edge into layer 0 and every group with no
  // edge into one root layer, and ignores its own component packing under INCLUDE_CHILDREN -- this repo's
  // own store laid out 3,481 x 20,835px (ratio 0.17). layoutBeads lays each unlinked cluster out on its own, and
  // since bw-zmze stacks the clusters top to bottom (no longer packed into rows toward an aspect ratio).
  test('layoutBeads: independent beads and unlinked groups each sit inside their own box, with their line', async () => {
    const groups: LayoutGroup[] = Array.from({ length: 12 }, (_, i) => ({ id: `e${i}`, title: `Epic ${i}` }));
    // Group sizes 1..12 independent beads; the last group also has one two-bead chain inside it.
    const beads = groups.flatMap((g, i) => Array.from({ length: i + 1 }, (_, j) => ({ id: `${g.id}.${j}`, epic: g.id })));
    const edges = [{ from: 'e11.0', to: 'e11.1' }];
    const layout = await layoutBeads(groups, beads, edges);
    assertNoOverlaps(layout.nodes);
    assertNoOverlaps(layout.groups);
    const groupBox = new Map(layout.groups.map((b) => [b.id, b]));
    for (const n of layout.nodes) {
      const box = groupBox.get(n.id.split('.')[0])!;
      assert.ok(n.x >= box.x && n.x + n.w <= box.x + box.w && n.y >= box.y && n.y + n.h <= box.y + box.h, `${n.id} sits outside its group`);
      assert.ok(n.x + n.w <= layout.width && n.y + n.h <= layout.height, `${n.id} sits outside the layout`);
    }
    const [line] = layout.edges;
    const [from, to] = [layout.nodes.find((n) => n.id === 'e11.0')!, layout.nodes.find((n) => n.id === 'e11.1')!];
    assert.ok(onBox(line.points[0], from) && onBox(line.points[line.points.length - 1], to), 'the in-group line does not land on its beads');
  });

  test('layoutBeads: one group of many independent beads wraps instead of one tall column', async () => {
    const beads = Array.from({ length: 30 }, (_, j) => ({ id: `b${j}`, epic: 'only' }));
    const layout = await layoutBeads([{ id: 'only', title: 'Only' }], beads, []);
    assert.ok(layout.width / layout.height >= 1, `${layout.width}x${layout.height} is still portrait`);
    assertNoOverlaps(layout.nodes);
  });

  // bw-zmze: a cluster (groups joined by cross-group lines) stacks as one unit, so its groups keep ELK's
  // left-to-right lines between them; groups in two different clusters never share a row.
  test('layoutBeads: on the folded complex scenario only groups joined by a line sit side by side', async () => {
    const { groups, beads, edges } = scenario();
    const folded = foldChains(beads, edges, { neverFold: () => false });
    const layout = await layoutBeads(groups, folded.beads, folded.edges);
    const epicOf = new Map(folded.beads.map((b) => [b.id, b.epic]));
    const root = new Map(layout.groups.map((g) => [g.id, g.id]));
    const find = (id: string): string => (root.get(id) === id ? id : find(root.get(id)!));
    for (const e of folded.edges) root.set(find(epicOf.get(e.from)!), find(epicOf.get(e.to)!));
    assert.ok(new Set(layout.groups.map((g) => find(g.id))).size > 1, 'premise: several clusters');
    for (const a of layout.groups)
      for (const b of layout.groups) {
        if (a.id === b.id || find(a.id) === find(b.id)) continue;
        assert.ok(a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} and ${b.id} share a row but no line joins them`);
      }
  });

  test('layoutBeads: every dependency still runs left to right, blocker before dependent', async () => {
    const { groups, beads, edges } = scenario();
    const layout = await layoutBeads(groups, beads, edges);
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    for (const e of edges) {
      const [from, to] = [nodeAt.get(e.from)!, nodeAt.get(e.to)!];
      assert.ok(from.x + from.w <= to.x, `${e.from} (x=${from.x}) is not left of ${e.to} (x=${to.x})`);
    }
  });

  // bw-uczr.15: each group carries the Graph view's lane header inside its border, so the box reserves the
  // header's height above its beads and is never narrower than the header the webview measured. A group with
  // no cross-group edge is laid out on its own (bw-uczr.14's lone-group path); linked groups go through ELK
  // together (the cluster path): both must honour the header width.
  test('layoutBeads: a group with one bead and a long title lays out at least as wide as its header', async () => {
    const headWidth = BEAD_NODE_W * 3;
    const layout = await layoutBeads([{ id: 'e1', title: 'A very long epic title', headWidth }], [{ id: 'b1', epic: 'e1' }], []);
    const box = layout.groups.find((g) => g.id === 'e1')!;
    assert.ok(box.w >= headWidth + 2 * GROUP_HEAD_X, `box ${box.w}px is narrower than its ${headWidth}px header plus insets`);
    assert.ok(layout.width >= box.x + box.w, 'the canvas holds the widened box');
    const node = layout.nodes.find((n) => n.id === 'b1')!;
    assert.ok(node.x >= box.x && node.x + node.w <= box.x + box.w, 'the bead stays inside its box');
  });

  test('layoutBeads: a long-titled group linked to another lays out at least as wide as its header', async () => {
    const headWidth = BEAD_NODE_W * 3;
    const groups = [{ id: 'e1', title: 'A very long epic title', headWidth }, { id: 'e2', title: 'Short' }];
    const layout = await layoutBeads(groups, [{ id: 'a', epic: 'e1' }, { id: 'b', epic: 'e2' }], [{ from: 'a', to: 'b' }]);
    const box = layout.groups.find((g) => g.id === 'e1')!;
    assert.ok(box.w >= headWidth + 2 * GROUP_HEAD_X, `box ${box.w}px is narrower than its ${headWidth}px header plus insets`);
    assertNoOverlaps(layout.groups);
  });

  test('layoutBeads: every group reserves the header height above its beads', async () => {
    const { groups, beads, edges } = scenario();
    const layout = await layoutBeads(groups, beads, edges);
    const groupBox = new Map(layout.groups.map((b) => [b.id, b]));
    for (const b of beads) {
      const [node, box] = [layout.nodes.find((n) => n.id === b.id)!, groupBox.get(b.epic)!];
      assert.ok(node.y >= box.y + GROUP_HEAD_Y + GROUP_HEAD_H, `${b.id} sits under ${b.epic}'s header`);
    }
  });
});

// bw-zmze: epic boxes stack top to bottom, one per row, left-aligned, in epic order with No epic last, each as wide
// as its own content -- never packed side by side toward an aspect ratio, which on the wide, short Graph panel put
// two or three epics in one row running off its right edge (George, 2026-10-30).
suite('epic boxes stack top to bottom (bw-zmze)', () => {
  type Layout = (groups: readonly LayoutGroup[], beads: readonly LayoutBead[], edges: readonly LayoutEdge[]) => Promise<BeadLayout<LayoutEdge>>;
  // Epics of different widths: a chain of 1, 3, 2 and 5 beads, a grid of 6, and No epic last.
  const groups: LayoutGroup[] = [...['e0', 'e1', 'e2', 'e3', 'e4'].map((id) => ({ id, title: `Epic ${id}` })), { id: OTHER, title: 'Other (no epic)' }];
  const sizes = [1, 3, 2, 5, 6, 2];
  const beads: LayoutBead[] = groups.flatMap((g, i) => Array.from({ length: sizes[i] }, (_, j) => ({ id: `${g.id}.${j}`, epic: g.id })));
  const chain = (g: string, n: number) => Array.from({ length: n - 1 }, (_, j) => ({ from: `${g}.${j}`, to: `${g}.${j + 1}` }));
  const edges: LayoutEdge[] = [...chain('e1', 3), ...chain('e2', 2), ...chain('e3', 5)];

  async function assertStacked(layout: Layout, l: BeadLayout<LayoutEdge>, edgesIn: readonly LayoutEdge[]) {
    assert.deepStrictEqual(
      l.groups.map((g) => g.id),
      groups.map((g) => g.id),
      'in epic order, No epic last',
    );
    assert.strictEqual(new Set(l.groups.map((g) => g.x)).size, 1, `one column: ${JSON.stringify(l.groups.map((g) => g.x))}`);
    for (let i = 1; i < l.groups.length; i++) {
      const [above, below] = [l.groups[i - 1], l.groups[i]];
      assert.ok(below.y >= above.y + above.h, `${below.id} (y=${below.y}) starts above ${above.id}'s bottom (${above.y + above.h})`);
    }
    // Its own content width: the width the same box has when its epic is laid out alone.
    for (const g of groups) {
      const own = beads.filter((b) => b.epic === g.id);
      const ids = new Set(own.map((b) => b.id));
      const alone = await layout([g], own, edgesIn.filter((e) => ids.has(e.from) && ids.has(e.to)));
      assert.strictEqual(l.groups.find((b) => b.id === g.id)!.w, alone.groups[0].w, `${g.id} is as wide as its own content`);
    }
    assert.ok(new Set(l.groups.map((g) => g.w)).size > 1, 'premise: the boxes differ in width, so none is stretched to the widest');
    assert.strictEqual(l.width, Math.max(...l.groups.map((g) => g.x + g.w)) + l.groups[0].x, 'the canvas is as wide as the widest box');
  }

  test('layoutEpicParts (Graph view): every box at one x, each below the last, each its own width', async () => {
    await assertStacked(layoutEpicParts, await layoutEpicParts(groups, beads, edges), edges);
  });

  test('layoutEpicParts (Graph view): epics joined by a line still stack, one per row', async () => {
    const linked = [...edges, { from: 'e0.0', to: 'e3.0' }, { from: 'e2.1', to: `${OTHER}.0` }];
    const l = await layoutEpicParts(groups, beads, linked);
    assert.strictEqual(new Set(l.groups.map((g) => g.x)).size, 1, 'one column');
    for (let i = 1; i < l.groups.length; i++) assert.ok(l.groups[i].y >= l.groups[i - 1].y + l.groups[i - 1].h);
  });

  test('layoutBeads (Dependencies view): every box at one x, each below the last, each its own width', async () => {
    await assertStacked(layoutBeads, await layoutBeads(groups, beads, edges), edges);
  });
});

// bw-uczr.18: the beads level's "Rows, own epic" layout (spike bw-uczr.17's approach (b)): one row per group,
// top to bottom in the caller's order, every row as wide as the widest, columns inside a row are dependency
// layers inside that epic only, and beads with no blocker or dependent in their own epic wrap ROW_GRID_COLS wide.
suite('layoutBeadRows: one row per epic, own-epic columns (bw-uczr.18)', () => {
  async function folded() {
    const { groups, beads, edges } = scenario();
    const f = foldChains(beads, edges, { neverFold: () => false });
    const layout = await layoutBeadRows(groups, f.beads, f.edges);
    return { groups, beads: f.beads, edges: f.edges, layout };
  }

  test('layoutBeadRows: rows run top to bottom in the groups order', async () => {
    const { groups, beads, layout } = await folded();
    const owned = new Set(beads.map((b) => b.epic));
    const expected = groups.filter((g) => owned.has(g.id)).map((g) => g.id);
    assert.deepStrictEqual(
      [...layout.groups].sort((a, b) => a.y - b.y).map((g) => g.id),
      expected,
    );
    for (let i = 1; i < layout.groups.length; i++) {
      const [above, below] = [layout.groups[i - 1], layout.groups[i]];
      assert.ok(below.y >= above.y + above.h, `${below.id} starts above ${above.id}'s bottom`);
    }
  });

  test('layoutBeadRows: every group box has the same width and x', async () => {
    const { layout } = await folded();
    assert.ok(layout.groups.length > 1, 'premise: several rows');
    assert.deepStrictEqual(new Set(layout.groups.map((g) => g.w)).size, 1, JSON.stringify(layout.groups.map((g) => g.w)));
    assert.deepStrictEqual(new Set(layout.groups.map((g) => g.x)).size, 1);
    const g = layout.groups[0];
    assert.ok(layout.width >= g.x + g.w, 'the canvas holds the rows');
  });

  test('layoutBeadRows: inside an epic every edge runs to a later column', async () => {
    const { beads, edges, layout } = await folded();
    const epicOf = new Map(beads.map((b) => [b.id, b.epic]));
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    const inEpic = edges.filter((e) => epicOf.get(e.from) === epicOf.get(e.to));
    assert.ok(inEpic.length > 0, 'premise: the fixture has in-epic edges');
    for (const e of inEpic) {
      const [from, to] = [nodeAt.get(e.from)!, nodeAt.get(e.to)!];
      assert.ok(from.x + from.w <= to.x, `${e.from} (x=${from.x}) is not in a column left of ${e.to} (x=${to.x})`);
    }
  });

  test('layoutBeadRows: beads with no in-epic neighbour fill at most ROW_GRID_COLS per grid row', async () => {
    const groups: LayoutGroup[] = [{ id: 'e1', title: 'One' }, { id: 'e2', title: 'Two' }];
    const beads = [
      ...Array.from({ length: 10 }, (_, j) => ({ id: `g${j}`, epic: 'e1' })),
      { id: 'c1', epic: 'e1' },
      { id: 'c2', epic: 'e1' },
      { id: 'x', epic: 'e2' },
    ];
    // g0 has only a cross-epic dependent: it still counts as having no in-epic neighbour.
    const edges = [{ from: 'c1', to: 'c2' }, { from: 'g0', to: 'x' }];
    const layout = await layoutBeadRows(groups, beads, edges);
    const grid = layout.nodes.filter((n) => n.id.startsWith('g'));
    const perRow = new Map<number, number>();
    for (const n of grid) perRow.set(n.y, (perRow.get(n.y) ?? 0) + 1);
    assert.deepStrictEqual([...perRow.values()], [ROW_GRID_COLS, ROW_GRID_COLS, 2]);
    assertNoOverlaps(layout.nodes);
    const box = layout.groups.find((g) => g.id === 'e1')!;
    for (const n of layout.nodes.filter((n) => n.id !== 'x')) {
      assert.ok(n.x >= box.x && n.x + n.w <= box.x + box.w && n.y >= box.y + GROUP_HEAD_Y + GROUP_HEAD_H && n.y + n.h <= box.y + box.h, `${n.id} sits outside e1's row`);
    }
  });

  test('layoutBeadRows: every line lands on its two bead boxes, cross-epic ones included', async () => {
    const { edges, layout } = await folded();
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    assert.strictEqual(layout.edges.length, edges.length);
    for (const e of layout.edges) {
      assert.ok(onBox(e.points[0], nodeAt.get(e.from)!) && onBox(e.points[e.points.length - 1], nodeAt.get(e.to)!), `${e.from}>${e.to} does not land on its beads`);
      for (let i = 1; i < e.points.length; i++) {
        const [a, b] = [e.points[i - 1], e.points[i]];
        assert.ok(a.x === b.x || a.y === b.y, `${e.from}>${e.to} has a diagonal segment`);
      }
    }
    assertNoOverlaps(layout.nodes);
  });

  test('layoutBeadRows: a row is at least as wide as its measured header', async () => {
    const headWidth = BEAD_NODE_W * 3;
    const layout = await layoutBeadRows([{ id: 'e1', title: 'A very long epic title', headWidth }, { id: 'e2', title: 'Short' }], [{ id: 'a', epic: 'e1' }, { id: 'b', epic: 'e2' }], [{ from: 'a', to: 'b' }]);
    for (const box of layout.groups) assert.ok(box.w >= headWidth + 2 * GROUP_HEAD_X, `${box.id}: ${box.w}px is narrower than the widest header`);
  });
});

// bw-uczr.19: "Rows, shared axis": the same rows, but a bead's column is its depth across the whole folded
// dependency map, so a blocker is always left of what waits on it, across epics too; a bead with a line to
// another epic has a fixed column and does not join the wrap grid.
suite('layoutBeadRows: shared axis, one column axis across every row (bw-uczr.19)', () => {
  async function folded() {
    const { groups, beads, edges } = scenario();
    const f = foldChains(beads, edges, { neverFold: () => false });
    const layout = await layoutBeadRows(groups, f.beads, f.edges, 'shared');
    return { groups, beads: f.beads, edges: f.edges, chains: f.chains, layout };
  }

  /** Each node's depth along every edge, worked out here independently of the layout. */
  function depths(edges: readonly { from: string; to: string }[]): Map<string, number> {
    const preds = new Map<string, string[]>();
    for (const e of edges) preds.set(e.to, [...(preds.get(e.to) ?? []), e.from]);
    const memo = new Map<string, number>();
    const depth = (id: string): number => memo.get(id) ?? (memo.set(id, Math.max(0, ...(preds.get(id) ?? []).map((p) => 1 + depth(p)))), memo.get(id)!);
    for (const e of edges) [e.from, e.to].forEach(depth);
    return memo;
  }

  test('shared axis: every edge runs left to right, across epics too', async () => {
    const { beads, edges, layout } = await folded();
    const epicOf = new Map(beads.map((b) => [b.id, b.epic]));
    assert.ok(edges.some((e) => epicOf.get(e.from) !== epicOf.get(e.to)), 'premise: the fixture has cross-epic edges');
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    for (const e of edges) {
      const [from, to] = [nodeAt.get(e.from)!, nodeAt.get(e.to)!];
      assert.ok(from.x + from.w <= to.x, `${e.from} (x=${from.x}) is not left of ${e.to} (x=${to.x})`);
    }
  });

  test('shared axis: a column sits at the same x in every row', async () => {
    const { edges, layout } = await folded();
    const depth = depths(edges);
    const xs = new Map<number, Set<number>>();
    for (const n of layout.nodes) {
      const d = depth.get(n.id);
      if (d !== undefined) xs.set(d, new Set([...(xs.get(d) ?? []), n.x]));
    }
    for (const [d, at] of xs) assert.strictEqual(at.size, 1, `column ${d} sits at x ${[...at].join(', ')}`);
  });

  test('shared axis: rows run top to bottom in the groups order, each as wide as the widest', async () => {
    const { groups, beads, layout } = await folded();
    const owned = new Set(beads.map((b) => b.epic));
    assert.deepStrictEqual(
      [...layout.groups].sort((a, b) => a.y - b.y).map((g) => g.id),
      groups.filter((g) => owned.has(g.id)).map((g) => g.id),
    );
    for (let i = 1; i < layout.groups.length; i++) assert.ok(layout.groups[i].y >= layout.groups[i - 1].y + layout.groups[i - 1].h);
    assert.strictEqual(new Set(layout.groups.map((g) => g.w)).size, 1);
  });

  test('shared axis: a folded chain occupies one column', async () => {
    const { edges, chains, layout } = await folded();
    assert.ok(chains.length > 0, 'premise: the Release ladder folds');
    assert.ok(chains.some((c) => c.steps >= 4 && edges.some((e) => e.from === c.id || e.to === c.id)), 'premise: a linked chain folds');
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    const depth = depths(edges);
    const columnLefts = [...new Set(layout.nodes.filter((n) => depth.has(n.id)).map((n) => n.x))].sort((a, b) => a - b);
    for (const c of chains) assert.strictEqual(nodeAt.get(c.id)!.w, BEAD_NODE_W, `${c.id} is wider than one card`);
    // Column k is exactly depth k over the folded map: a chain of N steps takes one column, not N, and every
    // bead after it is one column further, not N.
    for (const [id, d] of depth) assert.strictEqual(columnLefts.indexOf(nodeAt.get(id)!.x), d, `${id} at depth ${d} is not in column ${d}`);
  });

  test('shared axis: a bead with a line to another epic has a fixed column and is not in the wrap grid', async () => {
    const groups: LayoutGroup[] = [{ id: 'e1', title: 'One' }, { id: 'e2', title: 'Two' }];
    const beads = [
      { id: 'a1', epic: 'e1' },
      { id: 'a2', epic: 'e1' },
      { id: 'a3', epic: 'e1' },
      { id: 's', epic: 'e2' },
      { id: 'x', epic: 'e2' },
      ...Array.from({ length: 6 }, (_, j) => ({ id: `g${j}`, epic: 'e2' })),
    ];
    // s blocks a1 in the other epic; x waits on a2 in the other epic. Neither has an in-epic neighbour, so
    // "Own epic" puts both in e2's grid; here s is column 0, a1..a3 columns 1..3 and x column 3.
    const edges = [{ from: 's', to: 'a1' }, { from: 'a1', to: 'a2' }, { from: 'a2', to: 'a3' }, { from: 'a2', to: 'x' }];
    const own = await layoutBeadRows(groups, beads, edges);
    const shared = await layoutBeadRows(groups, beads, edges, 'shared');
    const [ownAt, at] = [new Map(own.nodes.map((n) => [n.id, n])), new Map(shared.nodes.map((n) => [n.id, n]))];
    assert.ok(ownAt.get('s')!.y === ownAt.get('g0')!.y || ownAt.get('x')!.y === ownAt.get('g0')!.y, 'premise: Own epic puts them in the grid');

    assert.strictEqual(at.get('x')!.x, at.get('a3')!.x, 'x is not in column 3 with a3');
    assert.ok(at.get('s')!.x + BEAD_NODE_W <= at.get('a1')!.x, 's is not left of a1');
    for (let j = 0; j < 6; j++) {
      const g = at.get(`g${j}`)!;
      assert.ok(g.x > at.get('x')!.x, `g${j} sits before x: x is in the grid`);
    }
    const grid = shared.nodes.filter((n) => n.id.startsWith('g'));
    const perRow = new Map<number, number>();
    for (const n of grid) perRow.set(n.y, (perRow.get(n.y) ?? 0) + 1);
    assert.deepStrictEqual([...perRow.values()], [ROW_GRID_COLS, 2], 'only the six unlinked beads wrap');
    assertNoOverlaps(shared.nodes);
  });

  test('shared axis: every line lands on its two bead boxes and stays orthogonal', async () => {
    const { edges, layout } = await folded();
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    assert.strictEqual(layout.edges.length, edges.length);
    for (const e of layout.edges) {
      assert.ok(onBox(e.points[0], nodeAt.get(e.from)!) && onBox(e.points[e.points.length - 1], nodeAt.get(e.to)!), `${e.from}>${e.to} does not land on its beads`);
      for (let i = 1; i < e.points.length; i++) {
        const [a, b] = [e.points[i - 1], e.points[i]];
        assert.ok(a.x === b.x || a.y === b.y, `${e.from}>${e.to} has a diagonal segment`);
      }
    }
    assertNoOverlaps(layout.nodes);
  });
});

// A marker string unique to elkjs's bundled source (its Java-package-derived identifiers), absent from
// dist/extension.js and present in dist/webview/dependencyLayout.js once `npm run compile` has run.
const ELK_MARKER = 'org.eclipse.elk';

suite('elk bundle: elkjs stays out of the extension host (bw-uczr.2)', () => {
  test('dist/extension.js contains no elkjs; the separate webview chunk exists and does', () => {
    const extensionJs = fs.readFileSync(path.join(ROOT, 'dist', 'extension.js'), 'utf8');
    assert.ok(!extensionJs.includes(ELK_MARKER), 'dist/extension.js pulled elkjs into the extension host');

    const chunkPath = path.join(ROOT, 'dist', 'webview', 'dependencyLayout.js');
    assert.ok(fs.existsSync(chunkPath), 'dist/webview/dependencyLayout.js is missing');
    assert.ok(fs.readFileSync(chunkPath, 'utf8').includes(ELK_MARKER), 'the webview chunk does not actually contain elkjs');
  });
});
