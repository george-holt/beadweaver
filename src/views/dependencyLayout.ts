/**
 * A pure ELK layout adapter for the dependency views (bw-pwtv's option A.1, docs/design/dependency-graph.md).
 * elkjs (1.6 MB minified) runs in the webview only, bundled as its own lazy chunk by esbuild.js -- never in
 * dist/extension.js (bw-uczr.2). layoutBeads
 * lays out one container box per group, the beads inside it, and the lines between beads, including across
 * groups; layoutBeads stacks one band per dependency group, then wraps the beads in no group (bw-tzap.4); layoutGraphView lays out and
 * routes the Graph view's stacked epic boxes (bw-pter, bw-zmze). With `elk.hierarchyHandling: INCLUDE_CHILDREN`, ELK reports an edge's points relative to the lowest
 * common ancestor of its two ends, even when the edge is declared at the root: scripts/spike/elk-layout/README.md
 * found 50 of 60 lines misplaced without correcting for this, so both functions translate points back to the
 * root's coordinate space before returning them.
 */
import ELK from 'elkjs/lib/elk.bundled.js';
import { DepRoutes, RouterGraph, routeDependencies } from './depRouter';
import { splitImplied } from './transitiveReduction';
import { CARD_H, CARD_W, EPIC_NODE_H, EPIC_NODE_W, EPIC_TITLE_LINE_H, GRAPH_SCALE, GROUP_HEAD_H, GROUP_HEAD_X, GROUP_HEAD_Y, MARGIN } from './dispatchGraphModel';

export interface Pt {
  x: number;
  y: number;
}

export interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutGroup {
  id: string;
  title: string;
  /** Extra px above this group's beads: the height of its opened story (epicStory.ts, bw-wwfh). Unset or 0: none. */
  padExtra?: number;
}

/** A group's top padding: the fixed {@link GROUP_PAD_TOP} plus its opened story. */
const padTopOf = (grp: { padExtra?: number } | undefined): number => GROUP_PAD_TOP + (grp?.padExtra ?? 0);

export interface LayoutEdge {
  from: string;
  to: string;
}

export interface LayoutBead {
  id: string;
  /** The id of the group (from `groups`) this bead belongs to. */
  epic: string;
}

/** The bead box's fixed size at the beads level: the Graph view's own card size, since the beads level draws
 * each bead with that same card (bw-uczr.13). */
export const BEAD_NODE_W = CARD_W;
export const BEAD_NODE_H = CARD_H;
// Kept in dispatchGraphModel.ts so the webview can place the header without importing this elkjs chunk. The epic
// header control is the epics-level box (EPIC_NODE_W x EPIC_NODE_H), so GROUP_HEAD_H follows its height (bw-tzap.6).
export { EPIC_NODE_H, EPIC_NODE_W, EPIC_TITLE_LINE_H, GROUP_HEAD_H, GROUP_HEAD_X, GROUP_HEAD_Y };
/** Boundary top edge to the first card: the header strip, the Story row under it (epicStory.ts) and the gap below
 * (96px at GRAPH_SCALE 2; 48px, was 122px, bw-cdjv; doubled at the user's request, bw-wwfh). An opened story adds its own height. */
export const GROUP_PAD_TOP = 48 * GRAPH_SCALE;

const LAYERED = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.spacing.edgeNode': '10',
  'elk.spacing.edgeEdge': '6',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '6',
  'elk.layered.spacing.edgeNodeBetweenLayers': '10',
} as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sectionPoints(edge: any, dx = 0, dy = 0): Pt[] {
  const s = edge.sections[0];
  return [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p: Pt) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) }));
}

export interface BeadLayout<E extends LayoutEdge> {
  width: number;
  height: number;
  groups: Box[];
  nodes: Box[];
  /** The ids of the beads in no dependency group: they have no epic box, so the view names their epic itself. */
  ungrouped: string[];
  /** Each bead's band: its dependency group's place from the top, or -1 for an ungrouped bead. Two boxes of one epic
   * are told apart by it, since an epic whose beads fall in several groups has a box in each. */
  band: Record<string, number>;
  edges: (E & { points: Pt[] })[];
}

// The beads are the Graph view's cards, so every spacing around them is at that view's GRAPH_SCALE too (bw-hgdz).
const s = (n: number): string => String(n * GRAPH_SCALE);
/** Each cluster's margin; two stacked one above the other are twice this apart. */
const CLUSTER_PAD = 16 * GRAPH_SCALE;

const BEAD_SPACING = {
  ...LAYERED,
  'elk.spacing.edgeNode': s(10),
  'elk.spacing.edgeEdge': s(6),
  'elk.layered.spacing.edgeEdgeBetweenLayers': s(6),
  'elk.layered.spacing.edgeNodeBetweenLayers': s(10),
} as const;

