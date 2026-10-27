// Spike bw-trds.8 (bundled and run by run.js): draws every dep-route fixture's routed lines three ways at their
// crossings -- (a) arc jumps, today's design (depGraphJumps.ts) carried onto the router's rounded geometry, (b) the
// prototype's mask gaps (the router's own `crossings.gaps`), (c) no marker -- and counts, per variant, the crossings
// it draws on shared stems and rails and within JUMP_R of an arrowhead shaft or a junction dot. Writes the three side
// by side per fixture, drawn the way the dep-route gallery (scripts/edges/dep-gallery.js) draws them, and close-ups
// of the crossings nearest an arrowhead or junction dot. Exits 1 only if the router's crossings and this spike's
// disagree (every gap the router cuts must be one of the crossings counted here).
//
//   node scripts/spike/dep-routes/crossings/run.js [--only <fixture>] [--no-png] [--no-readme]
import * as fs from 'fs';
import * as path from 'path';
import { DepRoutes, Pt, RoutedPath, RouterGraph, RouterNode, pieceSegments, routeDependencies } from '../../../../src/views/depRouter';
import { checkRoutes, drawnPaths } from '../../../../src/views/depRouteChecks';
import { JUMP_R } from '../../../../src/views/depGraphJumps';

interface Fixture extends RouterGraph {
  name: string;
  nodeWidth: number;
  nodeHeight: number;
  nodes: RouterNode[];
}

/** One place two drawn paths of different destinations cross; `i < j` index `drawnPaths`, `pi`/`pj` their pieces. */
interface Crossing extends Pt {
  i: number;
  j: number;
  pi: number;
  pj: number;
}

/** An arc on a horizontal straight piece of one path, spanning `lo`..`hi` at y = `line`, bowing up. */
interface Arc {
  path: number;
  piece: number;
  line: number;
  lo: number;
  hi: number;
  covers: Crossing[];
}

/** A mask gap: a disc of {@link GAP_R} cut out of one path. */
interface Gap extends Pt {
  path: number;
  covers: Crossing[];
}

type VariantKey = 'a' | 'b' | 'c';

interface Result {
  variant: VariantKey;
  arcs: Arc[];
  gaps: Gap[];
  /** Crossings drawn with no marker at all. */
  plain: Crossing[];
  counts: Counts;
}

