/**
 * Spike bw-uczr.17: can the beads level lay out as one row per epic, top to bottom in view.groups order, with
 * columns that are dependency layers only? Lays out the complex bw-demo scenario, folded (chainFold.ts), two ways
 * and in both row modes, and writes screenshots plus a metrics table into this folder's README.md:
 *
 * - (a) one ELK run: an outer DOWN graph over one container per epic (partition = row index, so rows keep epic
 *   order), each container laid out RIGHT, `hierarchyHandling: INCLUDE_CHILDREN` so ELK routes cross-epic lines
 *   too; columns pinned per node, either with partitions (`a`) or with `layerChoiceConstraint` (`a-choice`).
 * - (b) one ELK run per epic (RIGHT, partition = column), stacked by this script, with this script's own
 *   orthogonal router for lines between rows. In shared-axis mode each row's x coordinates are stretched
 *   piecewise so the same column sits at the same x in every row (orthogonal lines stay orthogonal: the map is
 *   monotone in x alone).
 *
 * Modes: `own` (columns are dependency layers inside the epic only) and `shared` (columns are dependency layers
 * over every line, across epics, so one column means the same depth in every row). Beads with no blocker and no
 * dependent inside their own epic wrap into a grid 4 wide after the row's last column, in both modes.
 * `current` is today's layoutBeads on the same folded input, for size only.
 *
 *   node scripts/spike/elk-rows/run.js
 */
import * as fs from 'fs';
import * as path from 'path';
import ELK from 'elkjs/lib/elk.bundled.js';
import { Issue } from '../../../src/backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../src/dispatch/model/dispatch';
import { FoldedChain, foldChains } from '../../../src/views/chainFold';
import { clipToBox } from '../../../src/views/depGraphEdges';
import { BEAD_NODE_H, BEAD_NODE_W, Box, Pt, layoutBeads } from '../../../src/views/dependencyLayout';
import { beadLayoutInputs, buildDependencyView } from '../../../src/views/dependencyViewModel';
import { GRAPH_SCALE } from '../../../src/views/dispatchGraphModel';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { complexScenario } = require('../../seed-bw-demo-complex.js');

const HERE = path.join('scripts', 'spike', 'elk-rows');
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-16T00:00:00Z');
const W = BEAD_NODE_W;
const H = BEAD_NODE_H;
const s = (n: number): number => n * GRAPH_SCALE;
const GRID_COLS = 4;
/** Canvas padding, and the gap between rows that holds a stub's far-end label. */
const PAD = s(16);
const ROW_GAP = s(40);
const ROW_PAD = { top: s(34), left: s(10), bottom: s(10), right: s(10) };

// The same edge/spacing options as layoutBeads (src/views/dependencyLayout.ts), so sizes compare.
const LAYERED = {
  'elk.algorithm': 'layered',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.spacing.edgeNode': String(s(10)),
  'elk.spacing.edgeEdge': String(s(6)),
  'elk.layered.spacing.edgeEdgeBetweenLayers': String(s(6)),
  'elk.layered.spacing.edgeNodeBetweenLayers': String(s(10)),
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  // Without this ELK lays out each connected component on its own and packs them, ignoring partitions across
  // components: the grid beads (no line inside their epic) each become a component and pile up 1-2 wide.
  'elk.separateConnectedComponents': 'false',
};
const ROW_OPTIONS = {
  'elk.direction': 'RIGHT',
  'elk.padding': `[top=${ROW_PAD.top},left=${ROW_PAD.left},bottom=${ROW_PAD.bottom},right=${ROW_PAD.right}]`,
  'elk.spacing.nodeNode': String(s(8)),
  'elk.layered.spacing.nodeNodeBetweenLayers': String(s(26)),
};

type Mode = 'own' | 'shared';
type Edge = { from: string; to: string };
type Line = Edge & { cross: boolean; points: Pt[] };

interface Row {
  id: string;
  title: string;
  /** Every node of the row in model order, placeholders last: real beads, folded chains, then `ph:` fillers. */
  nodes: string[];
  /** The column (ELK partition / layer) each node is pinned to. */
  column: Map<string, number>;
}

interface Input {
  mode: Mode;
  rows: Row[];
  rowOf: Map<string, string>;
  inEpic: Edge[];
  cross: Edge[];
  chains: Map<string, FoldedChain>;
  titles: Map<string, string>;
  /** The node ids that sit on the axis (not in a row's grid): only these carry a dependency-layer column. */
  onAxis: Set<string>;
}