/** The gap between two bead columns inside a group (bw-trds.3): routeEpicEdges draws the cards where the layout puts
 * them, and depRouter.ts widens any graph whose fan-in has less than 64.5px before its target for the shared stem
 * (its stretch: 1.5 + a 38px stem + a 13px guard + 12), so the columns are placed at least that far apart. */
const COLUMN_GAP = 34 * GRAPH_SCALE;

/** How many beads with no dependency sit side by side in an epic box's grid (the Graph view's, bw-pter) when the caller gives no pane width. */
export const ROW_GRID_COLS = 4;
/** A column gap inside a row, also between two grid beads. */
const ROW_COLUMN_GAP = COLUMN_GAP;

/**
 * How many grid beads sit side by side in a `paneWidth`-wide Graph pane (bw-uktu): as many cards as fit at 1x inside
 * the canvas margin, the box's padding and its insets, and at least one. The Graph opens at 1x and no longer shrinks
 * to the pane, so a fixed four (about 1,900px) ran off most panes, and a wide screen had room for more.
 */
export function gridColumns(paneWidth: number): number {
  const room = paneWidth - MARGIN - 2 * CLUSTER_PAD - 2 * GROUP_HEAD_X;
  return Math.max(1, Math.floor((room + ROW_COLUMN_GAP) / (BEAD_NODE_W + ROW_COLUMN_GAP)));
}

// The top padding reserves the group's header (the epic header control, bw-tzap.6) above its beads.
const groupOptions = (grp?: LayoutGroup) =>
  ({
    'elk.padding': `[top=${padTopOf(grp)},left=${GROUP_HEAD_X},bottom=${s(10)},right=${GROUP_HEAD_X}]`,
    'elk.spacing.nodeNode': s(8),
    'elk.layered.spacing.nodeNodeBetweenLayers': String(COLUMN_GAP),
  }) as const;

/** The narrowest a group's box may be: the header strip spans the box, so one card and the insets set the floor. */
const MIN_GROUP_W = BEAD_NODE_W + 2 * GROUP_HEAD_X;

const beadNodes = (list: readonly LayoutBead[]) => list.map((b) => ({ id: b.id, width: BEAD_NODE_W, height: BEAD_NODE_H }));

/** The pane width the ungrouped beads wrap at when the caller does not pass one. */
export const DEFAULT_VIEWPORT_WIDTH = 1200;
/** The gap between two ungrouped cards in a row. */
const LOOSE_GAP = 8 * GRAPH_SCALE;
/** The strip above an ungrouped card that carries its epic's name (the card itself does not show it). */
export const LOOSE_TAG_H = 14 * GRAPH_SCALE;

/**
 * The beads level (bw-tzap.4, docs/design/dispatch-views.md): one band per dependency group, stacked
 * vertically, then the beads in no dependency group as wrapped rows.
 *
 * A dependency group is a connected component of two or more beads over `edges`, across epics too. Each gets
 * its own band, laid out by ELK on its own -- one epic flat, several epics as boxes with INCLUDE_CHILDREN --
 * so blocker-to-dependent runs left to right; an epic whose beads fall in several groups gets a box in each
 * band. Bands are ordered by the epic-list rank of the group's highest-ranked epic, then larger first.
 * ELK is never asked to pack unlinked things (it puts every edgeless bead in layer 0 and ignores component
 * packing under INCLUDE_CHILDREN, bw-uczr.14).
 *
 * The ungrouped beads come after every band, left to right in epic-list order then `beads` order (rank),
 * wrapping before a card would pass `viewportWidth`, left-justified at the canvas margin, so they never make
 * the canvas wider: `width` is the widest band, or `viewportWidth` if more. They have no epic box; a view
 * names the epic above each ({@link LOOSE_TAG_H} high). `ungrouped` lists their ids, `band` each bead's band
 * (-1 for ungrouped), so a view can tell one box of an epic from another.
 */
