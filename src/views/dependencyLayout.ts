/**
 * A pure ELK layout adapter for the dependency views (bw-pwtv's option A.1, docs/design/dependency-graph.md).
 * elkjs (1.6 MB minified) runs in the webview only, bundled as its own lazy chunk by esbuild.js -- never in
 * dist/extension.js (bw-uczr.2). layoutEpics lays out one box per group and the lines between them; layoutBeads
 * lays out one container box per group, the beads inside it, and the lines between beads, including across
 * groups. With `elk.hierarchyHandling: INCLUDE_CHILDREN`, ELK reports an edge's points relative to the lowest
 * common ancestor of its two ends, even when the edge is declared at the root: scripts/spike/elk-layout/README.md
 * found 50 of 60 lines misplaced without correcting for this, so both functions translate points back to the
 * root's coordinate space before returning them.
 */
import ELK from 'elkjs/lib/elk.bundled.js';
import { CARD_H, CARD_W, GRAPH_SCALE, GROUP_HEAD_H, GROUP_HEAD_X, GROUP_HEAD_Y } from './dispatchGraphModel';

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
  /** The rendered width of this group's header (beads level, bw-uczr.15), measured by the caller: the box is
   * laid out at least this wide plus its {@link GROUP_HEAD_X} insets, so the header is never cut off. */
  headWidth?: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
}

export interface LayoutBead {
  id: string;
  /** The id of the group (from `groups`) this bead belongs to. */
  epic: string;
}

/** The epic box's fixed size at the epics level (docs/design/dependency-graph.md's A.1 sketch). */
export const EPIC_NODE_W = 230;
export const EPIC_NODE_H = 96;
/** The bead box's fixed size at the beads level: the Graph view's own card size, since the beads level draws
 * each bead with that same card (bw-uczr.13). */
export const BEAD_NODE_W = CARD_W;
export const BEAD_NODE_H = CARD_H;
// Kept in dispatchGraphModel.ts so depGraph.tsx can place the header without importing this elkjs chunk.
export { GROUP_HEAD_H, GROUP_HEAD_X, GROUP_HEAD_Y };
const GROUP_PAD_TOP = GROUP_HEAD_Y + GROUP_HEAD_H + 14 * GRAPH_SCALE;

/** The beads level's target width:height (16:10, a typical editor panel): unlinked clusters are packed into
 * rows until the whole layout is at least this wide for its height (bw-uczr.14). */
export const BEADS_ASPECT_RATIO = 1.6;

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

export interface EpicLayout<E extends LayoutEdge> {
  width: number;
  height: number;
  groups: Box[];
  edges: (E & { points: Pt[] })[];
}

/**
 * One box per group (fixed EPIC_NODE_W x EPIC_NODE_H), with `edges` routed between them. `edges` carries
 * whatever payload the caller attached (e.g. a cross-group dependency count); it comes back unchanged, plus
 * `points`. The caller decides what counts as one edge here -- aggregating bead-level dependencies into one
 * line per group pair, or not -- this function only lays out what it is given.
 */
export async function layoutEpics<E extends LayoutEdge>(groups: readonly LayoutGroup[], edges: readonly E[]): Promise<EpicLayout<E>> {
  const elk = new ELK();
  const g = await elk.layout({
    id: 'root',
    layoutOptions: {
      ...LAYERED,
      'elk.spacing.nodeNode': '28',
      'elk.layered.spacing.nodeNodeBetweenLayers': '70',
      'elk.padding': '[top=20,left=20,bottom=20,right=20]',
    },
    children: groups.map((grp) => ({ id: grp.id, width: EPIC_NODE_W, height: EPIC_NODE_H })),
    edges: edges.map((e, i) => ({ id: String(i), sources: [e.from], targets: [e.to] })),
  });
  const at = new Map(g.children!.map((c) => [c.id, c]));
  const edgeAt = new Map((g.edges ?? []).map((e) => [e.id, e]));
  return {
    width: Math.round(g.width!),
    height: Math.round(g.height!),
    groups: groups.map((grp) => {
      const c = at.get(grp.id)!;
      return { id: grp.id, x: Math.round(c.x!), y: Math.round(c.y!), w: EPIC_NODE_W, h: EPIC_NODE_H };
    }),
    edges: edges.map((e, i) => ({ ...e, points: sectionPoints(edgeAt.get(String(i))!) })),
  };
}