interface Counts {
  crossings: number;
  marked: number;
  plain: number;
  /** Crossings whose marker cuts or bumps a shared stem or rail. */
  markedOnShared: number;
  /** Unmarked crossings where a stem or rail is one of the two lines. */
  plainOnShared: number;
  /** Crossings whose marker comes within JUMP_R of an arrowhead (its shaft or head) or a junction dot. */
  markedNear: number;
  /** Unmarked crossings within JUMP_R of an arrowhead or a junction dot. */
  plainNear: number;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const ROOT = process.cwd();
const HERE = path.join(ROOT, 'scripts', 'spike', 'dep-routes', 'crossings');
const FIXTURES = path.join(ROOT, 'src', 'test', 'fixtures', 'edges');
const EPS = 1e-6;
/** The prototype's gap: a disc of radius 4 masked out of the line underneath. */
const GAP_R = 4;
/** The dep-route gallery's junction dot. */
const DOT_R = 2.5;

const VARIANTS: { key: VariantKey; title: string; short: string }[] = [
  { key: 'a', title: "(a) arc jumps, today's design on the router's geometry", short: '(a) arc jumps' },
  { key: 'b', title: "(b) mask gaps, the prototype's", short: '(b) mask gaps' },
  { key: 'c', title: '(c) no marker', short: '(c) no marker' },
];

const COLOR = {
  page: '#181818',
  text: '#cccccc',
  muted: '#9d9d9d',
  canvas: '#0f0f0f',
  box: '#1e1e1e',
  boxStroke: '#5a5a5a',
  label: '#e0e0e0',
  line: '#4fc1ff',
  shared: '#9cdcfe',
  junction: '#ffffff',
  pass: '#89d185',
  fail: '#f48771',
  focus: '#f0a000',
};
const PAD = 24;
const TITLE = 28;
/** A close-up: this many graph px around the crossing, drawn this many times larger. */
const CLOSE_W = 96;
const CLOSE_H = 64;
const CLOSE_SCALE = 4;
const CLOSE_PER_FIXTURE = 4;

const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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

const isShared = (p: RoutedPath) => p.kind !== 'branch';

/**
 * Every crossing between drawn paths of different destinations, found the way the router's `crossingGaps` finds
 * them (curves flattened by `pieceSegments`, near-parallel touches skipped) but without its protected places, so a
 * crossing the router leaves unmarked is still counted. Repeats of one crossing within 3px are dropped.
 */
function allCrossings(paths: readonly RoutedPath[]): Crossing[] {
  const records = paths.map((p) =>
    p.pieces
      .flatMap((piece, k) => pieceSegments(piece).map(([a, b]) => ({ a, b, piece: k })))
      .map((s) => ({ ...s, dx: s.b.x - s.a.x, dy: s.b.y - s.a.y, length: Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y), left: Math.min(s.a.x, s.b.x), right: Math.max(s.a.x, s.b.x), top: Math.min(s.a.y, s.b.y), bottom: Math.max(s.a.y, s.b.y) }))
      .filter((s) => s.length > EPS),
  );
  const out: Crossing[] = [];
  for (let i = 0; i < paths.length; i++)
    for (let j = i + 1; j < paths.length; j++) {
      if (paths[i].target === paths[j].target) continue;
      for (const s of records[i])
        for (const t of records[j]) {
          if (s.right < t.left || t.right < s.left || s.bottom < t.top || t.bottom < s.top) continue;
          const det = s.dx * t.dy - s.dy * t.dx;
          if (Math.abs(det) < 0.45 * s.length * t.length) continue;
          const dx = t.a.x - s.a.x;
          const dy = t.a.y - s.a.y;
          const along = (dx * t.dy - dy * t.dx) / det;
          const across = (dx * s.dy - dy * s.dx) / det;
          if (along < -1e-7 || along > 1 + 1e-7 || across < -1e-7 || across > 1 + 1e-7) continue;
          const point = { x: s.a.x + along * s.dx, y: s.a.y + along * s.dy };
          if (out.some((c) => c.i === i && c.j === j && Math.hypot(c.x - point.x, c.y - point.y) < 3)) continue;
          out.push({ i, j, pi: s.piece, pj: t.piece, ...point });
        }
    }
  return out;
}

/**
 * (a) Today's arc-jump rule (depGraphJumps.ts over edgeJumps.ts's computeJumps), carried onto the router's pieces:
 * a crossing bumps the horizontal straight piece it lies on, if it is at least JUMP_R from either end of that piece
 * (on the rounded geometry a piece ends where its corner's curve starts, the analogue of "a bend of its own");
 * otherwise it is left plain, never handed to the other line. Crossings on one piece closer than 2*JUMP_R merge
 * into one wider arc. No suppression near arrowheads or junction dots: the view has none for routed lines, and
 * this spike measures what that costs.
 */
function arcJumps(paths: readonly RoutedPath[], crossings: readonly Crossing[]): { arcs: Arc[]; plain: Crossing[] } {
  const marks = new Map<string, { path: number; piece: number; line: number; at: Crossing[] }>();
  const plain: Crossing[] = [];
  for (const c of crossings) {
    const host = [
      [c.i, c.pi],
      [c.j, c.pj],
    ].find(([p, k]) => {
      const piece = paths[p].pieces[k];
      if (piece.kind !== 'L' || Math.abs(piece.a.y - piece.b.y) > EPS || Math.abs(piece.a.x - piece.b.x) < EPS) return false;
      return Math.min(Math.abs(c.x - piece.a.x), Math.abs(c.x - piece.b.x)) >= JUMP_R;
    });
    if (!host) {
      plain.push(c);
      continue;
    }
    const [p, k] = host;
    const id = `${p}:${k}`;
    const m = marks.get(id) ?? { path: p, piece: k, line: paths[p].pieces[k].a.y, at: [] };
    m.at.push(c);
    marks.set(id, m);
  }
  const arcs: Arc[] = [];
  for (const m of marks.values()) {
    const at = [...m.at].sort((u, v) => u.x - v.x);
    let run: Crossing[] = [at[0]];
    const flush = () => arcs.push({ path: m.path, piece: m.piece, line: m.line, lo: run[0].x - JUMP_R, hi: run[run.length - 1].x + JUMP_R, covers: run });
    for (const c of at.slice(1)) {
      if (c.x - run[run.length - 1].x < 2 * JUMP_R) run.push(c);
      else {
        flush();
        run = [c];
      }
    }
    flush();
  }
  return { arcs, plain };
}