export async function layoutBeads<E extends LayoutEdge>(
  groups: readonly LayoutGroup[],
  beads: readonly LayoutBead[],
  edges: readonly E[],
  viewportWidth = DEFAULT_VIEWPORT_WIDTH,
): Promise<BeadLayout<E>> {
  const rank = new Map(groups.map((grp, i) => [grp.id, i]));
  const known = beads.filter((b) => rank.has(b.epic));
  const order = new Map(known.map((b, i) => [b.id, i]));

  // Union-find over beads: an edge joins its two ends into one dependency group.
  const up = new Map(known.map((b) => [b.id, b.id]));
  const find = (id: string): string => {
    const parent = up.get(id)!;
    if (parent === id) return id;
    const top = find(parent);
    up.set(id, top);
    return top;
  };
  const linked = edges.filter((e) => e.from !== e.to && up.has(e.from) && up.has(e.to));
  for (const e of linked) up.set(find(e.from), find(e.to));

  const members = new Map<string, LayoutBead[]>();
  for (const b of known) members.set(find(b.id), [...(members.get(find(b.id)) ?? []), b]);
  const bandsOf = [...members.values()].filter((list) => list.length > 1);
  const loose = known.filter((b) => members.get(find(b.id))!.length === 1);
  const topRank = (list: readonly LayoutBead[]): number => Math.min(...list.map((b) => rank.get(b.epic)!));
  bandsOf.sort((a, b) => topRank(a) - topRank(b) || b.length - a.length || order.get(a[0].id)! - order.get(b[0].id)!);

  const indexed = edges.map((edge, index) => ({ edge, index }));
  const laid = await Promise.all(
    bandsOf.map((list) => {
      const own = new Map<string, LayoutBead[]>();
      for (const b of list) own.set(b.epic, [...(own.get(b.epic) ?? []), b]);
      const bandGroups = groups.filter((grp) => own.has(grp.id));
      const bandEdges = indexed.filter(({ edge }) => linked.includes(edge) && find(edge.from) === find(list[0].id));
      return bandGroups.length === 1 ? layoutLoneGroup(bandGroups[0], own.get(bandGroups[0].id)!, bandEdges) : layoutStackedBand(bandGroups, own, bandEdges);
    }),
  );

  const groupBoxes: Box[] = [];
  const nodes: Box[] = [];
  const points: Pt[][] = [];
  const band: Record<string, number> = {};
  let y = 0;
  let width = 0;
  laid.forEach((l, i) => {
    const move = (b: Box): Box => ({ ...b, y: b.y + y });
    groupBoxes.push(...l.groups.map(move));
    nodes.push(...l.nodes.map(move));
    for (const n of l.nodes) band[n.id] = i;
    for (const [index, pts] of l.points) points[index] = pts.map((p) => ({ x: p.x, y: p.y + y }));
    y += l.height;
    width = Math.max(width, l.width);
  });

  const unlinked = [...loose].sort((a, b) => rank.get(a.epic)! - rank.get(b.epic)! || order.get(a.id)! - order.get(b.id)!);
  if (unlinked.length > 0) {
    let [x, top] = [CLUSTER_PAD, y + LOOSE_TAG_H + (laid.length > 0 ? 0 : CLUSTER_PAD)];
    for (const b of unlinked) {
      if (x > CLUSTER_PAD && x + BEAD_NODE_W > viewportWidth) [x, top] = [CLUSTER_PAD, top + BEAD_NODE_H + LOOSE_GAP + LOOSE_TAG_H];
      nodes.push({ id: b.id, x, y: top, w: BEAD_NODE_W, h: BEAD_NODE_H });
      band[b.id] = -1;
      x += BEAD_NODE_W + LOOSE_GAP;
    }
    y = top + BEAD_NODE_H + CLUSTER_PAD;
    width = Math.max(width, viewportWidth);
  }
  // The lines between epics of one band run between stacked boxes, so the router places them (as the Graph view's).
  const boxOf = new Map(known.map((b) => [b.id, `${b.epic}@${band[b.id]}`]));
  for (const [i, pts] of routeCrossEdges(nodes, edges, (id) => boxOf.get(id)).points) points[i] = pts;
  return {
    width: laid.length > 0 || unlinked.length > 0 ? width : 2 * CLUSTER_PAD,
    height: laid.length > 0 || unlinked.length > 0 ? y : 2 * CLUSTER_PAD,
    groups: groupBoxes,
    nodes,
    ungrouped: unlinked.map((b) => b.id),
    band,
    edges: edges.map((e, i) => ({ ...e, points: points[i] ?? [] })),
  };
}

/**
 * The Graph view's canvas (bw-pter): one box per group that owns a bead, each as wide as its own content rather
 * than one full-width row per epic, stacked top to bottom and left-aligned in the caller's group order
 * ({@link stack}, bw-zmze; bw-pter packed them into rows toward BEADS_ASPECT_RATIO). Inside a box, the beads with a dependency (to or from any bead, other epics' included) are laid
 * out exactly as the Dependencies view's "Own epic" rows lay them out ({@link layoutRowAxis}: a bead's column is its
 * depth among the dependencies inside its epic), and every other bead wraps in a grid on new lines below them, left-aligned
 * ({@link placeRowGrid}, bw-bctf). Position no longer says a bead's state: its card does. A line to another epic gets no
 * points here; {@link routeCrossEdges} routes it over the stacked boxes.
 */
