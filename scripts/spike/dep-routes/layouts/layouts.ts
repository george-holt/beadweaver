// Spike bw-trds.7 (bundled and run by run.js): lays out every dep-route fixture four ways -- flat ELK with a 24px or
// a 72px gap between beads in a column, and the two epic-rows layouts (bw-uczr.18 own epic, bw-uczr.19 shared axis)
// -- routes the rows layouts three ways (their own layout points, today's split of depRouter in each epic plus the
// rows' own cross-epic router, depRouter over every line), runs the same rule checks on all eight, prints them and
// writes the eight side by side per fixture.
//
//   node scripts/spike/dep-routes/layouts/run.js [--only <fixture>] [--no-png] [--no-readme]
import * as fs from 'fs';
import * as path from 'path';
import ELK from 'elkjs/lib/elk.bundled.js';
import { BEAD_NODE_H, BEAD_NODE_W, BeadLayout, Box, LayoutEdge, RowAxis, layoutBeadRows, routeEpicEdges } from '../../../../src/views/dependencyLayout';
import { DEFAULT_ROUTER_OPTIONS, DepRoutes, Pt, RouterGraph, RouterNode, pieceSegments, routeDependencies } from '../../../../src/views/depRouter';
import { ROUTE_RULES, RouteRule, checkRoutes, drawnPaths, segmentBoxDistance } from '../../../../src/views/depRouteChecks';

interface Fixture extends RouterGraph {
  name: string;
  nodeWidth: number;
  nodeHeight: number;
  nodes: RouterNode[];
  edges: [string, string][];
}

/** One drawn line, whoever drew it: the router (`d` from its pieces) or a layout (`points` as an orthogonal polyline). */
interface Line {
  source?: string;
  target: string;
  /** The router's path kind, or `layout` for a layout's own points. */
  kind: 'branch' | 'stem' | 'rail' | 'layout';
  d: string;
  /** The orthogonal polyline (the router's before its corners are rounded). */
  points: Pt[];
  /** What is measured for clearance: the router's corners sampled, or the polyline's segments. */
  segments: [Pt, Pt][];
  head: number;
  tip: Pt;
  /** The arrowhead's direction, a unit vector. */
  dir: Pt;
  /** Every bead at either end of a dependency this line carries (a shared stem carries several). */
  ends: string[];
}

/** A variant's drawing: boxes (top-left), epic rows, lines, and the measures the router reports. */
interface Scene {
  boxes: Box[];
  groups: Box[];
  lines: Line[];
  junctions: Pt[];
  /** Router runs the scene is made of, with the graph each routed (for checkRoutes). */
  routed: { graph: RouterGraph; routes: DepRoutes }[];
  /** Per edge, whether some line draws it. */
  covered: boolean[];
  stretch: number;
  error?: string;
  /** Router in each epic only: epics with a fan-in it routed without shared stems, and epics it left to the layout's
   * points (bw-trds.3's routeEpicEdges does both rather than move a card). */
  unbundled?: string[];
  declined?: string[];
}

interface Measures {
  violations: { rule: RouteRule; message: string }[];
  counts: Record<RouteRule, number>;
  crossings: number;
  /** Lines that pass through an epic row that is neither end's, which bw-uczr.20's margin channels exist to avoid. */
  throughRows: number;
  lineLength: number;
  width: number;
  height: number;
  routerLines: number;
  layoutLines: number;
}

const ROOT = process.cwd();
const HERE = path.join(ROOT, 'scripts', 'spike', 'dep-routes', 'layouts');
const FIXTURES = path.join(ROOT, 'src', 'test', 'fixtures', 'edges');
const O = DEFAULT_ROUTER_OPTIONS;
const W = BEAD_NODE_W;
const H = BEAD_NODE_H;
const LAYER_GAP = 72;
const OTHER = 'Other';