/** (b) The router's own gaps (`routes.crossings`), each matched to the crossing it cuts; the rest are plain. */
function maskGaps(routes: DepRoutes, crossings: readonly Crossing[], problems: string[], name: string): { gaps: Gap[]; plain: Crossing[] } {
  const covered = new Set<Crossing>();
  const gaps: Gap[] = [];
  for (const g of routes.crossings.crossings) {
    const [i, j] = g.under < g.over ? [g.under, g.over] : [g.over, g.under];
    const candidates = crossings
      .filter((x) => x.i === i && x.j === j && Math.hypot(x.x - g.x, x.y - g.y) < 3)
      .sort((u, v) => Number(covered.has(u)) - Number(covered.has(v)) || Math.hypot(u.x - g.x, u.y - g.y) - Math.hypot(v.x - g.x, v.y - g.y));
    const c = candidates[0];
    if (!c) {
      problems.push(`${name}: the router cuts a gap at (${g.x.toFixed(1)}, ${g.y.toFixed(1)}) that is not among this spike's crossings`);
      continue;
    }
    // The router dedupes per line underneath, so where a curve makes either line the steeper one it can cut the same
    // crossing out of both lines: drawn as it cuts it, counted once.
    gaps.push({ path: g.under, x: g.x, y: g.y, covers: covered.has(c) ? [] : [c] });
    covered.add(c);
  }
  return { gaps, plain: crossings.filter((c) => !covered.has(c)) };
}

const boxDistance = (a: Box, b: Box) => Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom));
const pointBox = (p: Pt, r = 0): Box => ({ left: p.x - r, right: p.x + r, top: p.y - r, bottom: p.y + r });

/** What a crossing must keep JUMP_R clear of: each arrowhead (its straight shaft, then the head) and each junction dot. */
function keepClear(routes: DepRoutes): Box[] {
  const out: Box[] = [];
  for (const p of drawnPaths(routes)) {
    if (p.head <= 0) continue;
    const { tip, last, head } = p;
    out.push({ left: Math.min(last.x, tip.x - head), right: tip.x - head, top: tip.y, bottom: tip.y });
    out.push({ left: tip.x - head, right: tip.x, top: tip.y - head / 2, bottom: tip.y + head / 2 });
  }
  for (const j of routes.junctions) out.push(pointBox(j, DOT_R));
  return out;
}

const near = (footprint: Box, clear: readonly Box[]) => clear.some((b) => boxDistance(footprint, b) < JUMP_R);
const arcBox = (a: Arc): Box => ({ left: a.lo, right: a.hi, top: a.line - (a.hi - a.lo) / 2, bottom: a.line });

function count(paths: readonly RoutedPath[], clear: readonly Box[], crossings: readonly Crossing[], arcs: readonly Arc[], gaps: readonly Gap[], plain: readonly Crossing[]): Counts {
  const markers = [...arcs.map((a) => ({ path: a.path, box: arcBox(a), covers: a.covers })), ...gaps.map((g) => ({ path: g.path, box: pointBox(g, GAP_R), covers: g.covers }))];
  const sum = (xs: { covers: Crossing[] }[]) => xs.reduce((n, x) => n + x.covers.length, 0);
  return {
    crossings: crossings.length,
    marked: sum(markers),
    plain: plain.length,
    markedOnShared: sum(markers.filter((m) => isShared(paths[m.path]))),
    plainOnShared: plain.filter((c) => isShared(paths[c.i]) || isShared(paths[c.j])).length,
    markedNear: sum(markers.filter((m) => near(m.box, clear))),
    plainNear: plain.filter((c) => near(pointBox(c), clear)).length,
  };
}