export async function layoutEpicParts<E extends LayoutEdge>(groups: readonly LayoutGroup[], beads: readonly LayoutBead[], edges: readonly E[], paneWidth?: number): Promise<BeadLayout<E>> {
  const epicOf = new Map(beads.map((b) => [b.id, b.epic]));
  const indexed = edges.map((edge, index) => ({ edge, index })).filter(({ edge }) => epicOf.has(edge.from) && epicOf.has(edge.to));
  const inEpic = indexed.filter(({ edge }) => epicOf.get(edge.from) === epicOf.get(edge.to));
  const linked = new Set(indexed.flatMap(({ edge }) => [edge.from, edge.to]));
  const column = longestPath(inEpic.map(({ edge }) => edge));
  const rows = groups.map((grp) => ({ grp, list: beads.filter((b) => b.epic === grp.id) })).filter((r) => r.list.length > 0);

  const p = CLUSTER_PAD;
  const laid = await Promise.all(
    rows.map(async ({ grp, list }): Promise<ClusterLayout> => {
      const axis = await layoutRowAxis(
        list.filter((b) => linked.has(b.id)),
        inEpic.filter(({ edge }) => epicOf.get(edge.from) === grp.id),
        column,
        grp,
      );
      const part = placeRowGrid(axis, list.filter((b) => !linked.has(b.id)), paneWidth, grp);
      const w = Math.max(part.width, MIN_GROUP_W);
      return {
        width: w + 2 * p,
        height: part.height + 2 * p,
        groups: [{ id: grp.id, x: p, y: p, w, h: part.height }],
        nodes: part.nodes.map((n) => ({ ...n, x: n.x + p, y: n.y + p })),
        points: new Map([...part.points].map(([i, pts]) => [i, pts.map((q) => ({ x: q.x + p, y: q.y + p }))])),
      };
    }),
  );
  const packed = stack(laid);
  const groupBoxes: Box[] = [];
  const nodes: Box[] = [];
  const points: Pt[][] = [];
  laid.forEach((l, i) => {
    const { x: dx, y: dy } = packed.at[i];
    groupBoxes.push(...l.groups.map((b) => ({ ...b, x: b.x + dx, y: b.y + dy })));
    nodes.push(...l.nodes.map((b) => ({ ...b, x: b.x + dx, y: b.y + dy })));
    for (const [index, pts] of l.points) points[index] = pts.map((q) => ({ x: q.x + dx, y: q.y + dy }));
  });
  return {
    width: laid.length > 0 ? packed.width : 2 * p,
    height: laid.length > 0 ? packed.height : 2 * p,
    groups: groupBoxes,
    nodes,
    // One box per epic here, so nothing is ungrouped and a box is told apart by its id alone.
    ungrouped: [],
    band: {},
    edges: edges.map((e, i) => ({ ...e, points: points[i] ?? [] })),
  };
}

/** The lines between groups through the dependency router (bw-pter): `routes` is set when they were routed together,
 * `points` is each line's orthogonal polyline keyed by its index in the layout's `edges`. */
export interface CrossRoutes {
  edges: number[];
  graph: RouterGraph;
  routes?: DepRoutes;
  points: Map<number, Pt[]>;
}

/**
 * Routes every line between two groups with depRouter.ts over every placed bead (bw-pter), unbundled: such a line
 * may run in any direction between stacked boxes, and is drawn whole only on hover or selection (as a stub at each
 * end at rest, bw-gkqm.4), so it keeps its own arrowhead rather than joining a stem. Routed together when the router
 * can do so without moving a card; otherwise each line alone, and a line with no clear route at all is a plain
 * three-run polyline from its blocker's right side to its dependent's left.
 */
export function routeCrossEdges(nodes: readonly Box[], edges: readonly LayoutEdge[], groupOf: (id: string) => string | undefined): CrossRoutes {
  const at = new Map(nodes.map((n) => [n.id, n]));
  const index = edges.flatMap((e, i) => (at.has(e.from) && at.has(e.to) && groupOf(e.from) !== groupOf(e.to) ? [i] : []));
  const graph: RouterGraph = {
    nodes: nodes.map((n) => ({ id: n.id, x: n.x + n.w / 2, y: n.y + n.h / 2 })),
    edges: index.map((i): [string, string] => [edges[i].from, edges[i].to]),
  };
  const options = { nodeWidth: BEAD_NODE_W, nodeHeight: BEAD_NODE_H, shared: false };
  const inPlace = (g: RouterGraph): DepRoutes | undefined => {
    try {
      const r = routeDependencies(g, options);
      return r.stretch === 1 ? r : undefined;
    } catch {
      return undefined;
    }
  };
  const points = new Map<number, Pt[]>();
  if (index.length === 0) return { edges: index, graph, points };
  const routes = inPlace(graph);
  index.forEach((i, k) => {
    const own = routes ?? inPlace({ nodes: graph.nodes, edges: [graph.edges[k]] });
    if (own) {
      points.set(i, own.routes[routes ? k : 0].points);
      return;
    }
    const [a, b] = [at.get(edges[i].from)!, at.get(edges[i].to)!];
    const [s, t] = [{ x: a.x + a.w, y: a.y + a.h / 2 }, { x: b.x - 1.5, y: b.y + b.h / 2 }];
    const mid = (s.x + t.x) / 2;
    points.set(i, [s, { x: mid, y: s.y }, { x: mid, y: t.y }, t]);
  });
  return { edges: index, graph, ...(routes ? { routes } : {}), points };
}