const VARIANTS = [
  { key: 'elk24', title: 'ELK gap 24 · router', layout: 'elk', gap: 24 },
  { key: 'elk72', title: 'ELK gap 72 · router', layout: 'elk', gap: 72 },
  { key: 'own-points', title: 'Rows, own epic · layout points', layout: 'own', router: 'none' },
  { key: 'own-epic', title: 'Rows, own epic · router in each epic (today)', layout: 'own', router: 'epic' },
  { key: 'own-all', title: 'Rows, own epic · router over every line', layout: 'own', router: 'all' },
  { key: 'shared-points', title: 'Rows, shared axis · layout points', layout: 'shared', router: 'none' },
  { key: 'shared-epic', title: 'Rows, shared axis · router in each epic (today)', layout: 'shared', router: 'epic' },
  { key: 'shared-all', title: 'Rows, shared axis · router over every line', layout: 'shared', router: 'all' },
] as const;
type Variant = (typeof VARIANTS)[number];

const COLOR = {
  page: '#181818',
  text: '#cccccc',
  muted: '#9d9d9d',
  canvas: '#0f0f0f',
  row: '#161b22',
  rowStroke: '#2d333b',
  box: '#1e1e1e',
  boxStroke: '#5a5a5a',
  label: '#e0e0e0',
  line: '#4fc1ff',
  shared: '#9cdcfe',
  layout: '#d7a1e8',
  junction: '#ffffff',
  pass: '#89d185',
  fail: '#f48771',
};
const PAD = 24;
const TITLE = 28;

const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (n: number) => (Number.isFinite(n) ? n.toFixed(1) : 'n/a');
const stretchOf = (s: Scene) => (s.error ? 'threw' : s.stretch.toFixed(2));

function parseArgs(argv: string[]) {
  const args = { only: undefined as string | undefined, png: true, readme: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') args.only = argv[++i];
    else if (a === '--no-png') args.png = false;
    else if (a === '--no-readme') args.readme = false;
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

function loadFixtures(): Fixture[] {
  return fs
    .readdirSync(FIXTURES)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(FIXTURES, f), 'utf8')));
}

/**
 * Each bead's epic, from its id, since the fixtures carry no epic: `bw-hs8.3` is in `bw-hs8`; a bare id that is
 * some other bead's parent (`bw-zywh`) is in its own epic; any other bare id is in Other, as in the view.
 */
function epicsOf(f: Fixture): { groups: string[]; epicOf: Map<string, string> } {
  const ids = f.nodes.map((n) => n.id);
  const epicOf = new Map<string, string>();
  for (const id of ids) {
    const dot = id.indexOf('.');
    if (dot > 0) epicOf.set(id, id.slice(0, dot));
    else epicOf.set(id, ids.some((o) => o.startsWith(`${id}.`)) ? id : OTHER);
  }
  const groups = [...new Set(ids.map((id) => epicOf.get(id)!))].sort((a, b) => Number(a === OTHER) - Number(b === OTHER));
  return { groups, epicOf };
}

/** The fixture's beads re-placed by flat ELK layered (network simplex), as dep-gallery.js's placeFixture does. */
async function placeElk(f: Fixture, gap: number): Promise<RouterNode[]> {
  const g = await new ELK().layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.spacing.nodeNode': String(gap),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYER_GAP),
      'elk.padding': '[top=20,left=20,bottom=20,right=20]',
    },
    children: f.nodes.map((n) => ({ id: n.id, width: W, height: H })),
    edges: f.edges.map(([from, to], i) => ({ id: `e${i}`, sources: [from], targets: [to] })),
  });
  const at = new Map((g.children ?? []).map((c) => [c.id, c]));
  return f.nodes.map((n) => ({ id: n.id, x: Math.round(at.get(n.id)!.x! + W / 2), y: Math.round(at.get(n.id)!.y! + H / 2) }));
}

const centre = (b: Box): RouterNode => ({ id: b.id, x: b.x + b.w / 2, y: b.y + b.h / 2 });
const boxAt = (n: RouterNode): Box => ({ id: n.id, x: n.x - W / 2, y: n.y - H / 2, w: W, h: H });
const toRect = (b: Box) => ({ left: b.x, right: b.x + b.w, top: b.y, bottom: b.y + b.h });

function unit(a: Pt, b: Pt): Pt {
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
}

