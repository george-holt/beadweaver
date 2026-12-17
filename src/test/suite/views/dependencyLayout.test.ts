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
  EPIC_TITLE_LINE_H,
  GROUP_HEAD_H,
  GROUP_PAD_TOP,
  GROUP_HEAD_X,
  GROUP_HEAD_Y,
  LayoutBead,
  LayoutEdge,
  LayoutGroup,
  Pt,
  layoutBeads,
  layoutEpicParts,
  routeEpicEdges,
} from '../../../views/dependencyLayout';
import { CARD_H, CARD_W, GRAPH_SCALE } from '../../../views/dispatchGraphModel';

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

/** Within 2px: ELK reports integer section points, this module rounds, and the router stops a line 1.5px short of its card (its arrowhead). */
function onBox(p: Pt, box: Box): boolean {
  return p.x >= box.x - 2 && p.x <= box.x + box.w + 2 && p.y >= box.y - 2 && p.y <= box.y + box.h + 2;
}

/** Whether `box` holds the whole of `node`. */
const holds = (box: Box, node: Box): boolean => node.x >= box.x && node.x + node.w <= box.x + box.w && node.y >= box.y && node.y + node.h <= box.y + box.h;

suite('dependencyLayout: ELK adapter for the dependency views (bw-uczr.2)', () => {
  test('layoutBeads: every line lands on its two bead boxes, on the complex-scenario fixture', async () => {
    const { groups, beads, edges } = scenario();
    assert.strictEqual(beads.length, 81, 'premise: 81 open beads in the fixture (77 + the four demo-nac children, bw-bgsv)');
    assert.strictEqual(edges.length, 61, 'premise: 61 open-to-open dependency edges (60 + demo-nac3 on nac1, bw-bgsv)');

    const layout = await layoutBeads(groups, beads, edges);
    const boxAt = new Map(layout.nodes.map((b) => [b.id, b]));

    let ok = 0;
    for (const e of layout.edges) {
      const [from, to] = [boxAt.get(e.from)!, boxAt.get(e.to)!];
      if (onBox(e.points[0], from) && onBox(e.points[e.points.length - 1], to)) ok++;
    }
    assert.strictEqual(ok, 61, `expected 61/61 lines to land on their boxes, got ${ok}/${layout.edges.length}`);
    assertNoOverlaps(layout.nodes);
    assertNoOverlaps(layout.groups);
  });

  test('layoutBeads: every bead in a dependency group lands inside a box of its own epic', async () => {
    const { groups, beads, edges } = scenario();
    const layout = await layoutBeads(groups, beads, edges);
    const loose = new Set(layout.ungrouped);
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    for (const b of beads) {
      if (loose.has(b.id)) continue;
      const node = nodeAt.get(b.id)!;
      assert.ok(layout.groups.some((box) => box.id === b.epic && holds(box, node)), `${b.id} sits outside every ${b.epic} box`);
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

  test('layoutBeads: a group with no open beads, or only unlinked ones, gets no box', async () => {
    const { groups, beads, edges } = scenario();
    const layout = await layoutBeads(groups, beads, edges);
    const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
    const ownedIds = new Set(beads.filter((b) => linked.has(b.id)).map((b) => b.epic));
    for (const g of groups) assert.strictEqual(layout.groups.some((b) => b.id === g.id), ownedIds.has(g.id), g.id);
  });

  // bw-uczr.6: folding the Release ladder's 18-step run (chainFold.ts) before handing the beads level
  // to layoutBeads. Without it this fixture is ~5,000px wide (the bead's own premise, confirmed here);
  // folding the ladder down to its one synthetic node cuts that to ~2,400px. The remaining width is the
  // eng -> i18n -> cli -> doc -> rel epic chain's own branching layout (none of those epics has a
  // 4-or-more straight run of its own to fold), not anything chainFold can shrink further.
  test('layoutBeads: folding the Release ladder at least halves the complex scenario width', async () => {
    const { groups, beads, edges } = scenario();
    const unfolded = await layoutBeads(groups, beads, edges);
    const folded = foldChains(beads, edges, { neverFold: () => false });
    const layout = await layoutBeads(groups, folded.beads, folded.edges);
    assert.ok(layout.width <= unfolded.width / 2, `folded width ${layout.width} is not at most half the unfolded ${unfolded.width}`);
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
  // header's height above its beads and is never narrower than the header the webview measured. A group in
  // one epic is laid out flat (the lone-group path); one spanning epics goes through ELK together (the
  // cluster path): both must honour the header width.
  test('layoutBeads: a one-epic group lays out at least as wide as the epic header control (bw-tzap.6)', async () => {
    const beads = [{ id: 'b1', epic: 'e1' }, { id: 'b2', epic: 'e1' }];
    const layout = await layoutBeads([{ id: 'e1', title: 'A very long epic title' }], beads, [{ from: 'b1', to: 'b2' }]);
    const box = layout.groups.find((g) => g.id === 'e1')!;
    assert.ok(box.w >= BEAD_NODE_W + 2 * GROUP_HEAD_X, `box ${box.w}px is narrower than a card plus insets`);
    assert.ok(layout.width >= box.x + box.w, 'the canvas holds the widened box');
    for (const node of layout.nodes) assert.ok(holds(box, node), `${node.id} stays inside its box`);
  });

  test('layoutBeads: a group linked to another lays out at least as wide as the epic header control (bw-tzap.6)', async () => {
    const groups = [{ id: 'e1', title: 'A very long epic title' }, { id: 'e2', title: 'Short' }];
    const layout = await layoutBeads(groups, [{ id: 'a', epic: 'e1' }, { id: 'b', epic: 'e2' }], [{ from: 'a', to: 'b' }]);
    const box = layout.groups.find((g) => g.id === 'e1')!;
    assert.ok(box.w >= BEAD_NODE_W + 2 * GROUP_HEAD_X, `box ${box.w}px is narrower than a card plus insets`);
    assertNoOverlaps(layout.groups);
  });

  // bw-cdjv: the header is a flush one-row strip (rev4 lane header), so the first card sits at most half of the old
  // 122px (16 + 78 + 28) below the boundary's top, with >= 8px of padding around the header's 18px text line.
  // bw-wwfh: the user asked for a bigger gap between the header and the beads (double the 48px it was), which also holds the
  // epic's Story row, so the first card is now 96px below the boundary top.
  test('the header strip is flush and one row tall, and the first card is 96px below the boundary top (bw-cdjv, bw-wwfh)', () => {
    assert.strictEqual(GROUP_HEAD_Y, 0, 'flush with the boundary top');
    assert.strictEqual(GROUP_HEAD_H, 36);
    assert.strictEqual(GROUP_PAD_TOP, 96, 'twice the 48px it was: the strip, the Story row and the gap');
    assert.ok((GROUP_HEAD_H - EPIC_TITLE_LINE_H) / 2 >= 8, 'at least 8px above and below the text line');
  });

  test('layoutBeads: every group reserves the header strip above its beads (bw-tzap.6, bw-cdjv)', async () => {
    const { groups, beads, edges } = scenario();
    const layout = await layoutBeads(groups, beads, edges);
    const loose = new Set(layout.ungrouped);
    for (const b of beads) {
      if (loose.has(b.id)) continue;
      const node = layout.nodes.find((n) => n.id === b.id)!;
      const box = layout.groups.find((g) => g.id === b.epic && holds(g, node))!;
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

});

// Beads with no dependency start on a new line under the dependency rows (bw-bctf), not beside them.
suite('unlinked beads start below the dependency rows in an epic box (bw-bctf)', () => {
  const g: LayoutGroup[] = [{ id: 'e', title: 'Epic e' }];
  const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  const mk = (linked: string[], free: string[]): LayoutBead[] => [...linked, ...free].map((id) => ({ id, epic: 'e' }));
  const edges: LayoutEdge[] = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }];

  test('layoutEpicParts: every unlinked bead is below every linked bead, the first at the box left content edge', async () => {
    const free = ids('f', 3);
    const l = await layoutEpicParts(g, mk(['a', 'b', 'c'], free), edges);
    const at = (id: string) => l.nodes.find((n) => n.id === id)!;
    const linkedBottom = Math.max(...['a', 'b', 'c'].map((id) => at(id).y + at(id).h));
    for (const id of free) assert.ok(at(id).y >= linkedBottom, `${id} (y=${at(id).y}) overlaps the dependency rows (bottom ${linkedBottom})`);
    assert.strictEqual(at('f0').x, l.groups[0].x + GROUP_HEAD_X, 'first unlinked bead at the left content edge');
    assert.ok(l.groups[0].y + l.groups[0].h >= at('f0').y + at('f0').h, 'the box encloses them');
  });

  test('layoutEpicParts: unlinked beads keep rank order, left to right, wrapping, and no two cards overlap', async () => {
    const free = ids('f', 9);
    const l = await layoutEpicParts(g, mk(['a', 'b', 'c'], free), edges);
    const at = (id: string) => l.nodes.find((n) => n.id === id)!;
    const order = free.map(at);
    for (let i = 1; i < order.length; i++) {
      const [p, q] = [order[i - 1], order[i]];
      assert.ok(q.y > p.y || (q.y === p.y && q.x > p.x), `${q.id} does not follow ${p.id}`);
    }
    assert.ok(new Set(order.map((n) => n.y)).size > 1, 'premise: nine beads wrap');
    for (let i = 0; i < l.nodes.length; i++)
      for (let j = i + 1; j < l.nodes.length; j++) {
        const [a, b] = [l.nodes[i], l.nodes[j]];
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} overlaps ${b.id}`);
      }
  });

  test('layoutEpicParts: a box of only unlinked beads is a grid at the left edge; only linked beads gain nothing below', async () => {
    const onlyFree = await layoutEpicParts(g, mk([], ids('f', 5)), []);
    const first = onlyFree.nodes.find((n) => n.id === 'f0')!;
    assert.strictEqual(first.x, onlyFree.groups[0].x + GROUP_HEAD_X);
    assert.strictEqual(first.y, onlyFree.nodes.find((n) => n.id === 'f1')!.y, 'f0 and f1 share a line');
    const onlyLinked = await layoutEpicParts(g, mk(['a', 'b', 'c'], []), edges);
    assert.strictEqual(onlyLinked.groups[0].h, (await layoutEpicParts(g, mk(['a', 'b', 'c'], ['f']), edges)).groups[0].h - (BEAD_NODE_H + 8 * GRAPH_SCALE), 'the unlinked line is the only extra height');
  });
});

// An epic with no beads takes no space on the Graph canvas (bw-qekw): it gets no box, so a store full of childless
// epics does not scroll through empty rows (20 of 44 open epics had no open children on 2026-10-26).
suite('an epic with no beads takes no height on the Graph canvas (bw-qekw)', () => {
  const full: LayoutGroup[] = [{ id: 'a', title: 'A' }, { id: 'c', title: 'C' }];
  const withEmpty: LayoutGroup[] = [{ id: 'a', title: 'A' }, { id: 'empty1', title: 'Empty 1' }, { id: 'empty2', title: 'Empty 2' }, { id: 'c', title: 'C' }];
  const beads: LayoutBead[] = [{ id: 'a.0', epic: 'a' }, { id: 'c.0', epic: 'c' }];

  test('layoutEpicParts: childless epics get no box, and the canvas is exactly as tall as without them', async () => {
    const [bare, padded] = [await layoutEpicParts(full, beads, []), await layoutEpicParts(withEmpty, beads, [])];
    assert.deepStrictEqual(padded.groups.map((g) => g.id), ['a', 'c'], 'no box for an epic without beads');
    assert.strictEqual(padded.height, bare.height, 'the empty epics add no height');
    assert.deepStrictEqual(padded.groups.map((g) => g.y), bare.groups.map((g) => g.y), 'later boxes do not shift down');
  });

  test('layoutEpicParts on the bw-demo complex seed: demo-a11y and demo-telem (no open beads) draw no box', async () => {
    const { groups, beads, edges } = scenario();
    const model = deriveDispatch({ issues: issues(), liveSessions: new Set(), now: NOW }, PREFS);
    const everyEpic: LayoutGroup[] = [...model.epics.map((e) => ({ id: e.id, title: e.title })), ...groups.filter((g) => g.id === OTHER)];
    const childless = everyEpic.filter((g) => !beads.some((b) => b.epic === g.id)).map((g) => g.id);
    assert.ok(childless.includes('demo-a11y') && childless.includes('demo-telem'), `premise: ${JSON.stringify(childless)}`);
    const l = await layoutEpicParts(everyEpic, beads, edges);
    const drawn = new Set(l.groups.map((g) => g.id));
    for (const id of childless) assert.ok(!drawn.has(id), `${id} has no open bead, so it draws no box`);
    assert.strictEqual(l.groups.length, everyEpic.length - childless.length, 'every epic with a bead is drawn, no other');
  });

  test('layoutEpicParts: an epic with one bead is header, one card row and padding, nothing more', async () => {
    const [box] = (await layoutEpicParts([full[0]], [beads[0]], [])).groups;
    assert.strictEqual(box.h, GROUP_PAD_TOP + BEAD_NODE_H + 10 * GRAPH_SCALE);
    assert.strictEqual(box.h, 96 + 132 + 20);
  });
});

suite('a bead with no blockers sits one column before its earliest dependent (bw-rbdp)', () => {
  // bw-mysd's shape: m2 blocks m3, m4, m6 and m7; those three and m5 (no blockers) block m7.
  const groups: LayoutGroup[] = [{ id: 'e', title: 'Epic e' }];
  const beads: LayoutBead[] = ['m2', 'm3', 'm4', 'm5', 'm6', 'm7'].map((id) => ({ id, epic: 'e' }));
  const edges: LayoutEdge[] = [
    ...['m3', 'm4', 'm6', 'm7'].map((to) => ({ from: 'm2', to })),
    ...['m3', 'm4', 'm5', 'm6'].map((from) => ({ from, to: 'm7' })),
  ];

  test('layoutEpicParts (Graph view): m5 shares the middle column, every other bead keeps its depth', async () => {
    const l = await layoutEpicParts(groups, beads, edges);
    const x = (id: string) => l.nodes.find((n) => n.id === id)!.x;
    assert.strictEqual(x('m5'), x('m3'), `m5 (x=${x('m5')}) is not in m3's column (x=${x('m3')})`);
    assert.ok(x('m2') < x('m3') && x('m3') === x('m4') && x('m4') === x('m6') && x('m6') < x('m7'), 'm2 | m3 m4 m6 | m7');
    for (const e of edges) assert.ok(x(e.from) < x(e.to), `${e.from} is not left of ${e.to}`);
  });

  test('layoutBeads (a group across epics): a source in one epic sits just before its dependent in another', async () => {
    const gs: LayoutGroup[] = [{ id: 'e0', title: 'Epic 0' }, { id: 'e1', title: 'Epic 1' }];
    const bs: LayoutBead[] = [{ id: 's', epic: 'e0' }, ...['a1', 'a2', 'a3'].map((id) => ({ id, epic: 'e1' }))];
    const es: LayoutEdge[] = [{ from: 'a1', to: 'a2' }, { from: 'a2', to: 'a3' }, { from: 's', to: 'a3' }];
    const l = await layoutBeads(gs, bs, es, 1600);
    const x = (id: string) => l.nodes.find((n) => n.id === id)!.x;
    assert.strictEqual(x('s'), x('a2'), `s (x=${x('s')}) is not in a2's column (x=${x('a2')})`);
    assert.ok(x('a1') < x('a2') && x('a2') < x('a3'), 'a1 | a2 | a3');
  });
});

/** Whether two ids are joined by `edges`, as a Map from each id to a component number. */
function components(ids: readonly string[], edges: readonly { from: string; to: string }[]): Map<string, number> {
  const up = new Map(ids.map((id) => [id, id]));
  const find = (id: string): string => (up.get(id) === id ? id : find(up.get(id)!));
  for (const e of edges) up.set(find(e.from), find(e.to));
  const numbered = new Map<string, number>();
  return new Map(ids.map((id) => [id, numbered.get(find(id)) ?? (numbered.set(find(id), numbered.size), numbered.size - 1)]));
}

/**
 * bw-tzap.4: three dependency groups -- a chain inside e0, a fan inside e1, and a pair that crosses e1 to e2 (so
 * e1 has a box in two bands) -- plus ten beads with no dependency, spread over e0..e3.
 */
function stackFixture(ungroupedPerEpic = [3, 3, 2, 2]) {
  const groups: LayoutGroup[] = [0, 1, 2, 3].map((i) => ({ id: `e${i}`, title: `Epic ${i}` }));
  const beads = [
    { id: 'a1', epic: 'e0' },
    { id: 'a2', epic: 'e0' },
    { id: 'a3', epic: 'e0' },
    { id: 'b1', epic: 'e1' },
    { id: 'b2', epic: 'e1' },
    { id: 'b3', epic: 'e1' },
    { id: 'c1', epic: 'e1' },
    { id: 'c2', epic: 'e2' },
  ];
  const edges = [
    { from: 'a1', to: 'a2' },
    { from: 'a2', to: 'a3' },
    { from: 'b1', to: 'b2' },
    { from: 'b1', to: 'b3' },
    { from: 'c1', to: 'c2' },
  ];
  ungroupedPerEpic.forEach((n, i) => {
    for (let j = 0; j < n; j++) beads.push({ id: `u${i}.${j}`, epic: `e${i}` });
  });
  return { groups, beads, edges };
}

suite('layoutBeads: dependency groups stack, ungrouped beads wrap (bw-tzap.4)', () => {
  /** The vertical extent of each dependency group: its nodes, and every epic box that holds one of them. */
  function bandExtents(layout: Awaited<ReturnType<typeof layoutBeads>>, comp: Map<string, number>) {
    const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
    const extents = new Map<number, [number, number]>();
    for (const [id, c] of comp) {
      const node = nodeAt.get(id)!;
      if (layout.ungrouped.includes(id)) continue;
      const box = layout.groups.find((g) => holds(g, node))!;
      const [lo, hi] = extents.get(c) ?? [Infinity, -Infinity];
      extents.set(c, [Math.min(lo, node.y, box.y), Math.max(hi, node.y + node.h, box.y + box.h)]);
    }
    return [...extents.values()];
  }

  test('dependency groups stack: no two dependency groups share a band, on three groups and ten ungrouped beads', async () => {
    const { groups, beads, edges } = stackFixture();
    const layout = await layoutBeads(groups, beads, edges, 1600);
    assert.strictEqual(layout.ungrouped.length, 10, 'premise: ten beads have no dependency');
    const bands = bandExtents(layout, components(beads.map((b) => b.id), edges));
    assert.strictEqual(bands.length, 3, 'premise: three dependency groups');
    for (let i = 0; i < bands.length; i++) {
      for (let j = i + 1; j < bands.length; j++) {
        assert.ok(bands[i][1] <= bands[j][0] || bands[j][1] <= bands[i][0], `bands ${i} ${JSON.stringify(bands[i])} and ${j} ${JSON.stringify(bands[j])} overlap vertically`);
      }
    }
  });

  test('dependency groups stack: an epic whose beads fall in two groups gets a box in each band', async () => {
    const { groups, beads, edges } = stackFixture();
    const layout = await layoutBeads(groups, beads, edges, 1600);
    assert.strictEqual(layout.groups.filter((g) => g.id === 'e1').length, 2);
    assert.strictEqual(layout.groups.filter((g) => g.id === 'e3').length, 0, 'e3 has only ungrouped beads, so no box');
  });

  test('dependency groups stack: no ungrouped bead shares a band with a dependency group', async () => {
    const { groups, beads, edges } = stackFixture();
    const layout = await layoutBeads(groups, beads, edges, 1600);
    const loose = new Set(layout.ungrouped);
    const bands = bandExtents(layout, components(beads.map((b) => b.id), edges));
    for (const n of layout.nodes.filter((x) => loose.has(x.id))) {
      for (const [lo, hi] of bands) assert.ok(n.y >= hi || n.y + n.h <= lo, `${n.id} (y ${n.y}..${n.y + n.h}) is in a dependency group's band ${lo}..${hi}`);
      for (const g of layout.groups) assert.ok(!overlaps(n, g), `${n.id} overlaps ${g.id}'s box`);
    }
    assert.ok(layout.nodes.filter((x) => loose.has(x.id)).every((n) => n.y >= Math.max(...bands.map(([, hi]) => hi))), 'dependency groups come first, then the ungrouped beads');
  });

  test('dependency groups stack: at 800px with 50 ungrouped beads they wrap in epic-then-rank order and never widen the canvas', async () => {
    const fixture = stackFixture([10, 10, 10, 10]);
    const extra = Array.from({ length: 10 }, (_, j) => ({ id: `u4.${j}`, epic: 'e4' }));
    const groups = [...fixture.groups, { id: 'e4', title: 'Epic 4' }];
    const beads = [...fixture.beads, ...extra];
    const layout = await layoutBeads(groups, beads, fixture.edges, 800);
    const loose = layout.nodes.filter((n) => layout.ungrouped.includes(n.id));
    assert.strictEqual(loose.length, 50);

    const margin = Math.min(...loose.map((n) => n.x));
    assert.ok(margin > 0, 'a left margin');
    for (const n of loose) {
      assert.ok(n.x >= margin && n.x + n.w <= 800, `${n.id} at x ${n.x}..${n.x + n.w} is outside ${margin}..800`);
    }
    assert.ok(new Set(loose.map((n) => n.y)).size > 1, 'more than one row');
    const reading = [...loose].sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
    assert.deepStrictEqual(reading, beads.filter((b) => layout.ungrouped.includes(b.id)).map((b) => b.id), 'epic-list order, then rank');

    const alone = await layoutBeads(groups, beads.filter((b) => !layout.ungrouped.includes(b.id)), fixture.edges, 800);
    assert.strictEqual(layout.width, Math.max(alone.width, 800), 'ungrouped beads never widen the canvas');
  });

  test('dependency groups stack: ungrouped beads do not re-flow with the dependency groups, only with the viewport width', async () => {
    const { groups, beads, edges } = stackFixture([10, 10, 10, 10]);
    const wide = await layoutBeads(groups, beads, edges, 2400);
    const perRow = (l: typeof wide) => {
      const rows = new Map<number, number>();
      for (const n of l.nodes.filter((x) => l.ungrouped.includes(x.id))) rows.set(n.y, (rows.get(n.y) ?? 0) + 1);
      return Math.max(...rows.values());
    };
    assert.ok(perRow(wide) > 1, 'a wide viewport puts several ungrouped beads on one row');
    const narrow = await layoutBeads(groups, beads, edges, 800);
    assert.strictEqual(perRow(narrow), 1);
  });

  test('dependency groups stack: dependency groups are ordered by their highest-ranked epic, then size', async () => {
    const groups: LayoutGroup[] = ['e0', 'e1', 'e2'].map((id) => ({ id, title: id }));
    const beads = [
      { id: 'late1', epic: 'e2' },
      { id: 'late2', epic: 'e2' },
      { id: 'early1', epic: 'e0' },
      { id: 'early2', epic: 'e0' },
      { id: 'big1', epic: 'e1' },
      { id: 'big2', epic: 'e1' },
      { id: 'big3', epic: 'e1' },
      { id: 'small1', epic: 'e1' },
      { id: 'small2', epic: 'e1' },
      { id: 'cross', epic: 'e2' },
    ];
    const edges = [
      { from: 'late1', to: 'late2' },
      { from: 'early1', to: 'early2' },
      { from: 'big1', to: 'big2' },
      { from: 'big2', to: 'big3' },
      { from: 'small1', to: 'small2' },
      { from: 'small2', to: 'cross' },
    ];
    const layout = await layoutBeads(groups, beads, edges, 1600);
    const y = (id: string) => layout.nodes.find((n) => n.id === id)!.y;
    assert.ok(y('early1') < y('big1') && y('big1') < y('late1'), 'e0 first, then e1 (the 3-bead group), then e2');
    assert.ok(y('small1') > y('early1'), 'the 3-bead group of e1/e2 follows e0');
  });

  test('dependency groups stack: every epic box is on a row of its own, inside a band too', async () => {
    const fixtures = [{ ...stackFixture(), viewport: 800 }, { ...scenario(), viewport: 1200 }];
    for (const { groups, beads, edges, viewport } of fixtures) {
      const layout = await layoutBeads(groups, beads, edges, viewport);
      assert.ok(layout.groups.length > 3, 'premise: several epic boxes');
      for (const a of layout.groups) {
        for (const b of layout.groups) {
          if (a !== b) assert.ok(a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} and ${b.id} share a row`);
        }
      }
    }
  });

  test('dependency groups stack: every dependency runs left to right, on this fixture and the complex one', async () => {
    const fixtures = [{ ...stackFixture(), viewport: 800 }, { ...scenario(), viewport: 1200 }];
    for (const { groups, beads, edges, viewport } of fixtures) {
      const layout = await layoutBeads(groups, beads, edges, viewport);
      const nodeAt = new Map(layout.nodes.map((n) => [n.id, n]));
      for (const e of edges) {
        const [from, to] = [nodeAt.get(e.from)!, nodeAt.get(e.to)!];
        assert.ok(from.x < to.x, `${e.from} (x=${from.x}) is not left of ${e.to} (x=${to.x})`);
      }
    }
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

// bw-wwfh: an epic's story, once opened, pushes its beads down by its own height and no other epic's.
suite('an opened epic story pushes its beads down (bw-wwfh)', () => {
  const edges: LayoutEdge[] = [{ from: 'a1', to: 'a2' }, { from: 'b1', to: 'b2' }];
  const beads: LayoutBead[] = [
    { id: 'a1', epic: 'ea' },
    { id: 'a2', epic: 'ea' },
    { id: 'b1', epic: 'eb' },
    { id: 'b2', epic: 'eb' },
  ];
  const groups = (extraA: number): LayoutGroup[] => [{ id: 'ea', title: 'A', padExtra: extraA }, { id: 'eb', title: 'B' }];
  const y = (l: BeadLayout<LayoutEdge>, id: string) => l.nodes.find((n) => n.id === id)!.y;
  const box = (l: BeadLayout<LayoutEdge>, id: string) => l.groups.find((g) => g.id === id)!;

  test('layoutBeads: a group with padExtra is that much taller, its cards that much lower in the box, the band below that much further down', async () => {
    const closed = await layoutBeads(groups(0), beads, edges);
    const open = await layoutBeads(groups(100), beads, edges);
    assert.strictEqual(box(open, 'ea').h, box(closed, 'ea').h + 100);
    assert.strictEqual(y(open, 'a1') - box(open, 'ea').y, y(closed, 'a1') - box(closed, 'ea').y + 100, 'the cards sit 100px lower inside the box');
    assert.strictEqual(box(open, 'eb').h, box(closed, 'eb').h, 'the other epic is not taller');
    assert.strictEqual(box(open, 'eb').y, box(closed, 'eb').y + 100, 'the band below moved down by the story');
  });

  test('layoutEpicParts (Graph lanes) takes padExtra the same way', async () => {
    const closed = await layoutEpicParts(groups(0), beads, edges);
    const open = await layoutEpicParts(groups(100), beads, edges);
    assert.strictEqual(box(open, 'ea').h, box(closed, 'ea').h + 100);
  });

  test('routeEpicEdges: a line stays out of the header band, the story included', async () => {
    const l = await layoutBeads(groups(100), beads, edges);
    const epicOf = (id: string) => `${beads.find((b) => b.id === id)!.epic}@${l.band[id]}`;
    const [route] = routeEpicEdges(l.nodes, l.edges, epicOf, l.groups, groups(100)).filter((r) => r.group.startsWith('ea'));
    assert.ok(route, 'the epic\'s line is routed');
    const a = box(l, 'ea');
    for (const r of route.routes.routes) {
      for (const p of r.points) assert.ok(p.y >= a.y + GROUP_PAD_TOP + 100 - 2, `${p.y} is inside the story band (box top ${a.y})`);
    }
  });
});