/** The Graph view's whole canvas (bw-pter): the layout, each group's in-group lines through the router exactly as
 * the Dependencies view routes them (routeEpicEdges), and the lines between groups (routeCrossEdges), whose
 * polylines replace their empty layout points. */
export interface GraphViewLayout<E extends LayoutEdge> extends BeadLayout<E> {
  routes: EpicRoutes[];
  cross: CrossRoutes;
  /** The lines the layout left out because another path already implies them (bw-ubdh), each routed alone; drawn only while a selection has one of their ends. */
  implied: (E & { points: Pt[] })[];
}

export async function layoutGraphView<E extends LayoutEdge>(groups: readonly LayoutGroup[], beads: readonly LayoutBead[], edges: readonly E[], paneWidth?: number): Promise<GraphViewLayout<E>> {
  // Columns, routes and every other line come from the reduced set alone (bw-ubdh), so showing an implied line
  // later moves nothing: each is routed on its own over the finished cards.
  const { kept, implied } = splitImplied(edges);
  const l = await layoutEpicParts(groups, beads, kept, paneWidth);
  const epicOf = new Map(beads.map((b) => [b.id, b.epic]));
  const groupOf = (id: string): string | undefined => epicOf.get(id);
  const cross = routeCrossEdges(l.nodes, l.edges, groupOf);
  const impliedRoutes = routeCrossEdges(l.nodes, implied, (id) => id);
  const impliedLines = implied.flatMap((e, i) => {
    const points = impliedRoutes.points.get(i);
    return points ? [{ ...e, points }] : [];
  });
  return {
    ...l,
    edges: l.edges.map((e, i) => {
      const points = cross.points.get(i);
      return points ? { ...e, points } : e;
    }),
    routes: routeEpicEdges(l.nodes, l.edges, groupOf, l.groups),
    cross,
    implied: impliedLines,
  };
}

/** The Dependencies view's beads level with implied lines held back (bw-pqwb), as the Graph view does. */
export interface BeadsViewLayout<E extends LayoutEdge> extends BeadLayout<E> {
  /** The lines the layout left out because another path already implies them, each routed alone over the finished cards; drawn only while a selection has one of their ends. */
  implied: (E & { points: Pt[] })[];
}

/** {@link layoutBeads} over the reduced edge set (bw-pqwb): cards are placed and lines routed from it alone, so
 * showing an implied line later moves nothing. */
export async function layoutBeadsView<E extends LayoutEdge>(
  groups: readonly LayoutGroup[],
  beads: readonly LayoutBead[],
  edges: readonly E[],
  viewportWidth?: number,
): Promise<BeadsViewLayout<E>> {
  const { kept, implied } = splitImplied(edges);
  const l = await layoutBeads(groups, beads, kept, viewportWidth);
  const routes = routeCrossEdges(l.nodes, implied, (id) => id);
  return { ...l, implied: implied.flatMap((e, i) => (routes.points.get(i) ? [{ ...e, points: routes.points.get(i)! }] : [])) };
}

/**
 * Each node's column along `edges`: one more than its deepest blocker's, and with no blocker one before its
 * earliest dependent (bw-rbdp) -- at 0 such a bead's line skipped every column between, and on bw-mysd ran round
 * the whole middle column.
 */
function longestPath(edges: readonly LayoutEdge[]): Map<string, number> {
  const depth = depthOf(edges);
  const earliest = new Map<string, number>();
  for (const e of edges) earliest.set(e.from, Math.min(earliest.get(e.from) ?? Infinity, depth.get(e.to)!));
  return new Map([...depth].map(([id, d]) => [id, d === 0 && earliest.has(id) ? earliest.get(id)! - 1 : d]));
}

/** Each node's depth along `edges`: 0 with no blocker in them, else one more than its deepest blocker's. */
function depthOf(edges: readonly LayoutEdge[]): Map<string, number> {
  const preds = new Map<string, string[]>();
  for (const e of edges) preds.set(e.to, [...(preds.get(e.to) ?? []), e.from]);
  const depth = new Map<string, number>();
  const visit = (id: string, seen: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0; // a cycle: bd refuses them, but never loop
    seen.add(id);
    const ps = preds.get(id) ?? [];
    const d = ps.length === 0 ? 0 : 1 + Math.max(...ps.map((q) => visit(q, seen)));
    depth.set(id, d);
    return d;
  };
  for (const e of edges) {
    visit(e.from, new Set());
    visit(e.to, new Set());
  }
  return depth;
}

/** One epic row's dependency axis in the row's own coordinates, its header and padding included; `colX` is each
 * column's left x, keyed by the column number the beads were pinned to. */