/**
 * A path's `d` with `arcs` bumped into its horizontal straight pieces, rebuilt from its pieces as the router builds
 * `d`. A path with an arrowhead stops 1px inside the head's base instead of at the tip: stroked to the tip, the line's
 * square 1.5px end shows beside the head's point, and the arrow never looks like it comes to a point.
 */
function dWithArcs(p: RoutedPath, arcs: readonly Arc[]): string {
  if (!arcs.length && p.head <= 0) return p.d;
  const final = p.pieces.length - 1;
  let d = `M${p.pieces[0].a.x},${p.pieces[0].a.y}`;
  p.pieces.forEach((piece, k) => {
    if (piece.kind === 'Q') d += `Q${piece.b.x},${piece.b.y} ${piece.c.x},${piece.c.y}`;
    else if (piece.kind === 'A') d += `A${piece.r},${piece.r} 0 0 ${piece.sweep} ${piece.c.x},${piece.c.y}`;
    else {
      const forward = piece.b.x > piece.a.x;
      const mine = arcs.filter((a) => a.piece === k).sort((u, v) => (forward ? u.lo - v.lo : v.hi - u.hi));
      let afterArcs = -Infinity;
      for (const a of mine) {
        const [enter, leave] = forward ? [a.lo, a.hi] : [a.hi, a.lo];
        const r = (a.hi - a.lo) / 2;
        // SVG's y points down, so a clockwise sweep bows a left-to-right run up the screen (edgeJumps.ts pathWithJumps).
        d += `L${enter},${a.line}A${r},${r} 0 0 ${forward ? 1 : 0} ${leave},${a.line}`;
        afterArcs = leave;
      }
      // Arrowheads point right (edges run left to right); never step back over an arc that reaches into the head.
      if (k === final && p.head > 0) d += `L${Math.max(afterArcs, p.tip.x - p.head + 1)},${piece.b.y}`;
      else d += `L${piece.b.x},${piece.b.y}`;
    }
  });
  return d;
}

function runVariants(f: Fixture, problems: string[]): { routes: DepRoutes; crossings: Crossing[]; results: Result[]; clear: Box[] } {
  const routes = routeDependencies(f, { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight });
  const paths = drawnPaths(routes);
  const crossings = allCrossings(paths);
  const clear = keepClear(routes);
  const a = arcJumps(paths, crossings);
  const b = maskGaps(routes, crossings, problems, f.name);
  const results: Result[] = [
    { variant: 'a', arcs: a.arcs, gaps: [], plain: a.plain, counts: count(paths, clear, crossings, a.arcs, [], a.plain) },
    { variant: 'b', arcs: [], gaps: b.gaps, plain: b.plain, counts: count(paths, clear, crossings, [], b.gaps, b.plain) },
    { variant: 'c', arcs: [], gaps: [], plain: [...crossings], counts: count(paths, clear, crossings, [], [], crossings) },
  ];
  return { routes, crossings, results, clear };
}

let maskSerial = 0;