interface Drawn {
  name: string;
  mode: Mode | '-';
  width: number;
  height: number;
  rows: Box[];
  nodes: Map<string, Box>;
  lines: Line[];
  ms: number;
}

function issues(): Issue[] {
  const { beads, deps } = complexScenario() as {
    beads: { id: string; title: string; type: string; epic?: string; status?: string; priority: string; labels?: string[]; acceptance?: string }[];
    deps: { id: string; on: string; type: string }[];
  };
  return beads.map((b) => ({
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
  })) as Issue[];
}

function scenario() {
  const model = deriveDispatch({ issues: issues(), liveSessions: new Set(), now: NOW }, PREFS);
  const view = buildDependencyView(model);
  const inputs = beadLayoutInputs(view);
  const folded = foldChains(inputs.beads, inputs.edges, { neverFold: () => false });
  const titles = new Map(view.beads.map((b) => [b.id, b.title]));
  return { groups: view.groups, folded, titles };
}

/** Longest chain of blockers before each node, over `edges` only (0 for a node nothing in `edges` blocks). */
function longestPath(ids: readonly string[], edges: readonly Edge[]): Map<string, number> {
  const preds = new Map<string, string[]>();
  for (const e of edges) preds.set(e.to, [...(preds.get(e.to) ?? []), e.from]);
  const memo = new Map<string, number>();
  const visit = (id: string, seen: Set<string>): number => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0; // a cycle: bd forbids them, but never loop
    seen.add(id);
    const ps = preds.get(id) ?? [];
    const layer = ps.length === 0 ? 0 : 1 + Math.max(...ps.map((p) => visit(p, seen)));
    memo.set(id, layer);
    return layer;
  };
  for (const id of ids) visit(id, new Set());
  return memo;
}

function prepare(mode: Mode): Input {
  const { groups, folded, titles } = scenario();
  const rowOf = new Map(folded.beads.map((b) => [b.id, b.epic]));
  const inEpic = folded.edges.filter((e) => rowOf.get(e.from) === rowOf.get(e.to));
  const cross = folded.edges.filter((e) => rowOf.get(e.from) !== rowOf.get(e.to));
  const touched = new Set(inEpic.flatMap((e) => [e.from, e.to]));
  const onAxis = new Set(folded.beads.filter((b) => touched.has(b.id)).map((b) => b.id));
  // Shared axis: depth over every line between two axis beads, so a column means the same depth in every row.
  const layerEdges = mode === 'own' ? inEpic : folded.edges.filter((e) => onAxis.has(e.from) && onAxis.has(e.to));
  const layer = longestPath([...onAxis], layerEdges);

  const rows: Row[] = [];
  for (const g of groups) {
    const own = folded.beads.filter((b) => b.epic === g.id).map((b) => b.id);
    if (own.length === 0) continue;
    const axis = own.filter((id) => onAxis.has(id));
    const grid = own.filter((id) => !onAxis.has(id));
    const column = new Map<string, number>();
    for (const id of axis) column.set(id, layer.get(id) ?? 0);
    const last = axis.length === 0 ? -1 : Math.max(...axis.map((id) => column.get(id)!));
    grid.forEach((id, k) => column.set(id, last + 1 + (k % GRID_COLS)));
    // One invisible filler per empty column up to the row's last, so ELK keeps a column for it (shared axis
    // leaves gaps: a row whose first bead is three deep starts at column 3).
    const top = Math.max(...column.values());
    const used = new Set(column.values());
    const fillers: string[] = [];
    for (let c = 0; c <= top; c++) {
      if (!used.has(c)) {
        const id = `ph:${g.id}:${c}`;
        fillers.push(id);
        column.set(id, c);
      }
    }
    rows.push({ id: g.id, title: g.title, nodes: [...own, ...fillers], column });
  }
  return { mode, rows, rowOf, inEpic, cross, chains: new Map(folded.chains.map((c) => [c.id, c])), titles, onAxis };
}

const isFiller = (id: string) => id.startsWith('ph:');
const nodeSize = (id: string) => ({ width: W, height: isFiller(id) ? 1 : H });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sectionPoints(edge: any, dx = 0, dy = 0): Pt[] {
  const sec = edge.sections?.[0];
  if (!sec) return [];
  return [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map((p: Pt) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) }));
}