export interface BeadLayout<E extends LayoutEdge> {
  width: number;
  height: number;
  groups: Box[];
  nodes: Box[];
  edges: (E & { points: Pt[] })[];
}

// The beads are the Graph view's cards, so every spacing around them is at that view's GRAPH_SCALE too (bw-hgdz).
const s = (n: number): string => String(n * GRAPH_SCALE);
/** Each cluster's margin; two packed side by side are twice this apart. */
const CLUSTER_PAD = 16 * GRAPH_SCALE;

const BEAD_SPACING = {
  ...LAYERED,
  'elk.spacing.edgeNode': s(10),
  'elk.spacing.edgeEdge': s(6),
  'elk.layered.spacing.edgeEdgeBetweenLayers': s(6),
  'elk.layered.spacing.edgeNodeBetweenLayers': s(10),
} as const;

// The top padding reserves the group's header (the Graph view's lane head, bw-uczr.15) above its beads.
const GROUP_OPTIONS = {
  'elk.padding': `[top=${GROUP_PAD_TOP},left=${GROUP_HEAD_X},bottom=${s(10)},right=${GROUP_HEAD_X}]`,
  'elk.spacing.nodeNode': s(8),
  'elk.layered.spacing.nodeNodeBetweenLayers': s(26),
} as const;

/** The narrowest a group's box may be so its measured header fits inside it, insets included (bw-uczr.15). */
const minGroupWidth = (grp: LayoutGroup): number => (grp.headWidth !== undefined ? Math.ceil(grp.headWidth) + 2 * GROUP_HEAD_X : 0);

const beadNodes = (list: readonly LayoutBead[]) => list.map((b) => ({ id: b.id, width: BEAD_NODE_W, height: BEAD_NODE_H }));

/**
 * One container box per group that owns at least one bead, the beads inside it (fixed BEAD_NODE_W x
 * BEAD_NODE_H), and `edges` routed between beads, including across groups.
 *
 * ELK's layered algorithm puts every bead with no edge in layer 0 and every group with no edge in one root
 * layer, and ignores its own component packing (`elk.separateConnectedComponents`, `elk.aspectRatio`) under
 * INCLUDE_CHILDREN, so a store with few cross-epic dependencies came out as one tall column (this repo's own:
 * 3,481 x 20,835px, bw-uczr.14). So the groups are split into clusters joined by cross-group edges, each
 * cluster is laid out by ELK on its own -- a lone group flat, where ELK's component packing does work, so its
 * unlinked beads wrap too -- and the clusters are packed into rows toward BEADS_ASPECT_RATIO. No edge crosses
 * two clusters, so every edge keeps ELK's left-to-right routing.
 */