/** The routed drawing in one variant, clipped to `view` (graph coordinates) and drawn `scale` times larger. */
function drawing(f: Fixture, routes: DepRoutes, r: Result, view: Box, scale: number, caption?: string, focus?: Pt): string {
  const W = f.nodeWidth;
  const H = f.nodeHeight;
  const top = caption ? view.top - TITLE / scale : view.top;
  const width = view.right - view.left;
  const height = view.bottom - top;
  const inView = (b: Box) => b.right >= view.left && b.left <= view.right && b.bottom >= view.top && b.top <= view.bottom;
  const boxes = routes.nodes
    .filter((n) => inView({ left: n.x - W / 2, right: n.x + W / 2, top: n.y - H / 2, bottom: n.y + H / 2 }))
    .map(
      (n) =>
        `<g><title>${esc(n.id)}</title><rect x="${n.x - W / 2}" y="${n.y - H / 2}" width="${W}" height="${H}" rx="4" fill="${COLOR.box}" stroke="${COLOR.boxStroke}"/>` +
        `<text x="${n.x}" y="${n.y + 4}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="11" fill="${COLOR.label}">${esc(n.id)}</text></g>`,
    );
  const paths = drawnPaths(routes);
  const defs: string[] = [];
  const lines: string[] = [];
  paths.forEach((p, k) => {
    const pts = p.pieces.flatMap((piece) => (piece.kind === 'L' ? [piece.a, piece.b] : [piece.a, piece.b, piece.c]));
    if (!inView({ left: Math.min(...pts.map((q) => q.x)) - 8, right: Math.max(...pts.map((q) => q.x)), top: Math.min(...pts.map((q) => q.y)) - 8, bottom: Math.max(...pts.map((q) => q.y)) + 8 })) return;
    const stroke = isShared(p) ? COLOR.shared : COLOR.line;
    const name = p.kind === 'branch' ? `${p.source} -> ${p.target}` : `${p.kind} of ${p.target} (${p.members.length})`;
    let mask = '';
    const cuts = r.gaps.filter((g) => g.path === k);
    if (cuts.length) {
      const id = `gap${++maskSerial}`;
      // Black and white encode mask coverage (the prototype's crossingMask), not theme colours.
      defs.push(
        `<mask id="${id}" maskUnits="userSpaceOnUse" x="${view.left - 40}" y="${top - 40}" width="${width + 80}" height="${height + 80}">` +
          `<rect x="${view.left - 40}" y="${top - 40}" width="${width + 80}" height="${height + 80}" fill="white"/>${cuts.map((g) => `<circle cx="${g.x}" cy="${g.y}" r="${GAP_R}" fill="black"/>`).join('')}</mask>`,
      );
      mask = ` mask="url(#${id})"`;
    }
    const d = dWithArcs(p, r.arcs.filter((a) => a.path === k));
    lines.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"${mask}><title>${esc(name)}</title></path>`);
    if (p.head > 0) lines.push(`<path d="M${p.tip.x},${p.tip.y}L${p.tip.x - p.head},${p.tip.y - p.head / 2}L${p.tip.x - p.head},${p.tip.y + p.head / 2}Z" fill="${stroke}"/>`);
  });
  const dots = routes.junctions.filter((j) => inView(pointBox(j, DOT_R))).map((j) => `<circle cx="${j.x}" cy="${j.y}" r="${DOT_R}" fill="${COLOR.junction}"/>`);
  const ring = focus ? `<circle cx="${focus.x}" cy="${focus.y}" r="${(CLOSE_H / 2 - 4).toFixed(1)}" fill="none" stroke="${COLOR.focus}" stroke-width="${(1 / scale).toFixed(3)}" stroke-dasharray="${(3 / scale).toFixed(3)}"/>` : '';
  const text = caption ? `<text x="${view.left + 8 / scale}" y="${top + 19 / scale}" font-family="Segoe UI, sans-serif" font-size="${(13 / scale).toFixed(3)}" fill="${COLOR.text}">${caption}</text>` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width * scale)}" height="${Math.ceil(height * scale)}" viewBox="${view.left} ${top} ${width} ${height}">` +
    `<defs>${defs.join('')}</defs><rect x="${view.left}" y="${top}" width="${width}" height="${height}" fill="${COLOR.canvas}"/>` +
    `${boxes.join('')}${lines.join('')}${dots.join('')}${ring}${text}</svg>`
  );
}

function fullView(f: Fixture, routes: DepRoutes): Box {
  const W = f.nodeWidth;
  const H = f.nodeHeight;
  const b = routes.bounds;
  return {
    left: Math.min(b.left, ...routes.nodes.map((n) => n.x - W / 2)) - PAD,
    top: Math.min(b.top, ...routes.nodes.map((n) => n.y - H / 2)) - PAD,
    right: Math.max(b.right, ...routes.nodes.map((n) => n.x + W / 2)) + PAD,
    bottom: Math.max(b.bottom, ...routes.nodes.map((n) => n.y + H / 2)) + PAD,
  };
}