function columnOptions(c: number, how: 'partition' | 'choice'): Record<string, string> {
  return how === 'partition' ? { 'elk.partitioning.partition': String(c) } : { 'elk.layered.layering.layerChoiceConstraint': String(c) };
}

// ---------------------------------------------------------------------------------------------------------------
// (a) one ELK run

async function approachA(input: Input, how: 'partition' | 'choice'): Promise<Drawn> {
  const elk = new ELK();
  const all = [...input.inEpic, ...input.cross];
  const t0 = performance.now();
  const g = await elk.layout({
    id: 'root',
    layoutOptions: {
      ...LAYERED,
      'elk.direction': 'DOWN',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.partitioning.activate': 'true',
      'elk.spacing.nodeNode': String(s(22)),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(ROW_GAP),
      'elk.padding': `[top=${PAD},left=${PAD},bottom=${PAD},right=${PAD}]`,
    },
    children: input.rows.map((r, i) => ({
      id: `g:${r.id}`,
      layoutOptions: { ...ROW_OPTIONS, 'elk.partitioning.partition': String(i), ...(how === 'partition' ? { 'elk.partitioning.activate': 'true' } : {}) },
      children: r.nodes.map((id) => ({ id, ...nodeSize(id), layoutOptions: columnOptions(r.column.get(id)!, how) })),
    })),
    edges: all.map((e, i) => ({ id: String(i), sources: [e.from], targets: [e.to] })),
  });
  const ms = performance.now() - t0;

  const rows: Box[] = [];
  const nodes = new Map<string, Box>();
  const groupAt = new Map<string, Pt>();
  for (const c of g.children ?? []) {
    rows.push({ id: c.id.slice(2), x: c.x!, y: c.y!, w: c.width!, h: c.height! });
    for (const n of c.children ?? []) {
      groupAt.set(n.id, { x: c.x!, y: c.y! });
      nodes.set(n.id, { id: n.id, x: c.x! + n.x!, y: c.y! + n.y!, w: n.width!, h: n.height! });
    }
  }
  // The INCLUDE_CHILDREN coordinate trap (scripts/spike/elk-layout/README.md): a line's points are relative to the
  // lowest common ancestor of its two ends, wherever the line was declared.
  const placed = new Map<string, Pt[]>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collect = (node: any, dx: number, dy: number) => {
    for (const e of node.edges ?? []) {
      const edge = all[Number(e.id)];
      const [ga, gb] = [groupAt.get(edge.from), groupAt.get(edge.to)];
      const one = ga && gb && ga.x === gb.x && ga.y === gb.y;
      placed.set(e.id, sectionPoints(e, dx + (one ? ga.x : 0), dy + (one ? ga.y : 0)));
    }
    for (const c of node.children ?? []) if (String(c.id).startsWith('g:')) collect(c, dx + c.x, dy + c.y);
  };
  collect(g, 0, 0);
  const lines = all.map((e, i) => ({ ...e, cross: i >= input.inEpic.length, points: placed.get(String(i)) ?? [] }));
  return stretch({ name: how === 'partition' ? 'a' : 'a-choice', mode: input.mode, width: g.width!, height: g.height!, rows, nodes, lines, ms });
}

/** Every row stretched to the widest (the spec's rule), whatever the approach produced. */
function stretch(d: Drawn): Drawn {
  const left = Math.min(...d.rows.map((r) => r.x));
  const right = Math.max(...d.rows.map((r) => r.x + r.w));
  return { ...d, rows: d.rows.map((r) => ({ ...r, x: left, w: right - left })), width: Math.max(d.width, right + PAD) };
}

// ---------------------------------------------------------------------------------------------------------------
// (b) one ELK run per epic, stacked here, cross-epic lines routed here

interface RowLayout {
  w: number;
  h: number;
  nodes: Map<string, Box>;
  lines: Line[];
  /** Left x of each column in this row's own coordinates. */
  colX: Map<number, number>;
}