interface RowAxisLayout extends ClusterLayout {
  colX: Map<number, number>;
}

/** The edges in the order of their ends, not of the caller's list: ELK follows model order (considerModelOrder), so
 * handing it the list as given let a reordered dependency list swap two cards (bw-jztx.14). */
function byEnds<E extends LayoutEdge>(edges: readonly { edge: E; index: number }[]): { edge: E; index: number }[] {
  return [...edges].sort((a, b) => (a.edge.from < b.edge.from ? -1 : a.edge.from > b.edge.from ? 1 : a.edge.to < b.edge.to ? -1 : a.edge.to > b.edge.to ? 1 : 0));
}

/** The beads on one row's dependency axis, laid out by ELK, each pinned to its column. */
async function layoutRowAxis<E extends LayoutEdge>(
  axis: readonly LayoutBead[],
  edges: readonly { edge: E; index: number }[],
  column: ReadonlyMap<string, number>,
  grp?: LayoutGroup,
): Promise<RowAxisLayout> {
  let [width, height] = [2 * GROUP_HEAD_X, padTopOf(grp) + 10 * GRAPH_SCALE];
  const nodes: Box[] = [];
  const points = new Map<number, Pt[]>();
  const colX = new Map<number, number>();
  if (axis.length > 0) {
    const g = await new ELK().layout({
      id: 'row',
      layoutOptions: {
        ...BEAD_SPACING,
        ...groupOptions(grp),
        'elk.layered.spacing.nodeNodeBetweenLayers': String(ROW_COLUMN_GAP),
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.partitioning.activate': 'true',
        // Without this ELK lays out each connected component on its own and packs them side by side,
        // and a partition then only holds inside its component (bw-uczr.17's finding).
        'elk.separateConnectedComponents': 'false',
      },
      children: axis.map((b) => ({ id: b.id, width: BEAD_NODE_W, height: BEAD_NODE_H, layoutOptions: { 'elk.partitioning.partition': String(column.get(b.id) ?? 0) } })),
      edges: byEnds(edges).map(({ edge, index }) => ({ id: String(index), sources: [edge.from], targets: [edge.to] })),
    });
    [width, height] = [Math.round(g.width!), Math.round(g.height!)];
    for (const c of g.children ?? []) nodes.push({ id: c.id, x: Math.round(c.x!), y: Math.round(c.y!), w: BEAD_NODE_W, h: BEAD_NODE_H });
    for (const e of g.edges ?? []) points.set(Number(e.id), sectionPoints(e));
    for (const n of nodes) {
      const c = column.get(n.id) ?? 0;
      colX.set(c, Math.min(colX.get(c) ?? Infinity, n.x));
    }
  }
  return { width, height, groups: [], nodes, points, colX };
}

/**
 * One epic row complete: its axis, then the beads off it (bw-bctf) on new lines below the axis, left-aligned at the
 * box's left content edge, left to right in order and wrapping. With a `paneWidth` (the Graph view, bw-uktu) a line
 * is as many cards as fit the pane ({@link gridColumns}), however wide the axis: the canvas scrolls sideways now, so
 * a grid as wide as a long chain would put its cards off screen. With none, a line is as many cards wide as the axis
 * is wide (never fewer than ROW_GRID_COLS).
 */
function placeRowGrid(row: RowAxisLayout, grid: readonly LayoutBead[], paneWidth?: number, grp?: LayoutGroup): ClusterLayout {
  let { width, height } = row;
  const nodes = [...row.nodes];
  if (grid.length > 0) {
    const rowGap = 8 * GRAPH_SCALE;
    const bottomPad = 10 * GRAPH_SCALE;
    const y0 = row.nodes.length > 0 ? height - bottomPad + rowGap : padTopOf(grp);
    const axisCols = row.nodes.length > 0 ? Math.floor((width - 2 * GROUP_HEAD_X + ROW_COLUMN_GAP) / (BEAD_NODE_W + ROW_COLUMN_GAP)) : 0;
    const perLine = paneWidth !== undefined ? gridColumns(paneWidth) : Math.max(ROW_GRID_COLS, axisCols);
    grid.forEach((b, k) => {
      const [col, line] = [k % perLine, Math.floor(k / perLine)];
      nodes.push({ id: b.id, x: GROUP_HEAD_X + col * (BEAD_NODE_W + ROW_COLUMN_GAP), y: y0 + line * (BEAD_NODE_H + rowGap), w: BEAD_NODE_W, h: BEAD_NODE_H });
    });
    const cols = Math.min(grid.length, perLine);
    const lines = Math.ceil(grid.length / perLine);
    width = Math.max(width, 2 * GROUP_HEAD_X + cols * BEAD_NODE_W + (cols - 1) * ROW_COLUMN_GAP);
    height = y0 + lines * BEAD_NODE_H + (lines - 1) * rowGap + bottomPad;
  }
  return { width, height, groups: [], nodes, points: row.points };
}