function routerLines(graph: RouterGraph, routes: DepRoutes): Line[] {
  return drawnPaths(routes).map((p) => ({
    ends: [...new Set(p.members.flatMap((m) => graph.edges[m]))],
    source: p.source,
    target: p.target,
    kind: p.kind,
    d: p.d,
    points: p.points,
    segments: p.pieces.flatMap(pieceSegments),
    head: p.head,
    tip: p.tip,
    dir: { x: 1, y: 0 },
  }));
}

function layoutLine(source: string, target: string, points: Pt[]): Line {
  const segments: [Pt, Pt][] = points.slice(1).map((q, k) => [points[k], q]);
  const last = points[points.length - 1];
  return {
    ends: [source, target],
    source,
    target,
    kind: 'layout',
    d: points.map((q, k) => `${k ? 'L' : 'M'}${q.x},${q.y}`).join(''),
    points,
    segments,
    head: O.head,
    tip: last,
    dir: points.length > 1 ? unit(points[points.length - 2], last) : { x: 1, y: 0 },
  };
}

/** The whole graph through depRouter; a throw is the scene's error (every line then unrepresented). */
function routeAll(f: Fixture, nodes: RouterNode[], groups: Box[] = []): Scene {
  const graph: RouterGraph = { nodes, edges: f.edges };
  try {
    const routes = routeDependencies(graph, { nodeWidth: W, nodeHeight: H });
    return {
      boxes: routes.nodes.map(boxAt),
      groups: groups.map((g) => ({ ...g, x: g.x * routes.stretch, w: g.w * routes.stretch })),
      lines: routerLines(graph, routes),
      junctions: routes.junctions,
      routed: [{ graph, routes }],
      covered: f.edges.map(() => true),
      stretch: routes.stretch,
    };
  } catch (e) {
    return { boxes: nodes.map(boxAt), groups, lines: [], junctions: [], routed: [], covered: f.edges.map(() => false), stretch: 1, error: String((e as Error).message ?? e) };
  }
}

async function scene(f: Fixture, v: Variant): Promise<Scene> {
  if (v.layout === 'elk') return routeAll(f, await placeElk(f, v.gap));
  const { groups, epicOf } = epicsOf(f);
  const edges: LayoutEdge[] = f.edges.map(([from, to]) => ({ from, to }));
  const l: BeadLayout<LayoutEdge> = await layoutBeadRows(
    groups.map((id) => ({ id, title: id })),
    f.nodes.map((n) => ({ id: n.id, epic: epicOf.get(n.id)! })),
    edges,
    v.layout as RowAxis,
  );
  if (v.router === 'all') return routeAll(f, l.nodes.map(centre), l.groups);

  const lines: Line[] = [];
  const junctions: Pt[] = [];
  const routed: Scene['routed'] = [];
  const covered = f.edges.map(() => false);
  const unbundled: string[] = [];
  const declined = new Set<string>();
  if (v.router === 'epic') {
    for (const e of f.edges) if (epicOf.get(e[0]) === epicOf.get(e[1])) declined.add(epicOf.get(e[0])!);
    for (const r of routeEpicEdges(l.nodes, l.edges, (id) => epicOf.get(id))) {
      declined.delete(r.group);
      const fanIn = new Set(r.edges.map((i) => edges[i].to)).size < r.edges.length;
      if (fanIn && r.routes.bundleCount === 0) unbundled.push(r.group);
      // The graph routeEpicEdges routed, rebuilt the same way, so checkRoutes can read its routes back.
      const graph: RouterGraph = {
        nodes: l.nodes.filter((n) => epicOf.get(n.id) === r.group).map(centre),
        edges: r.edges.map((i): [string, string] => [edges[i].from, edges[i].to]),
      };
      routed.push({ graph, routes: r.routes });
      lines.push(...routerLines(graph, r.routes));
      junctions.push(...r.routes.junctions);
      for (const i of r.edges) covered[i] = true;
    }
  }
  l.edges.forEach((e, i) => {
    if (covered[i] || e.points.length < 2) return;
    lines.push(layoutLine(e.from, e.to, e.points));
    covered[i] = true;
  });
  return { boxes: l.nodes, groups: l.groups, lines, junctions, routed, covered, stretch: 1, ...(v.router === 'epic' ? { unbundled, declined: [...declined] } : {}) };
}