async function layoutRow(row: Row, input: Input, how: 'partition' | 'choice'): Promise<RowLayout> {
  const elk = new ELK();
  const mine = new Set(row.nodes);
  const edges = input.inEpic.filter((e) => mine.has(e.from));
  const g = await elk.layout({
    id: row.id,
    layoutOptions: { ...LAYERED, ...ROW_OPTIONS, ...(how === 'partition' ? { 'elk.partitioning.activate': 'true' } : {}) },
    children: row.nodes.map((id) => ({ id, ...nodeSize(id), layoutOptions: columnOptions(row.column.get(id)!, how) })),
    edges: edges.map((e, i) => ({ id: String(i), sources: [e.from], targets: [e.to] })),
  });
  const nodes = new Map((g.children ?? []).map((n) => [n.id, { id: n.id, x: n.x!, y: n.y!, w: n.width!, h: n.height! }]));
  const colX = new Map<number, number>();
  for (const [id, b] of nodes) {
    const c = row.column.get(id)!;
    colX.set(c, Math.min(colX.get(c) ?? Infinity, b.x));
  }
  const at = new Map((g.edges ?? []).map((e) => [e.id, e]));
  return { w: g.width!, h: g.height!, nodes, colX, lines: edges.map((e, i) => ({ ...e, cross: false, points: sectionPoints(at.get(String(i))) })) };
}

/** A monotone piecewise-linear map of x taking each column's [left, left + W] in `from` to the same in `to`. */
function xMap(from: Map<number, number>, to: Map<number, number>): (x: number) => number {
  const knots: [number, number][] = [];
  for (const c of [...from.keys()].sort((p, q) => p - q)) {
    knots.push([from.get(c)!, to.get(c)!], [from.get(c)! + W, to.get(c)! + W]);
  }
  return (x) => {
    if (knots.length === 0) return x;
    if (x <= knots[0][0]) return x + knots[0][1] - knots[0][0];
    for (let k = 1; k < knots.length; k++) {
      const [[x0, y0], [x1, y1]] = [knots[k - 1], knots[k]];
      if (x <= x1) return x1 === x0 ? y1 : y0 + ((x - x0) * (y1 - y0)) / (x1 - x0);
    }
    const [xl, yl] = knots[knots.length - 1];
    return x + yl - xl;
  };
}

async function approachB(input: Input, how: 'partition' | 'choice'): Promise<Drawn> {
  const t0 = performance.now();
  const laid = await Promise.all(input.rows.map((r) => layoutRow(r, input, how)));
  // Shared axis: column c's global left is the widest any row needs it, so every row's column c lines up.
  let maps = laid.map(() => (x: number) => x);
  if (input.mode === 'shared') {
    const top = Math.max(...laid.flatMap((l) => [...l.colX.keys()]));
    const global = new Map<number, number>([[0, Math.max(...laid.map((l) => l.colX.get(0) ?? ROW_PAD.left))]]);
    for (let c = 0; c < top; c++) {
      const gaps = laid.filter((l) => l.colX.has(c) && l.colX.has(c + 1)).map((l) => l.colX.get(c + 1)! - l.colX.get(c)! - W);
      global.set(c + 1, global.get(c)! + W + Math.max(s(26), ...gaps));
    }
    maps = laid.map((l) => xMap(l.colX, global));
  }

  const rows: Box[] = [];
  const nodes = new Map<string, Box>();
  const lines: Line[] = [];
  let y = PAD;
  laid.forEach((l, i) => {
    const m = maps[i];
    const w = m(l.w);
    rows.push({ id: input.rows[i].id, x: PAD, y, w, h: l.h });
    for (const [id, b] of l.nodes) nodes.set(id, { ...b, x: PAD + m(b.x), y: y + b.y });
    for (const ln of l.lines) lines.push({ ...ln, points: ln.points.map((p) => ({ x: Math.round(PAD + m(p.x)), y: y + p.y })) });
    y += l.h + ROW_GAP;
  });
  const drawn = stretch({ name: how === 'partition' ? 'b' : 'b-choice', mode: input.mode, width: 0, height: y - ROW_GAP + PAD, rows, nodes, lines, ms: 0 });
  drawn.lines.push(...routeCross(input, drawn));
  drawn.ms = performance.now() - t0;
  return drawn;
}

/**
 * Lines between rows, orthogonal: out of the blocker's bottom (or top, going up) into the gap next to its row,
 * along that gap, down (or up) a vertical channel that is clear of every card in the rows it passes, along the gap
 * next to the waiting bead's row, and into its top (or bottom). Each line takes its own lane in a gap, 4px apart.
 */