/** One cluster laid out in its own coordinates, its margin included; `points` is keyed by the edge's index in
 * layoutBeads' `edges`. */
interface ClusterLayout {
  width: number;
  height: number;
  groups: Box[];
  nodes: Box[];
  points: Map<number, Pt[]>;
}

/** A dependency group inside one epic, as a flat graph: the epic's box is ELK's root. */
async function layoutLoneGroup<E extends LayoutEdge>(grp: LayoutGroup, list: readonly LayoutBead[], edges: readonly { edge: E; index: number }[]): Promise<ClusterLayout> {
  const g = await new ELK().layout({
    id: `g:${grp.id}`,
    layoutOptions: {
      ...BEAD_SPACING,
      ...groupOptions(grp),
    },
    children: beadNodes(list),
    edges: byEnds(edges).map(({ edge, index }) => ({ id: String(index), sources: [edge.from], targets: [edge.to] })),
  });
  const p = CLUSTER_PAD;
  // The group is ELK's root graph here, which a minimum node size does not reach: widen the box to its header
  // after layout instead. The beads keep their places from the left edge.
  const w = Math.max(Math.round(g.width!), MIN_GROUP_W);
  return {
    width: w + 2 * p,
    height: Math.round(g.height! + 2 * p),
    groups: [{ id: grp.id, x: p, y: p, w, h: Math.round(g.height!) }],
    nodes: (g.children ?? []).map((c) => ({ id: c.id, x: Math.round(p + c.x!), y: Math.round(p + c.y!), w: BEAD_NODE_W, h: BEAD_NODE_H })),
    points: new Map((g.edges ?? []).map((e) => [Number(e.id), sectionPoints(e, p, p)])),
  };
}

/** The gap between two epic boxes stacked in one dependency group's band: it holds the cross-epic lines' runs. */
const EPIC_GAP = 24 * GRAPH_SCALE;

/**
 * A dependency group across several epics (bw-tzap.4): the epics' boxes are stacked top to bottom, one per row, in
 * the caller's order, never side by side. A bead's column is its depth along every dependency in the group, other
 * epics' included, and a column sits at one x in every box, so a blocker is always left of what waits on it; the
 * beads of one column in one epic stack inside that epic's box. ELK is not asked to place them (under
 * INCLUDE_CHILDREN it puts the epics in layers, side by side). Every box is as wide as the band, and the lines
 * inside an epic get a plain three-run polyline the router replaces ({@link routeEpicEdges}); lines between epics
 * are routed by {@link layoutBeads} over the finished layout.
 */
function layoutStackedBand<E extends LayoutEdge>(
  clusterGroups: readonly LayoutGroup[],
  own: ReadonlyMap<string, LayoutBead[]>,
  edges: readonly { edge: E; index: number }[],
): ClusterLayout {
  const column = longestPath(edges.map(({ edge }) => edge));
  const col = (id: string): number => column.get(id) ?? 0;
  const columns = Math.max(0, ...[...own.values()].flat().map((b) => col(b.id))) + 1;
  const colLeft = (c: number): number => GROUP_HEAD_X + c * (BEAD_NODE_W + COLUMN_GAP);
  const innerW = GROUP_HEAD_X + colLeft(columns - 1) + BEAD_NODE_W - GROUP_HEAD_X + GROUP_HEAD_X - GROUP_HEAD_X;
  const boxW = Math.max(innerW + GROUP_HEAD_X - GROUP_HEAD_X, MIN_GROUP_W);
  const rowGap = 8 * GRAPH_SCALE;
  const p = CLUSTER_PAD;

  const groups: Box[] = [];
  const nodes: Box[] = [];
  // Each stub label takes a line (16px) in the gap it leaves into; a gap crossed by several lines grows to hold them (bw-fjwc).
  const rowOf = new Map<string, number>();
  clusterGroups.forEach((g, i) => own.get(g.id)!.forEach((b) => rowOf.set(b.id, i)));
  const gapAfter = (i: number): number => {
    const crossing = edges.filter(({ edge }) => {
      const [a, b] = [rowOf.get(edge.from), rowOf.get(edge.to)];
      return a !== undefined && b !== undefined && Math.min(a, b) <= i && Math.max(a, b) > i;
    }).length;
    return Math.max(EPIC_GAP, crossing * 16 + 16);
  };
  let y = p;
  let gapY = 0;
  for (const [gi, grp] of clusterGroups.entries()) {
    const stackAt = new Map<number, number>();
    for (const b of own.get(grp.id)!) {
      const c = col(b.id);
      const k = stackAt.get(c) ?? 0;
      stackAt.set(c, k + 1);
      nodes.push({ id: b.id, x: p + colLeft(c), y: y + padTopOf(grp) + k * (BEAD_NODE_H + rowGap), w: BEAD_NODE_W, h: BEAD_NODE_H });
    }
    const h = padTopOf(grp) + Math.max(...stackAt.values()) * (BEAD_NODE_H + rowGap) - rowGap + 10 * GRAPH_SCALE;
    groups.push({ id: grp.id, x: p, y, w: boxW, h });
    gapY = gapAfter(gi);
    y += h + gapY;
  }
  const nodeAt = new Map(nodes.map((n) => [n.id, n]));
  const points = new Map<number, Pt[]>();
  for (const { edge, index } of edges) {
    const [a, b] = [nodeAt.get(edge.from)!, nodeAt.get(edge.to)!];
    const [s, t] = [{ x: a.x + a.w, y: a.y + a.h / 2 }, { x: b.x, y: b.y + b.h / 2 }];
    const mid = Math.round((s.x + t.x) / 2);
    points.set(index, [s, { x: mid, y: s.y }, { x: mid, y: t.y }, t]);
  }
  return { width: boxW + 2 * p, height: y - gapY + p, groups, nodes, points };
}
/** One group's lines inside it, through the dependency router (bw-trds.3): the router's edge `k` is the layout's
 * `edges[edges[k]]`, so a drawn path's `members` map back to the layout's own edges. */