/**
 * The bw-trds.1 rules on any scene: checkRoutes for what the router drew (represented, approach, rail-spacing), the
 * same rules restated for a layout's own polyline, and arrowhead and clearance over the whole drawing, since a
 * line from one router run can pass another run's boxes or add a second arrowhead to its destination.
 */
function measure(f: Fixture, s: Scene): Measures {
  const violations: Measures['violations'] = [];
  const fail = (rule: RouteRule, message: string) => violations.push({ rule, message });
  if (s.error) fail('represented', `the router threw: ${s.error}`);
  f.edges.forEach(([a, b], i) => {
    if (!s.covered[i]) fail('represented', `${a} -> ${b}: no drawn line`);
  });
  for (const { graph, routes } of s.routed)
    for (const v of checkRoutes(graph, routes, { nodeWidth: W, nodeHeight: H }).violations) if (v.rule !== 'arrowhead' && v.rule !== 'clearance') violations.push(v);

  const boxOf = new Map(s.boxes.map((b) => [b.id, toRect(b)]));
  for (const line of s.lines.filter((x) => x.kind === 'layout')) {
    const name = `${line.source} -> ${line.target}`;
    const [a, b] = [boxOf.get(line.source!)!, boxOf.get(line.target)!];
    const first = line.points[0];
    const last = line.tip;
    const onEdge = (p: Pt, r: typeof a) => segmentBoxDistance(p, p, { left: r.left - 1.5, right: r.right + 1.5, top: r.top - 1.5, bottom: r.bottom + 1.5 }) === 0;
    if (!onEdge(first, a)) fail('represented', `${name}: does not start at its source`);
    if (!onEdge(last, b)) fail('represented', `${name}: does not end at its target`);
    const prev = line.points[line.points.length - 2];
    const shaft = last.x - prev.x - line.head;
    if (Math.abs(prev.y - last.y) > 1e-6 || last.x <= prev.x) fail('approach', `${name}: the arrowhead is not on a horizontal run into the target's left side`);
    else if (shaft < O.approach) fail('approach', `${name}: shaft ${shaft.toFixed(2)} < ${O.approach}`);
  }

  const heads = new Map<string, number>();
  for (const line of s.lines) if (line.head > 0) heads.set(line.target, (heads.get(line.target) ?? 0) + 1);
  for (const target of new Set(f.edges.map(([, t]) => t))) {
    const n = heads.get(target) ?? 0;
    if (n !== 1) fail('arrowhead', `${target}: ${n} arrowheads`);
  }

  for (const line of s.lines) {
    let worst: { id: string; d: number } | undefined;
    for (const [id, r] of boxOf) {
      if (id === line.source || id === line.target) continue;
      for (const [p, q] of line.segments) {
        const d = segmentBoxDistance(p, q, r);
        if (d < O.clearance - 1e-6 && (!worst || d < worst.d)) worst = { id, d };
      }
    }
    if (worst) fail('clearance', `${line.source ?? line.kind} -> ${line.target}${line.kind === 'layout' ? ' (layout points)' : ''}: ${worst.d.toFixed(2)} from ${worst.id}`);
  }

  const { epicOf } = epicsOf(f);
  const throughRows = s.lines.filter((line) => {
    const own = new Set(line.ends.map((id) => epicOf.get(id)));
    return s.groups.some((g) => !own.has(g.id) && line.segments.some(([p, q]) => segmentBoxDistance(p, q, toRect(g)) === 0));
  }).length;

  const counts = Object.fromEntries(ROUTE_RULES.map((rule) => [rule, violations.filter((v) => v.rule === rule).length])) as Record<RouteRule, number>;
  const bounds = drawingBounds(s);
  return {
    violations,
    counts,
    crossings: crossings(s.lines),
    throughRows,
    lineLength: Math.round(s.lines.reduce((sum, line) => sum + line.points.slice(1).reduce((t, q, k) => t + Math.hypot(q.x - line.points[k].x, q.y - line.points[k].y), 0), 0)),
    width: Math.ceil(bounds.right - bounds.left),
    height: Math.ceil(bounds.bottom - bounds.top),
    routerLines: s.lines.filter((x) => x.kind !== 'layout').length,
    layoutLines: s.lines.filter((x) => x.kind === 'layout').length,
  };
}