export async function layoutBeads<E extends LayoutEdge>(
  groups: readonly LayoutGroup[],
  beads: readonly LayoutBead[],
  edges: readonly E[],
): Promise<BeadLayout<E>> {
  const own = new Map<string, LayoutBead[]>();
  for (const b of beads) {
    const list = own.get(b.epic);
    if (list) list.push(b);
    else own.set(b.epic, [b]);
  }
  const nonEmpty = groups.filter((grp) => (own.get(grp.id) ?? []).length > 0);

  // Union-find over groups: a cross-group edge joins its two ends' groups into one cluster.
  const root = new Map(nonEmpty.map((grp) => [grp.id, grp.id]));
  const find = (id: string): string => {
    const up = root.get(id)!;
    if (up === id) return id;
    const top = find(up);
    root.set(id, top);
    return top;
  };
  const groupOf = new Map(beads.map((b) => [b.id, b.epic]));
  for (const e of edges) {
    const [a, b] = [groupOf.get(e.from), groupOf.get(e.to)];
    if (a !== undefined && b !== undefined && root.has(a) && root.has(b)) root.set(find(a), find(b));
  }
  // In the caller's group order, by each cluster's first group.
  const clusters = new Map<string, { groups: LayoutGroup[]; edges: { edge: E; index: number }[] }>();
  for (const grp of nonEmpty) {
    const key = find(grp.id);
    const c = clusters.get(key);
    if (c) c.groups.push(grp);
    else clusters.set(key, { groups: [grp], edges: [] });
  }
  edges.forEach((edge, index) => {
    const from = groupOf.get(edge.from);
    if (from !== undefined && root.has(from)) clusters.get(find(from))!.edges.push({ edge, index });
  });

  const laid = await Promise.all(
    [...clusters.values()].map((c) =>
      c.groups.length === 1 ? layoutLoneGroup(c.groups[0], own.get(c.groups[0].id)!, c.edges) : layoutCluster(c.groups, own, c.edges),
    ),
  );
  const packed = packRows(laid, BEADS_ASPECT_RATIO);

  const groupBoxes: Box[] = [];
  const nodes: Box[] = [];
  const points: Pt[][] = [];
  laid.forEach((l, i) => {
    const { x: dx, y: dy } = packed.at[i];
    const move = (b: Box): Box => ({ ...b, x: b.x + dx, y: b.y + dy });
    groupBoxes.push(...l.groups.map(move));
    nodes.push(...l.nodes.map(move));
    for (const [index, pts] of l.points) points[index] = pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  });
  return {
    width: laid.length > 0 ? packed.width : 2 * CLUSTER_PAD,
    height: laid.length > 0 ? packed.height : 2 * CLUSTER_PAD,
    groups: groupBoxes,
    nodes,
    edges: edges.map((e, i) => ({ ...e, points: points[i] })),
  };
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

/** A group with no edge to any other group, as a flat graph: ELK packs its unconnected beads (and chains)
 * into rows toward BEADS_ASPECT_RATIO, which it will not do for a group nested under INCLUDE_CHILDREN. */
async function layoutLoneGroup<E extends LayoutEdge>(grp: LayoutGroup, list: readonly LayoutBead[], edges: readonly { edge: E; index: number }[]): Promise<ClusterLayout> {
  const g = await new ELK().layout({
    id: `g:${grp.id}`,
    layoutOptions: {
      ...BEAD_SPACING,
      ...GROUP_OPTIONS,
      'elk.separateConnectedComponents': 'true',
      'elk.aspectRatio': String(BEADS_ASPECT_RATIO),
      'elk.spacing.componentComponent': s(16),
    },
    children: beadNodes(list),
    edges: edges.map(({ edge, index }) => ({ id: String(index), sources: [edge.from], targets: [edge.to] })),
  });
  const p = CLUSTER_PAD;
  // The group is ELK's root graph here, which a minimum node size does not reach: widen the box to its header
  // after layout instead. The beads keep their places from the left edge.
  const w = Math.max(Math.round(g.width!), minGroupWidth(grp));
  return {
    width: w + 2 * p,
    height: Math.round(g.height! + 2 * p),
    groups: [{ id: grp.id, x: p, y: p, w, h: Math.round(g.height!) }],
    nodes: (g.children ?? []).map((c) => ({ id: c.id, x: Math.round(p + c.x!), y: Math.round(p + c.y!), w: BEAD_NODE_W, h: BEAD_NODE_H })),
    points: new Map((g.edges ?? []).map((e) => [Number(e.id), sectionPoints(e, p, p)])),
  };
}

/** Two or more groups joined by cross-group edges, laid out together with INCLUDE_CHILDREN. */
async function layoutCluster<E extends LayoutEdge>(
  clusterGroups: readonly LayoutGroup[],
  own: ReadonlyMap<string, LayoutBead[]>,
  edges: readonly { edge: E; index: number }[],
): Promise<ClusterLayout> {
  const g = await new ELK().layout({
    id: 'root',
    layoutOptions: {
      ...BEAD_SPACING,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': s(22),
      // The gutter between groups holds a cross-epic stub's far-end label (depGraphEdges.ts's
      // stubLabelPlacement, bw-uczr.13): wide enough for a ~10-character id at the 12px meta font.
      'elk.layered.spacing.nodeNodeBetweenLayers': s(80),
      'elk.padding': `[top=${CLUSTER_PAD},left=${CLUSTER_PAD},bottom=${CLUSTER_PAD},right=${CLUSTER_PAD}]`,
    },
    children: clusterGroups.map((grp) => ({
      id: `g:${grp.id}`,
      layoutOptions: {
        ...GROUP_OPTIONS,
        ...(grp.headWidth !== undefined ? { 'elk.nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.minimum': `(${minGroupWidth(grp)}, 0)` } : {}),
      },
      children: beadNodes(own.get(grp.id)!),
    })),
    edges: edges.map(({ edge, index }) => ({ id: String(index), sources: [edge.from], targets: [edge.to] })),
  });

  const groupAt = new Map<string, { x: number; y: number }>();
  const groupBoxes: Box[] = [];
  const nodes: Box[] = [];
  for (const grp of g.children ?? []) {
    groupBoxes.push({ id: grp.id.slice(2), x: Math.round(grp.x!), y: Math.round(grp.y!), w: Math.round(grp.width!), h: Math.round(grp.height!) });
    for (const c of grp.children ?? []) {
      groupAt.set(c.id, { x: grp.x!, y: grp.y! });
      nodes.push({ id: c.id, x: Math.round(grp.x! + c.x!), y: Math.round(grp.y! + c.y!), w: BEAD_NODE_W, h: BEAD_NODE_H });
    }
  }

  const byId = new Map<string, E>(edges.map(({ edge, index }) => [String(index), edge]));
  const placed = new Map<number, Pt[]>();
  // ELK reports an edge's points relative to the lowest common ancestor of its two ends, wherever the edge
  // was declared: an edge whose two ends share one group is relative to that group's box; one that crosses
  // groups is relative to the root, already absolute.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collect = (node: any, dx: number, dy: number) => {
    for (const e of node.edges ?? []) {
      const edge = byId.get(e.id)!;
      const [ga, gb] = [groupAt.get(edge.from), groupAt.get(edge.to)];
      const inOneGroup = ga !== undefined && gb !== undefined && ga.x === gb.x && ga.y === gb.y;
      placed.set(Number(e.id), sectionPoints(e, dx + (inOneGroup ? ga!.x : 0), dy + (inOneGroup ? ga!.y : 0)));
    }
    for (const child of node.children ?? []) if (String(child.id).startsWith('g:')) collect(child, dx + child.x, dy + child.y);
  };
  collect(g, 0, 0);

  return { width: Math.round(g.width!), height: Math.round(g.height!), groups: groupBoxes, nodes, points: placed };
}