export interface EpicRoutes {
  group: string;
  edges: number[];
  routes: DepRoutes;
}

/**
 * Routes each group's in-group lines with depRouter.ts over the placed beads (bw-trds.3): shared stems, junctions
 * and one arrowhead per destination. A cross-group line is left out -- it keeps its stub and its route from the
 * layout until spike bw-trds.7 decides whether the router takes those over too. The router may widen a graph so
 * a fan-in's stem fits; the view draws the cards where the layout put them, so a group the router would widen is
 * routed again without bundling, and left out (drawn from its layout points) if even that would move a card.
 */
export function routeEpicEdges(
  nodes: readonly Box[],
  edges: readonly LayoutEdge[],
  groupOf: (id: string) => string | undefined,
  groupBoxes: readonly Box[] = [],
  /** The groups the boxes came from, for each one's opened story (`padExtra`); a box with none has the fixed header band. */
  groups: readonly LayoutGroup[] = [],
): EpicRoutes[] {
  const padOf = (boxId: string): number => padTopOf(groups.find((g) => g.id === boxId));
  const inGroup = new Map<string, number[]>();
  edges.forEach((e, i) => {
    const group = groupOf(e.from);
    if (group === undefined || group !== groupOf(e.to)) return;
    inGroup.set(group, [...(inGroup.get(group) ?? []), i]);
  });
  const out: EpicRoutes[] = [];
  for (const [group, index] of inGroup) {
    const own = nodes.filter((n) => groupOf(n.id) === group);
    // The box holding this group's cards: its header band (the title) is no road for a line (bw-qvsa). A group's
    // box id is not always its group key (a band's boxes share an epic id), so the box is found by its cards.
    const box = groupBoxes.find((b) => own.length > 0 && own.every((n) => n.x >= b.x && n.x + n.w <= b.x + b.w && n.y >= b.y + padOf(b.id) && n.y + n.h <= b.y + b.h));
    const graph: RouterGraph = {
      nodes: own.map((n) => ({ id: n.id, x: n.x + n.w / 2, y: n.y + n.h / 2 })),
      edges: index.map((i): [string, string] => [edges[i].from, edges[i].to]),
      ...(box ? { keepOut: [{ left: box.x, right: box.x + box.w, top: box.y, bottom: box.y + padOf(box.id) }] } : {}),
    };
    const routes = routeInPlace(graph);
    if (routes) out.push({ group, edges: index, routes });
  }
  return out;
}

function routeInPlace(graph: RouterGraph): DepRoutes | undefined {
  // inPlace: a fan-in without room loses its own stem only, not every stem of the group (bw-fwdx).
  for (const shared of [true, false]) {
    try {
      const routes = routeDependencies(graph, { nodeWidth: BEAD_NODE_W, nodeHeight: BEAD_NODE_H, shared, inPlace: true });
      if (routes.stretch === 1) return routes;
    } catch {
      // No clear route for some line: try unbundled, then leave the group to its layout points.
    }
  }
  return undefined;
}

/**
 * One column, top to bottom in the given order, every item at x 0 (bw-zmze). Each keeps its own width: the
 * canvas is as wide as the widest. Not packed into rows toward an aspect ratio, which on the wide, short Graph
 * panel ran a row of epics off its right edge.
 */
function stack(sizes: readonly { width: number; height: number }[]): { width: number; height: number; at: Pt[] } {
  let y = 0;
  const at = sizes.map((sz) => {
    const p = { x: 0, y };
    y += sz.height;
    return p;
  });
  return { width: Math.max(0, ...sizes.map((sz) => sz.width)), height: y, at };
}