function routeCross(input: Input, d: Drawn): Line[] {
  const rowIdx = new Map(d.rows.map((r, i) => [r.id, i]));
  const cardsIn = (i: number) => [...d.nodes.values()].filter((b) => !isFiller(b.id) && input.rowOf.get(b.id) === d.rows[i].id);
  const lane = new Map<number, number>();
  const laneY = (gapBelowRow: number) => {
    const k = lane.get(gapBelowRow) ?? 0;
    lane.set(gapBelowRow, k + 1);
    const r = d.rows[gapBelowRow];
    return r.y + r.h + s(4) + ((k * 4) % (ROW_GAP - s(8)));
  };
  const clearX = (want: number, from: number, to: number) => {
    const blocked = [];
    for (let i = from; i <= to; i++) for (const b of cardsIn(i)) blocked.push([b.x - s(4), b.x + b.w + s(4)]);
    const free = (x: number) => blocked.every(([l, r]) => x < l || x > r);
    if (free(want)) return want;
    const candidates = blocked.flatMap(([l, r]) => [l - 1, r + 1]).filter(free);
    candidates.push(d.rows[0].x - s(6)); // the left margin is always clear
    return candidates.reduce((best, x) => (Math.abs(x - want) < Math.abs(best - want) ? x : best));
  };
  return input.cross.map((e) => {
    const [a, b] = [d.nodes.get(e.from)!, d.nodes.get(e.to)!];
    const [ra, rb] = [rowIdx.get(input.rowOf.get(e.from)!)!, rowIdx.get(input.rowOf.get(e.to)!)!];
    // Leave the blocker from its right side into the column gap beside it, and enter the waiting bead from its
    // left side out of the gap before it: a column gap has no cards in it, so the line never crosses its own row.
    const [sx, tx] = [a.x + a.w + s(6), b.x - s(6)];
    const [sy, ty] = [a.y + a.h / 2, b.y + b.h / 2];
    const down = rb > ra;
    const y1 = laneY(down ? ra : ra - 1);
    const y2 = Math.abs(rb - ra) === 1 ? y1 : laneY(down ? rb - 1 : rb);
    const start = [{ x: a.x + a.w, y: sy }, { x: sx, y: sy }, { x: sx, y: y1 }];
    const end = [{ x: tx, y: y2 }, { x: tx, y: ty }, { x: b.x, y: ty }];
    const pts: Pt[] =
      Math.abs(rb - ra) === 1
        ? [...start, ...end]
        : (() => {
            const xc = clearX(tx - s(13), Math.min(ra, rb) + 1, Math.max(ra, rb) - 1);
            return [...start, { x: xc, y: y1 }, { x: xc, y: y2 }, ...end];
          })();
    return { ...e, cross: true, points: pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// today's layoutBeads, for size

async function current(): Promise<Drawn> {
  const { groups, folded } = scenario();
  const t0 = performance.now();
  const l = await layoutBeads(groups, folded.beads, folded.edges);
  const ms = performance.now() - t0;
  const rowOf = new Map(folded.beads.map((b) => [b.id, b.epic]));
  return {
    name: 'current',
    mode: '-',
    width: l.width,
    height: l.height,
    rows: l.groups,
    nodes: new Map(l.nodes.map((n) => [n.id, n])),
    lines: l.edges.map((e) => ({ ...e, cross: rowOf.get(e.from) !== rowOf.get(e.to) })),
    ms,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// metrics

const onBox = (p: Pt | undefined, b: Box | undefined) => !!p && !!b && p.x >= b.x - 1 && p.x <= b.x + b.w + 1 && p.y >= b.y - 1 && p.y <= b.y + b.h + 1;
const inBox = (b: Box, r: Box) => b.x >= r.x - 1 && b.x + b.w <= r.x + r.w + 1 && b.y >= r.y - 1 && b.y + b.h <= r.y + r.h + 1;

function metrics(d: Drawn, input?: Input) {
  // A line is misplaced when it has no points or either end is off its own bead's box.
  const misplaced = d.lines.filter((l) => l.points.length < 2 || !onBox(l.points[0], d.nodes.get(l.from)) || !onBox(l.points[l.points.length - 1], d.nodes.get(l.to))).length;
  // A row is out of epic order when it does not start below the previous row's bottom (side by side, overlapping or reversed).
  let outOfOrder = 0;
  for (let i = 1; i < d.rows.length; i++) if (d.rows[i].y < d.rows[i - 1].y + d.rows[i - 1].h) outOfOrder++;
  const rowBox = new Map(d.rows.map((r) => [r.id, r]));
  const rowOf = input?.rowOf;
  const outsideRow = rowOf ? [...d.nodes.values()].filter((b) => !isFiller(b.id) && !inBox(b, rowBox.get(rowOf.get(b.id)!)!)).length : 0;
  // Columns: inside each row, every node of column c at one x, and column c left of column c + 1.
  let offColumn = 0;
  let misalignedAxis = 0;
  if (input) {
    for (const r of input.rows) {
      const xs = new Map<number, number[]>();
      for (const id of r.nodes) xs.set(r.column.get(id)!, [...(xs.get(r.column.get(id)!) ?? []), d.nodes.get(id)!.x]);
      const cols = [...xs.keys()].sort((p, q) => p - q);
      let prevRight = -Infinity;
      for (const c of cols) {
        const v = xs.get(c)!;
        const mode = v.sort((p, q) => p - q)[Math.floor(v.length / 2)];
        offColumn += v.filter((x) => Math.abs(x - mode) > 1).length;
        if (Math.min(...v) < prevRight) offColumn++;
        prevRight = Math.max(...v) + W;
      }
    }
    if (input.mode === 'shared') {
      const byCol = new Map<number, Set<number>>();
      for (const r of input.rows) for (const id of r.nodes) if (input.onAxis.has(id) || isFiller(id)) {
        const c = r.column.get(id)!;
        byCol.set(c, (byCol.get(c) ?? new Set()).add(Math.round(d.nodes.get(id)!.x)));
      }
      misalignedAxis = [...byCol.values()].filter((xs) => xs.size > 1).length;
    }
  }
  const cards = [...d.nodes.values()].filter((b) => !isFiller(b.id));
  const throughCards = d.lines.filter((l) => {
    const pts = densify(l.points);
    return cards.some((c) => c.id !== l.from && c.id !== l.to && pts.some((p) => p.x > c.x + 1 && p.x < c.x + c.w - 1 && p.y > c.y + 1 && p.y < c.y + c.h - 1));
  }).length;
  return {
    approach: d.name,
    mode: d.mode,
    width: Math.round(d.width),
    height: Math.round(d.height),
    lines: d.lines.length,
    misplaced,
    rowsOutOfOrder: outOfOrder,
    beadsOutsideRow: outsideRow,
    offColumn,
    misalignedAxis,
    throughCards,
    ms: Math.round(d.ms),
  };
}

function densify(p: Pt[]): Pt[] {
  const out: Pt[] = p.slice(0, 1);
  for (let k = 1; k < p.length; k++) {
    const n = Math.max(1, Math.ceil(Math.hypot(p[k].x - p[k - 1].x, p[k].y - p[k - 1].y) / 4));
    for (let j = 1; j <= n; j++) out.push({ x: p[k - 1].x + ((p[k].x - p[k - 1].x) * j) / n, y: p[k - 1].y + ((p[k].y - p[k - 1].y) * j) / n });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// drawing

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const poly = (p: Pt[]) => (p.length === 0 ? '' : `M ${p.map((q) => `${q.x} ${q.y}`).join(' L ')}`);

function svg(d: Drawn, input: Input | undefined, full: boolean): string {
  const rowBox = new Map(d.rows.map((r) => [r.id, r]));
  const title = new Map(input?.rows.map((r) => [r.id, r.title]) ?? []);
  const rowsSvg = d.rows
    .map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="${s(6)}" fill="#eef2f7" stroke="#9aa7b8" stroke-width="${s(1)}"/><text x="${r.x + s(10)}" y="${r.y + s(22)}" font-size="${s(13)}" font-weight="700" fill="#334">${esc(r.id)} ${esc(title.get(r.id) ?? '')}</text>`)
    .join('');
  const cardsSvg = [...d.nodes.values()]
    .filter((b) => !isFiller(b.id))
    .map((b) => {
      const chain = input?.chains.get(b.id);
      const head = chain ? `${chain.steps} steps · ${chain.from} → ${chain.to}` : b.id;
      const sub = chain ? '(folded chain)' : (input?.titles.get(b.id) ?? '').slice(0, 26);
      const grid = input && !input.onAxis.has(b.id);
      return (
        `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${s(5)}" fill="#fff" stroke="${chain ? '#7b1fa2' : grid ? '#8d8d8d' : '#1565c0'}" stroke-width="${s(1.5)}"/>` +
        `<text x="${b.x + s(10)}" y="${b.y + s(24)}" font-size="${s(13)}" font-weight="600" fill="#222">${esc(head)}</text>` +
        `<text x="${b.x + s(10)}" y="${b.y + s(46)}" font-size="${s(12)}" fill="#555">${esc(sub)}</text>`
      );
    })
    .join('');
  const linesSvg = d.lines
    .map((l) => {
      if (l.points.length < 2) return '';
      if (!l.cross || full) return `<path d="${poly(l.points)}" fill="none" stroke="${l.cross ? '#c2410c' : '#455a64'}" stroke-width="${s(1.2)}"/>`;
      // At rest a cross-epic line is two labelled stubs: the piece inside each end's own row, clipped at the border.
      const [ra, rb] = [rowBox.get(input?.rowOf.get(l.from) ?? ''), rowBox.get(input?.rowOf.get(l.to) ?? '')];
      if (!ra || !rb) return '';
      const out = clipToBox(l.points, ra);
      const inn = clipToBox([...l.points].reverse(), rb);
      const [oe, ie] = [out[out.length - 1], inn[inn.length - 1]];
      const label = (p: Pt, t: string, below: boolean) => `<text x="${p.x + s(3)}" y="${p.y + (below ? s(12) : -s(4))}" font-size="${s(11)}" fill="#c2410c">${esc(t)}</text>`;
      return (
        `<path d="${poly(out)}" fill="none" stroke="#c2410c" stroke-width="${s(1.2)}" stroke-dasharray="${s(3)} ${s(2)}"/>` +
        `<path d="${poly(inn)}" fill="none" stroke="#c2410c" stroke-width="${s(1.2)}" stroke-dasharray="${s(3)} ${s(2)}"/>` +
        label(oe, `→ ${l.to}`, oe.y >= ra.y + ra.h - 1) +
        label(ie, `${l.from} →`, ie.y >= rb.y + rb.h - 1)
      );
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(d.width)}" height="${Math.ceil(d.height)}" viewBox="0 0 ${Math.ceil(d.width)} ${Math.ceil(d.height)}" font-family="Segoe UI, Arial, sans-serif"><rect width="100%" height="100%" fill="#fafafa"/>${rowsSvg}${linesSvg}${cardsSvg}</svg>`;
}

async function png(file: string, markup: string, width: number) {
  await sharp(Buffer.from(markup), { limitInputPixels: false }).resize({ width: Math.min(2000, Math.ceil(width)) }).png().toFile(file);
}

// ---------------------------------------------------------------------------------------------------------------

function table(rows: ReturnType<typeof metrics>[]): string {
  const cols = Object.keys(rows[0]) as (keyof (typeof rows)[number])[];
  return [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${cols.map((c) => r[c]).join(' | ')} |`)].join('\n');
}

async function main() {
  const shots = path.join(HERE, 'screenshots');
  fs.mkdirSync(shots, { recursive: true });
  const results: ReturnType<typeof metrics>[] = [];
  const cur = await current();
  results.push(metrics(cur));
  await png(path.join(shots, 'current.png'), svg(cur, undefined, true), cur.width);

  for (const mode of ['own', 'shared'] as Mode[]) {
    const input = prepare(mode);
    for (const run of [() => approachA(input, 'partition'), () => approachA(input, 'choice'), () => approachB(input, 'partition'), () => approachB(input, 'choice')]) {
      let d: Drawn;
      try {
        d = await run();
      } catch (err) {
        console.error(`${mode}: ${err}`);
        continue;
      }
      const m = metrics(d, input);
      results.push(m);
      if (d.name === 'a' || d.name === 'b') {
        await png(path.join(shots, `${d.name}-${mode}.png`), svg(d, input, false), d.width);
        await png(path.join(shots, `${d.name}-${mode}-full.png`), svg(d, input, true), d.width);
      }
    }
  }
  console.table(results);

  const readme = path.join(HERE, 'README.md');
  const md = fs.existsSync(readme) ? fs.readFileSync(readme, 'utf8') : '# Spike bw-uczr.17\n\n<!-- metrics:start -->\n<!-- metrics:end -->\n';
  const block = `<!-- metrics:start -->\n${table(results)}\n<!-- metrics:end -->`;
  fs.writeFileSync(readme, md.replace(/<!-- metrics:start -->[\s\S]*<!-- metrics:end -->/, block));
  console.log(`wrote ${readme} and ${shots}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