/** Left-to-right rows, top-aligned, in the given order, wrapping before an item that would pass `rowWidth`. */
function shelve(sizes: readonly { width: number; height: number }[], rowWidth: number): { width: number; height: number; at: Pt[] } {
  let [x, y, rowH, width] = [0, 0, 0, 0];
  const at: Pt[] = [];
  for (const sz of sizes) {
    if (x > 0 && x + sz.width > rowWidth) [x, y, rowH] = [0, y + rowH, 0];
    at.push({ x, y });
    x += sz.width;
    rowH = Math.max(rowH, sz.height);
    width = Math.max(width, x);
  }
  return { width, height: y + rowH, at };
}

/**
 * The narrowest row packing at least `ratio` wide for its height, or, if no row width reaches it (one
 * cluster alone taller than that), the widest-for-its-height one. A packing only changes where a row breaks,
 * so the candidate row widths are the sums of every contiguous run of items.
 */
function packRows(sizes: readonly { width: number; height: number }[], ratio: number): { width: number; height: number; at: Pt[] } {
  const widest = Math.max(0, ...sizes.map((sz) => sz.width));
  const candidates = new Set<number>();
  for (let i = 0; i < sizes.length; i++) {
    let run = 0;
    for (let j = i; j < sizes.length; j++) {
      run += sizes[j].width;
      if (run >= widest) candidates.add(run);
    }
  }
  let best = shelve(sizes, Infinity);
  for (const w of [...candidates].sort((a, b) => a - b)) {
    const p = shelve(sizes, w);
    if (p.width / p.height >= ratio) return p;
    if (p.width / p.height > best.width / best.height) best = p;
  }
  return best;
}