/** Where two different lines' orthogonal polylines cross (a horizontal through a vertical, ends excluded), counting
 * only lines with no bead in common: a fan-in's branches meeting their own rail is a junction, not a crossing. */
function crossings(lines: readonly Line[]): number {
  const runs = lines.map((line) => {
    const hs: [number, number, number][] = [];
    const vs: [number, number, number][] = [];
    line.points.slice(1).forEach((q, k) => {
      const p = line.points[k];
      if (Math.abs(p.y - q.y) < 1e-6 && p.x !== q.x) hs.push([p.y, Math.min(p.x, q.x), Math.max(p.x, q.x)]);
      else if (Math.abs(p.x - q.x) < 1e-6 && p.y !== q.y) vs.push([p.x, Math.min(p.y, q.y), Math.max(p.y, q.y)]);
    });
    return { hs, vs };
  });
  const related = (a: Line, b: Line) => a.target === b.target || (a.source !== undefined && (a.source === b.source || a.source === b.target)) || (b.source !== undefined && b.source === a.target);
  let n = 0;
  for (let i = 0; i < lines.length; i++)
    for (let j = 0; j < lines.length; j++) {
      if (i === j || related(lines[i], lines[j])) continue;
      for (const [y, x0, x1] of runs[i].hs) for (const [x, y0, y1] of runs[j].vs) if (x > x0 + 1 && x < x1 - 1 && y > y0 + 1 && y < y1 - 1) n++;
    }
  return n;
}

function drawingBounds(s: Scene) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  const take = (x: number, y: number) => ([left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)]);
  for (const b of [...s.boxes, ...s.groups]) {
    take(b.x, b.y);
    take(b.x + b.w, b.y + b.h);
  }
  for (const line of s.lines) for (const q of line.segments.flat()) take(q.x, q.y);
  return { left, top, right, bottom };
}

function fit(id: string, width: number): string {
  const max = Math.max(3, Math.floor((width - 12) / 6.2));
  return id.length <= max ? id : `${id.slice(0, max - 1)}…`;
}

/** The scene at actual size (1 graph unit = 1px), under its title; `at` places it inside a larger SVG. */
function svgOf(title: string, s: Scene, at?: Pt): { svg: string; width: number; height: number } {
  const b = drawingBounds(s);
  const [left, top] = [b.left - PAD, b.top - PAD - TITLE];
  const width = Math.ceil(b.right - b.left + 2 * PAD);
  const height = Math.ceil(b.bottom - b.top + 2 * PAD + TITLE);
  const rows = s.groups.map(
    (g) =>
      `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="6" fill="${COLOR.row}" stroke="${COLOR.rowStroke}"/>` +
      `<text x="${g.x + 8}" y="${g.y + 22}" font-family="Segoe UI, sans-serif" font-size="12" fill="${COLOR.muted}">${esc(g.id)}</text>`,
  );
  const boxes = s.boxes.map(
    (n) =>
      `<g><title>${esc(n.id)}</title><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="4" fill="${COLOR.box}" stroke="${COLOR.boxStroke}"/>` +
      `<text x="${n.x + n.w / 2}" y="${n.y + n.h / 2 + 4}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="11" fill="${COLOR.label}">${esc(fit(n.id, n.w))}</text></g>`,
  );
  const colorOf = (line: Line) => (line.kind === 'layout' ? COLOR.layout : line.kind === 'branch' ? COLOR.line : COLOR.shared);
  const lines = s.lines.map((line) => `<path d="${line.d}" fill="none" stroke="${colorOf(line)}" stroke-width="1.5" stroke-linejoin="round"><title>${esc(`${line.source ?? line.kind} -> ${line.target}`)}</title></path>`);
  const heads = s.lines
    .filter((line) => line.head > 0)
    .map((line) => {
      const { tip: t, dir: u, head: h } = line;
      const [bx, by] = [t.x - u.x * h, t.y - u.y * h];
      return `<path d="M${t.x},${t.y}L${bx - (u.y * h) / 2},${by + (u.x * h) / 2}L${bx + (u.y * h) / 2},${by - (u.x * h) / 2}Z" fill="${colorOf(line)}"/>`;
    });
  const dots = s.junctions.map((j) => `<circle cx="${j.x}" cy="${j.y}" r="2.5" fill="${COLOR.junction}"/>`);
  const label = `<text x="${left + 8}" y="${top + 19}" font-family="Segoe UI, sans-serif" font-size="13" font-weight="600" fill="${COLOR.text}">${esc(title)}</text>`;
  const place = at ? ` x="${at.x}" y="${at.y}"` : '';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg"${place} width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}">` +
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="${COLOR.canvas}"/>${label}` +
    `${rows.join('')}${boxes.join('')}${lines.join('')}${heads.join('')}${dots.join('')}</svg>`;
  return { svg, width, height };
}