const svgSize = (svg: string) => {
  const m = /width="(\d+)" height="(\d+)"/.exec(svg)!;
  return { width: Number(m[1]), height: Number(m[2]) };
};

/** SVGs laid out left to right, rows top to bottom, as one SVG (for the PNGs). */
function grid(rows: string[][], gap = 12): string {
  let y = 0;
  let w = 0;
  const inner = rows
    .map((row) => {
      let x = 0;
      const h = Math.max(...row.map((s) => svgSize(s).height));
      const g = row
        .map((s) => {
          const out = `<g transform="translate(${x},${y})">${s.replace(/^<svg /, '<svg x="0" y="0" ')}</g>`;
          x += svgSize(s).width + gap;
          return out;
        })
        .join('');
      w = Math.max(w, x - gap);
      y += h + gap;
      return g;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${y - gap}"><rect width="100%" height="100%" fill="${COLOR.page}"/>${inner}</svg>`;
}

/**
 * The crossings a reader is likeliest to misread: those nearest an arrowhead or a junction dot (within 3*JUMP_R),
 * then any on a stem or rail, closest first, no two within one close-up of each other.
 */
function closeupSites(paths: readonly RoutedPath[], crossings: readonly Crossing[], clear: readonly Box[]): Crossing[] {
  const distance = (c: Crossing) => Math.min(...clear.map((b) => boxDistance(pointBox(c), b)));
  const ranked = crossings
    .map((c) => ({ c, d: distance(c), shared: isShared(paths[c.i]) || isShared(paths[c.j]) }))
    .filter((x) => x.d < 3 * JUMP_R || x.shared)
    .sort((u, v) => Number(u.d >= 3 * JUMP_R) - Number(v.d >= 3 * JUMP_R) || u.d - v.d);
  const out: Crossing[] = [];
  for (const { c } of ranked) {
    if (out.length >= CLOSE_PER_FIXTURE) break;
    if (out.some((o) => Math.abs(o.x - c.x) < CLOSE_W / 2 && Math.abs(o.y - c.y) < CLOSE_H / 2)) continue;
    out.push(c);
  }
  return out;
}

function closeups(f: Fixture, routes: DepRoutes, results: Result[], sites: Crossing[]): string[][] {
  const paths = drawnPaths(routes);
  return sites.map((c) => {
    const view = { left: c.x - CLOSE_W / 2, right: c.x + CLOSE_W / 2, top: c.y - CLOSE_H / 2, bottom: c.y + CLOSE_H / 2 };
    const what = `${esc(lineName(paths[c.i]))} × ${esc(lineName(paths[c.j]))}`;
    return results.map((r, k) => drawing(f, routes, r, view, CLOSE_SCALE, `${esc(VARIANTS[k].short)} <tspan fill="${COLOR.muted}">· ${esc(f.name)} · ${what}</tspan>`, c));
  });
}

const lineName = (p: RoutedPath) => (p.kind === 'branch' ? `${p.source}→${p.target}` : `${p.kind} of ${p.target}`);

function page(title: string, subtitle: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { margin: 0; padding: 24px; background: ${COLOR.page}; color: ${COLOR.text}; font: 13px/1.5 "Segoe UI", sans-serif; }
  h1 { font-size: 18px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 32px 0 8px; }
  .sub { color: ${COLOR.muted}; margin: 0 0 16px; max-width: 100ch; }
  .row { display: flex; gap: 12px; overflow-x: auto; margin: 0 0 12px; align-items: flex-start; }
  .row svg { display: block; flex: none; }
  .zoom { margin: 0 0 12px; } .zoom button { background: #2a2a2a; color: ${COLOR.text}; border: 1px solid #444; padding: 2px 10px; margin-right: 4px; cursor: pointer; }
  table { border-collapse: collapse; margin: 0 0 16px; } th, td { text-align: left; padding: 3px 12px 3px 0; border-bottom: 1px solid #333; }
  th { color: ${COLOR.muted}; font-weight: 600; }
  a { color: ${COLOR.line}; }
</style></head><body>
<h1>${esc(title)}</h1><p class="sub">${subtitle}</p>
${body}
</body></html>
`;
}

const LEGEND =
  `Every drawing is the dependency router's own geometry (src/views/depRouter.ts), drawn as the dep-route gallery draws it; only the marker at a crossing differs. ` +
  `(a) bumps the horizontal straight piece of the two lines with a ${JUMP_R}px semicircle (today's arc-jump rule, depGraphJumps.ts), or leaves the crossing plain when that piece has no room. ` +
  `(b) masks a ${GAP_R}px disc out of the line the router puts underneath (the prototype's gaps). (c) draws both lines through. ` +
  `White dots: where a fan-in's branches meet its stem. Close-ups are ${CLOSE_SCALE}× and ringed in orange at the crossing.`;

const TABLE_HEAD =
  '<tr><th>fixture</th><th>variant</th><th>crossings</th><th>marked</th><th>plain</th><th>marked on a stem or rail</th><th>plain on a stem or rail</th>' +
  `<th>marker within ${JUMP_R}px of an arrowhead or junction dot</th><th>plain crossing within ${JUMP_R}px of one</th></tr>`;
const tableRow = (name: string, r: Result) => {
  const c = r.counts;
  return `<tr><td>${esc(name)}</td><td>${r.variant}</td><td>${c.crossings}</td><td>${c.marked}</td><td>${c.plain}</td><td>${c.markedOnShared}</td><td>${c.plainOnShared}</td><td>${c.markedNear}</td><td>${c.plainNear}</td></tr>`;
};

const ZOOM =
  `<div class="zoom">Zoom: <button data-z="1">1×</button><button data-z="2">2×</button><button data-z="3">3×</button></div>` +
  `<script>document.querySelectorAll('.zoom button').forEach(b => b.onclick = () => document.querySelectorAll('.full svg').forEach(s => s.style.zoom = b.dataset.z));</script>`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fixtures = loadFixtures().filter((f) => !args.only || f.name === args.only);
  if (!fixtures.length) throw new Error(`no fixture named ${args.only}`);
  const pagesDir = path.join(HERE, 'pages');
  const shotsDir = path.join(HERE, 'screenshots');
  fs.mkdirSync(pagesDir, { recursive: true });
  fs.mkdirSync(shotsDir, { recursive: true });
  console.log(`jump radius ${JUMP_R}px (src/views/edgeJumps.ts), gap radius ${GAP_R}px (the prototype's)`);

  const problems: string[] = [];
  const all: { f: Fixture; results: Result[]; close: string[][] }[] = [];
  for (const f of fixtures) {
    const { routes, crossings, results, clear } = runVariants(f, problems);
    const failures = checkRoutes(f, routes, { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight }).violations.length;
    console.log(`${f.name}: ${crossings.length} crossings; ${failures} rule failure(s) in the router's geometry (the same in every variant)`);
    for (const r of results) {
      const c = r.counts;
      console.log(
        `  ${r.variant}  marked ${c.marked}, plain ${c.plain}; on shared stems/rails: marked ${c.markedOnShared}, plain ${c.plainOnShared}; ` +
          `within ${JUMP_R}px of an arrowhead or junction dot: marked ${c.markedNear}, plain ${c.plainNear}`,
      );
    }
    const view = fullView(f, routes);
    const full = results.map((r, k) => drawing(f, routes, r, view, 1, `${esc(VARIANTS[k].title)} <tspan fill="${COLOR.muted}">· marked ${r.counts.marked} of ${r.counts.crossings}</tspan>`));
    const close = closeups(f, routes, results, closeupSites(drawnPaths(routes), crossings, clear));
    all.push({ f, results, close });
    fs.writeFileSync(
      path.join(pagesDir, `${f.name}.html`),
      page(
        `${f.name}: crossings, three ways`,
        `${LEGEND} <a href="index.html">All fixtures</a>.`,
        `<table><thead>${TABLE_HEAD}</thead><tbody>${results.map((r) => tableRow(f.name, r)).join('')}</tbody></table>` +
          `<h2>Close-ups</h2>${close.map((row) => `<div class="row">${row.join('')}</div>`).join('')}` +
          `<h2>Whole graph, side by side</h2>${ZOOM}<div class="row full">${full.join('')}</div>`,
      ),
    );
    if (args.png) await require('sharp')(Buffer.from(grid([full]))).png().toFile(path.join(shotsDir, `${f.name}.png`));
    if (args.png && close.length) await require('sharp')(Buffer.from(grid(close))).png().toFile(path.join(shotsDir, `closeups-${f.name}.png`));
  }

  const totals = VARIANTS.map((v) => {
    const rs = all.map((x) => x.results.find((r) => r.variant === v.key)!.counts);
    const sum = (k: keyof Counts) => rs.reduce((n, c) => n + c[k], 0);
    return { v, crossings: sum('crossings'), marked: sum('marked'), plain: sum('plain'), markedOnShared: sum('markedOnShared'), plainOnShared: sum('plainOnShared'), markedNear: sum('markedNear'), plainNear: sum('plainNear') };
  });
  console.log('totals over every fixture:');
  for (const t of totals)
    console.log(
      `  ${t.v.key}  crossings ${t.crossings}, marked ${t.marked}, plain ${t.plain}; on shared stems/rails: marked ${t.markedOnShared}, plain ${t.plainOnShared}; ` +
        `within ${JUMP_R}px of an arrowhead or junction dot: marked ${t.markedNear}, plain ${t.plainNear}`,
    );

  const closeRows = all.flatMap((x) => x.close);
  const index = all.map(({ f, results }) => results.map((r) => tableRow(f.name, r)).join('')).join('');
  const links = all.map(({ f }) => `<a href="${esc(f.name)}.html">${esc(f.name)}</a>`).join(' · ');
  fs.writeFileSync(
    path.join(pagesDir, 'index.html'),
    page(
      'Crossings: three variants',
      `${LEGEND} Each fixture's page has its whole graph in all three, side by side: ${links}.`,
      `<table><thead>${TABLE_HEAD}</thead><tbody>${index}</tbody></table><h2>Close-ups: the crossings nearest an arrowhead or junction dot, then on a stem or rail</h2>` +
        closeRows.map((row) => `<div class="row">${row.join('')}</div>`).join(''),
    ),
  );
  if (args.png && closeRows.length) await require('sharp')(Buffer.from(grid(closeRows))).png().toFile(path.join(shotsDir, 'closeups.png'));

  if (args.readme && !args.only) {
    const md = [
      `| variant | crossings | marked | plain | marked on a stem or rail | plain on a stem or rail | marker within ${JUMP_R}px of an arrowhead or junction dot | plain crossing within ${JUMP_R}px of one |`,
      '|---|---|---|---|---|---|---|---|',
      ...totals.map((t) => `| ${t.v.title} | ${t.crossings} | ${t.marked} | ${t.plain} | ${t.markedOnShared} | ${t.plainOnShared} | ${t.markedNear} | ${t.plainNear} |`),
      '',
      '| fixture | variant | crossings | marked | plain | marked on shared | plain on shared | marker near | plain near |',
      '|---|---|---|---|---|---|---|---|---|',
      ...all.flatMap(({ f, results }) =>
        results.map((r) => {
          const c = r.counts;
          return `| ${f.name} | ${r.variant} | ${c.crossings} | ${c.marked} | ${c.plain} | ${c.markedOnShared} | ${c.plainOnShared} | ${c.markedNear} | ${c.plainNear} |`;
        }),
      ),
    ].join('\n');
    const readme = path.join(HERE, 'README.md');
    if (fs.existsSync(readme)) {
      const text = fs.readFileSync(readme, 'utf8');
      const replaced = text.replace(/<!-- metrics:start -->[\s\S]*<!-- metrics:end -->/, `<!-- metrics:start -->\n${md}\n<!-- metrics:end -->`);
      if (replaced !== text) fs.writeFileSync(readme, replaced);
    }
  }
  console.log(`wrote ${all.length} page(s) and index.html to ${pagesDir}${args.png ? `, ${all.length} PNG(s) and closeups.png to ${shotsDir}` : ''}`);
  if (problems.length) {
    console.error(`FAILED:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