/** The eight drawings in one SVG: the two ELK variants, then one line per rows layout. */
function composite(results: { variant: Variant; scene: Scene }[]): { svg: string; width: number; height: number } {
  const lines = [results.filter((r) => r.variant.layout === 'elk'), results.filter((r) => r.variant.layout === 'own'), results.filter((r) => r.variant.layout === 'shared')];
  const GAP = 16;
  const parts: string[] = [];
  let [y, width] = [0, 0];
  for (const line of lines) {
    let [x, h] = [0, 0];
    for (const r of line) {
      const d = svgOf(r.variant.title, r.scene, { x, y });
      parts.push(d.svg);
      x += d.width + GAP;
      h = Math.max(h, d.height);
    }
    width = Math.max(width, x - GAP);
    y += h + GAP;
  }
  const height = y - GAP;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${COLOR.page}"/>${parts.join('')}</svg>`, width, height };
}

function page(title: string, subtitle: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { margin: 0; padding: 24px; background: ${COLOR.page}; color: ${COLOR.text}; font: 13px/1.5 "Segoe UI", sans-serif; }
  h1 { font-size: 18px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 32px 0 8px; } h3 { font-size: 13px; margin: 0 0 6px; }
  .sub { color: ${COLOR.muted}; margin: 0 0 16px; }
  .layout-line { display: flex; gap: 16px; align-items: flex-start; overflow-x: auto; margin: 0 0 24px; }
  .panel { flex: none; } .panel svg { display: block; }
  table { border-collapse: collapse; margin: 0 0 16px; } th, td { text-align: left; padding: 3px 12px 3px 0; border-bottom: 1px solid #333; vertical-align: top; }
  th { color: ${COLOR.muted}; font-weight: 600; }
  .pass { color: ${COLOR.pass}; } .fail { color: ${COLOR.fail}; }
  details { max-width: 900px; } summary { cursor: pointer; } .violations { color: ${COLOR.fail}; margin: 4px 0 0; }
  .key span { display: inline-block; width: 18px; height: 3px; vertical-align: middle; margin: 0 4px 0 12px; }
  a { color: ${COLOR.line}; }
</style></head><body>
<h1>${esc(title)}</h1><p class="sub">${esc(subtitle)}</p>
<p class="key">Lines:<span style="background:${COLOR.line}"></span>router, one line<span style="background:${COLOR.shared}"></span>router, shared stem or rail<span style="background:${COLOR.layout}"></span>the layout's own points (ELK in a row, or the rows' cross-epic router)</p>
${body}
</body></html>
`;
}

const RULE_HEAD = ROUTE_RULES.map((rule) => `<th>${rule}</th>`).join('');
function ruleCells(m: Measures): string {
  return ROUTE_RULES.map((rule) => `<td class="${m.counts[rule] ? 'fail' : 'pass'}">${m.counts[rule]}</td>`).join('');
}

interface FixtureResult {
  fixture: Fixture;
  results: { variant: Variant; scene: Scene; measures: Measures }[];
}

function fixturePage(r: FixtureResult): string {
  const table =
    `<table><thead><tr><th>variant</th>${RULE_HEAD}<th>crossings</th><th>through another row</th><th>line px</th><th>canvas</th><th>router / layout lines</th><th>stretch</th></tr></thead><tbody>` +
    r.results
      .map(
        ({ variant, scene: s, measures: m }) =>
          `<tr><td><a href="#${variant.key}">${esc(variant.title)}</a></td>${ruleCells(m)}<td>${m.crossings}</td><td class="${m.throughRows ? 'fail' : ''}">${m.throughRows}</td><td>${m.lineLength}</td><td>${m.width} × ${m.height}</td>` +
          `<td>${m.routerLines} / ${m.layoutLines}</td><td>${stretchOf(s)}</td></tr>`,
      )
      .join('') +
    '</tbody></table>';
  const lineOf = (layout: string) =>
    `<div class="layout-line">${r.results
      .filter((x) => x.variant.layout === layout)
      .map(({ variant, scene: s, measures: m }) => {
        const list = m.violations.length
          ? `<details><summary class="fail">${m.violations.length} rule failure(s)</summary><ul class="violations">${m.violations.map((v) => `<li><b>${v.rule}</b> ${esc(v.message)}</li>`).join('')}</ul></details>`
          : '<p class="pass">every rule passes</p>';
        return `<div class="panel" id="${variant.key}">${svgOf(variant.title, s).svg}${list}</div>`;
      })
      .join('')}</div>`;
  const body = `${table}<h2>Flat ELK (columns)</h2>${lineOf('elk')}<h2>Rows, own epic</h2>${lineOf('own')}<h2>Rows, shared axis</h2>${lineOf('shared')}<p><a href="index.html">all fixtures</a></p>`;
  return page(r.fixture.name, `${r.fixture.nodes.length} beads, ${r.fixture.edges.length} dependencies, ${epicsOf(r.fixture).groups.length} epic row(s) · drawn at actual size`, body);
}

function totals(all: FixtureResult[]) {
  return VARIANTS.map((variant) => {
    const ms = all.map((r) => r.results.find((x) => x.variant.key === variant.key)!);
    const counts = Object.fromEntries(ROUTE_RULES.map((rule) => [rule, ms.reduce((t, x) => t + x.measures.counts[rule], 0)])) as Record<RouteRule, number>;
    return {
      variant,
      counts,
      failures: ms.reduce((t, x) => t + x.measures.violations.length, 0),
      clean: ms.filter((x) => x.measures.violations.length === 0).length,
      crossings: ms.reduce((t, x) => t + x.measures.crossings, 0),
      throughRows: ms.reduce((t, x) => t + x.measures.throughRows, 0),
      area: ms.reduce((t, x) => t + (x.measures.width * x.measures.height) / 1e6, 0),
      threw: ms.filter((x) => x.scene.error).length,
      stretched: ms.filter((x) => !x.scene.error && x.scene.stretch > 1).length,
    };
  });
}

function metricsMarkdown(all: FixtureResult[]): string {
  const head = `| variant | ${ROUTE_RULES.join(' | ')} | fixtures clean | crossings | through another row | canvas (Mpx²) | router threw | cards moved |`;
  const sep = `|---|${ROUTE_RULES.map(() => '---').join('|')}|---|---|---|---|---|---|`;
  const rows = totals(all).map(
    (t) =>
      `| ${t.variant.title} | ${ROUTE_RULES.map((rule) => t.counts[rule]).join(' | ')} | ${t.clean} / ${all.length} | ${t.crossings} | ${t.throughRows} | ${t.area.toFixed(2)} | ${t.threw} | ${t.stretched} |`,
  );
  const perHead = `| fixture | variant | failures | crossings | through another row | canvas | stretch |`;
  const perRows = all.flatMap((r) =>
    r.results.map(({ variant, scene: s, measures: m }) => `| ${r.fixture.name} | ${variant.key} | ${m.violations.length} | ${m.crossings} | ${m.throughRows} | ${m.width} × ${m.height} | ${stretchOf(s)} |`),
  );
  return [head, sep, ...rows, '', perHead, '|---|---|---|---|---|---|---|', ...perRows].join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fixtures = loadFixtures().filter((f) => !args.only || f.name === args.only);
  if (fixtures.length === 0) throw new Error(`no fixture named ${args.only}`);
  const pages = path.join(HERE, 'pages');
  const shots = path.join(HERE, 'screenshots');
  fs.mkdirSync(pages, { recursive: true });
  fs.mkdirSync(shots, { recursive: true });

  const all: FixtureResult[] = [];
  for (const fixture of fixtures) {
    const results: FixtureResult['results'] = [];
    for (const variant of VARIANTS) {
      const s = await scene(fixture, variant);
      results.push({ variant, scene: s, measures: measure(fixture, s) });
    }
    const r = { fixture, results };
    all.push(r);
    fs.writeFileSync(path.join(pages, `${fixture.name}.html`), fixturePage(r));
    if (args.png) {
      const c = composite(results);
      // Half size: a composite of eight drawings; the pages hold each at actual size.
      await require('sharp')(Buffer.from(c.svg), { limitInputPixels: false }).resize(Math.ceil(c.width / 2)).png().toFile(path.join(shots, `${fixture.name}.png`));
    }
    console.log(`${fixture.name} (${fixture.nodes.length} beads, ${fixture.edges.length} dependencies, ${epicsOf(fixture).groups.length} epic rows):`);
    for (const { variant, scene: s, measures: m } of results) {
      const counts = ROUTE_RULES.map((rule) => `${rule} ${m.counts[rule]}`).join(', ');
      console.log(
        `  ${variant.key.padEnd(13)} ${m.violations.length === 0 ? 'PASS' : 'FAIL'} ${m.violations.length} failure(s) [${counts}]; ${m.crossings} crossing(s); ${m.throughRows} through another row; canvas ${m.width}x${m.height}; stretch ${stretchOf(s)}`,
      );
      if (s.declined) console.log(`      router in each epic: unbundled ${s.unbundled!.join(', ') || 'none'}; left to layout points ${s.declined.join(', ') || 'none'}`);
      for (const v of m.violations) console.log(`      ${v.rule}: ${v.message}`);
    }
  }

  const summary =
    `<table><thead><tr><th>variant</th>${RULE_HEAD}<th>fixtures clean</th><th>crossings</th><th>through another row</th><th>canvas (Mpx²)</th><th>router threw</th><th>cards moved</th></tr></thead><tbody>` +
    totals(all)
      .map(
        (t) =>
          `<tr><td>${esc(t.variant.title)}</td>${ROUTE_RULES.map((rule) => `<td class="${t.counts[rule] ? 'fail' : 'pass'}">${t.counts[rule]}</td>`).join('')}` +
          `<td>${t.clean} / ${all.length}</td><td>${t.crossings}</td><td class="${t.throughRows ? 'fail' : ''}">${t.throughRows}</td><td>${t.area.toFixed(2)}</td><td>${t.threw}</td><td>${t.stretched}</td></tr>`,
      )
      .join('') +
    '</tbody></table>';
  const perFixture =
    `<table><thead><tr><th>fixture</th>${VARIANTS.map((v) => `<th>${esc(v.key)}</th>`).join('')}</tr></thead><tbody>` +
    all
      .map(
        (r) =>
          `<tr><td><a href="${esc(r.fixture.name)}.html">${esc(r.fixture.name)}</a></td>` +
          r.results.map(({ measures: m }) => `<td class="${m.violations.length ? 'fail' : 'pass'}">${m.violations.length}</td>`).join('') +
          '</tr>',
      )
      .join('') +
    '</tbody></table>';
  fs.writeFileSync(
    path.join(pages, 'index.html'),
    page('Layouts × router (bw-trds.7)', `${all.length} fixtures, eight variants each; open a fixture for its drawings side by side at actual size`, `${summary}<h2>Rule failures per fixture</h2>${perFixture}`),
  );

  if (args.readme && !args.only) {
    const readme = path.join(HERE, 'README.md');
    const text = fs.readFileSync(readme, 'utf8');
    const next = text.replace(/<!-- metrics:start -->[\s\S]*<!-- metrics:end -->/, `<!-- metrics:start -->\n${metricsMarkdown(all)}\n<!-- metrics:end -->`);
    if (next !== text) fs.writeFileSync(readme, next);
  }
  console.log(`wrote ${all.length} page(s) and index.html to ${path.relative(ROOT, pages)}${args.png ? `, ${all.length} PNG(s) to ${path.relative(ROOT, shots)}` : ''}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
