/**
 * Spike bw-trds.9: the Dependencies view's zoom model. Lays out the complex bw-demo scenario
 * (scripts/seed-bw-demo-complex.js) with the view's own code -- buildDependencyView, foldChains (a bead that needs you
 * never folds, as depGraph.tsx does), layoutEpics for the epics level, layoutBeadRows ('own', the default mode) and
 * routeEpicEdges for the beads level -- and renders three zoom models as frames of a 1280 x 800 panel:
 *
 * - (a) switch: today's model. Two levels, each laid out on its own; Ctrl+wheel only accumulates a semantic scale
 *   until it crosses ZOOM_IN_THRESHOLD / ZOOM_OUT_THRESHOLD (dependencyViewState.ts), then swaps level. Nothing
 *   scales visually except the page-wide CSS zoom (zoom.ts, 50-200%).
 * - (b) continuous: the beads level under a camera (pan + zoom, a viewport transform only, like the Graph view's
 *   fitCamera/zoomAt), with the Epics/Beads switch kept as a toggle.
 * - (c) morph: one canvas, the beads layout. Zoomed out, each epic row draws as its summary and the cross-epic lines
 *   as one counted line per epic pair; zoomed in, the cards and stubs fade in. Both layers share every position.
 *
 * It also fits each dep-route gallery fixture (src/test/fixtures/edges/*.json, routed by depRouter.ts) into a small
 * panel at its overview scale, to show what a viewport transform does to the router's strokes and arrowheads.
 *
 * Writes screenshots/*.png (one per frame), pages/*.html (one interactive page per option: wheel zooms at the
 * pointer, drag pans) and the metrics block in README.md.
 *
 *   node scripts/spike/dep-routes/zoom/run.js            (--no-png, --no-readme)
 */
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../../src/backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../../src/dispatch/model/dispatch';
import { FoldedChain, foldChains } from '../../../../src/views/chainFold';
import { edgeStubs } from '../../../../src/views/depGraphEdges';
import { drawnPaths } from '../../../../src/views/depRouteChecks';
import { routeDependencies } from '../../../../src/views/depRouter';
import { BEAD_NODE_H, BEAD_NODE_W, BeadLayout, Box, EPIC_NODE_H, EPIC_NODE_W, EpicLayout, EpicRoutes, Pt, layoutBeadRows, layoutEpics, routeEpicEdges } from '../../../../src/views/dependencyLayout';
import { DependencyBead, DependencyLine, GroupLine, OTHER_GROUP_ID, beadLayoutInputs, buildDependencyView } from '../../../../src/views/dependencyViewModel';
import { ZOOM_IN_THRESHOLD, ZOOM_OUT_THRESHOLD } from '../../../../src/views/dependencyViewState';
import { GROUP_HEAD_X, GROUP_HEAD_Y, MAX_FIT_SCALE, MIN_SCALE } from '../../../../src/views/dispatchGraphModel';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { complexScenario } = require('../../../seed-bw-demo-complex.js');

const HERE = path.join('scripts', 'spike', 'dep-routes', 'zoom');
const FIXTURE_DIR = path.join('src', 'test', 'fixtures', 'edges');
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-16T00:00:00Z');

/** The panel the frames show: an editor-sized webview, less the view's own header row. */
const VW = 1280;
const VH = 800;
const HEAD = 40;
const CH = VH - HEAD;
/** fitCamera's margin (dispatchGraphModel.ts). */
const MARGIN = 16;
/** Font sizes the view uses at 1:1 (dispatch.css --fs-body / --fs-meta), and the stroke and arrowhead sizes depGraph.css keeps on screen. */
const FS_BODY = 13;
const FS_META = 12;
const STROKE = 1.25;
const ARROW = 8;
/** Below this many screen pixels, text is not read but guessed at (a common legibility floor for UI text). */
const LEGIBLE_PX = 9;
/** (c)'s morph: summaries alone at or below FAR, cards alone at or above NEAR, a crossfade between. */
const MORPH_FAR = 0.35;
const MORPH_NEAR = 0.6;

const C = {
  page: '#181818',
  text: '#cccccc',
  muted: '#9d9d9d',
  canvas: '#0f0f0f',
  surface: '#1f1f1f',
  border: '#4a4a4a',
  edge: '#4fc1ff',
  cross: '#e0e0e0',
  head: '#252526',
  summary: '#26323d',
  red: '#f48771',
  states: { you: '#f48771', system: '#4fc1ff', yours: '#c586c0', queue: '#dcdcaa', ready: '#89d185', blocked: '#9d9d9d', plan: '#ce9178' } as Record<string, string>,
};

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const shortId = (id: string): string => id.replace(/^bw-/, '');
const fit = (text: string, width: number, px: number): string => {
  const max = Math.max(3, Math.floor(width / (px * 0.56)));
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
};
const r1 = (n: number): number => Math.round(n * 10) / 10;

// ---- the scenario, through the view's own model and layout ----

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

interface GroupSummary {
  id: string;
  title: string;
  open: number;
  done: number;
  steps: number;
  needsYou: number;
}

interface Scene {
  summaries: Map<string, GroupSummary>;
  beadAt: Map<string, DependencyBead>;
  chainAt: Map<string, FoldedChain>;
  groupOf: (id: string) => string | undefined;
  epics: EpicLayout<GroupLine>;
  beads: BeadLayout<DependencyLine> & { routes: EpicRoutes[] };
  /** Indices into `beads.edges` whose ends are in different groups. */
  cross: number[];
  /** `cross`, counted per (from group, to group): what (c) draws zoomed out. */
  crossCounts: { from: string; to: string; count: number }[];
  epicLayoutMs: number;
  beadLayoutMs: number;
}

async function scene(): Promise<Scene> {
  const model = deriveDispatch({ issues: issues(), liveSessions: new Set(), now: NOW }, PREFS);
  const view = buildDependencyView(model);
  const beadAt = new Map(view.beads.map((b): [string, DependencyBead] => [b.id, b]));
  const epicById = new Map(model.epics.map((e) => [e.id, e]));
  const summaries = new Map<string, GroupSummary>();
  for (const g of view.groups) {
    const own = view.beads.filter((b) => b.groupId === g.id);
    const e = epicById.get(g.id);
    summaries.set(g.id, {
      id: g.id,
      title: g.title,
      open: e ? e.open : own.length,
      done: e ? e.done : 0,
      steps: Math.max(0, ...own.map((b) => b.steps)),
      needsYou: own.filter((b) => b.group === 'you').length,
    });
  }

  let t = Date.now();
  const epics = await layoutEpics(view.groups.map((g) => ({ id: g.id, title: g.title })), view.groupLines);
  const epicLayoutMs = Date.now() - t;

  const { groups, beads, edges } = beadLayoutInputs(view);
  const folded = foldChains(beads, edges, { neverFold: (id) => beadAt.get(id)?.group === 'you' });
  const epicOf = new Map(folded.beads.map((b): [string, string] => [b.id, b.epic]));
  t = Date.now();
  // The header width the view measures in the DOM (bw-uczr.15) is left unset: the rows are wider than any header here.
  const laid = await layoutBeadRows(groups.map((g) => ({ id: g.id, title: g.title })), folded.beads, folded.edges, 'own');
  const routes = routeEpicEdges(laid.nodes, laid.edges, (id) => epicOf.get(id));
  const beadLayoutMs = Date.now() - t;

  const groupOf = (id: string): string | undefined => epicOf.get(id);
  const cross = laid.edges.flatMap((e, i) => (groupOf(e.from) !== groupOf(e.to) ? [i] : []));
  const counted = new Map<string, { from: string; to: string; count: number }>();
  for (const i of cross) {
    const [from, to] = [groupOf(laid.edges[i].from)!, groupOf(laid.edges[i].to)!];
    const k = `${from}>${to}`;
    counted.set(k, { from, to, count: (counted.get(k)?.count ?? 0) + 1 });
  }
  return {
    summaries,
    beadAt,
    chainAt: new Map(folded.chains.filter((c) => epicOf.has(c.id)).map((c): [string, FoldedChain] => [c.id, c])),
    groupOf,
    epics,
    beads: { ...laid, routes },
    cross,
    crossCounts: [...counted.values()],
    epicLayoutMs,
    beadLayoutMs,
  };
}

// ---- drawing, in canvas units; `s` is the camera scale, so a size meant to stay fixed on screen is `px / s` ----

function arrow(from: Pt, tip: Pt, len: number): string {
  const d = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const [ux, uy] = [(tip.x - from.x) / d, (tip.y - from.y) / d];
  const [bx, by] = [tip.x - ux * len, tip.y - uy * len];
  const h = len / 2;
  return `${tip.x},${tip.y} ${bx - uy * h},${by + ux * h} ${bx + uy * h},${by - ux * h}`;
}

const polyline = (pts: readonly Pt[]): string => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join('');

/** How the beads level's lines and arrowheads size under a camera: `fixed` keeps them at their screen size (the
 * view's non-scaling strokes), `scaled` lets them scale with everything else (an SVG transform's default). */
type Ink = { s: number; arrows: 'fixed' | 'scaled' };
const strokeOf = (ink: Ink, px = STROKE): number => px / ink.s;
const arrowOf = (ink: Ink): number => (ink.arrows === 'fixed' ? ARROW / ink.s : ARROW);

function card(node: Box, b: DependencyBead): string {
  const col = C.states[b.group] ?? C.muted;
  const pad = 12;
  return (
    `<g><title>${esc(b.id)}: ${esc(b.title)}</title>` +
    `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="6" fill="${C.surface}" stroke="${b.group === 'you' ? C.red : C.border}" stroke-width="${b.group === 'you' ? 2 : 1}"/>` +
    `<rect x="${node.x}" y="${node.y}" width="4" height="${node.h}" fill="${col}"/>` +
    `<circle cx="${node.x + pad + 5}" cy="${node.y + 22}" r="5" fill="${col}"/>` +
    `<text x="${node.x + pad + 16}" y="${node.y + 26}" font-size="${FS_META}" fill="${col}">${esc(b.look.word)}</text>` +
    `<text x="${node.x + pad}" y="${node.y + 54}" font-size="${FS_BODY}" fill="${C.text}"><tspan font-weight="600">${esc(shortId(b.id))}</tspan> ${esc(fit(b.title, node.w - 2 * pad - 60, FS_BODY))}</text>` +
    `<text x="${node.x + pad}" y="${node.y + 80}" font-size="${FS_META}" fill="${C.muted}">${b.steps > 0 ? `${b.steps} step${b.steps === 1 ? '' : 's'} away` : 'can start'}${b.unblockCount ? ` · unlocks ${b.unblockCount}` : ''}</text>` +
    `</g>`
  );
}

function chainCard(node: Box, c: FoldedChain): string {
  return (
    `<g><title>${esc(c.members.join(' → '))}</title>` +
    `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="6" fill="${C.surface}" stroke="${C.border}" stroke-dasharray="6 4"/>` +
    `<text x="${node.x + 12}" y="${node.y + node.h / 2 + 4}" font-size="${FS_BODY}" fill="${C.text}"><tspan font-weight="600">${c.steps} steps</tspan> <tspan fill="${C.muted}" font-size="${FS_META}">${esc(shortId(c.from))} → ${esc(shortId(c.to))}</tspan></text>` +
    `</g>`
  );
}

/** The beads level as the view draws it: group boxes and headers, routed in-group lines, cross-epic stubs with their far-end labels, cards. */
function beadsLayer(sc: Scene, ink: Ink, opts: { stubs: boolean } = { stubs: true }): string {
  const L = sc.beads;
  const out: string[] = [];
  const boxAt = new Map(L.groups.map((b): [string, Box] => [b.id, b]));
  for (const g of L.groups) {
    const sm = sc.summaries.get(g.id)!;
    out.push(
      `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="6" fill="none" stroke="${C.border}" stroke-dasharray="${g.id === OTHER_GROUP_ID ? '2 4' : '6 4'}"/>` +
        `<text x="${g.x + GROUP_HEAD_X}" y="${g.y + GROUP_HEAD_Y + FS_BODY}" font-size="${FS_BODY}" fill="${C.text}"><tspan font-weight="600">${esc(sm.title)}</tspan> <tspan fill="${C.muted}" font-size="${FS_META}">${sm.open} open · ${sm.done} done</tspan></text>`,
    );
  }
  const routed = new Set(L.routes.flatMap((r) => r.edges));
  for (const r of L.routes) {
    for (const p of [...r.routes.branches, ...r.routes.shared]) {
      out.push(`<path d="${p.d}" fill="none" stroke="${C.edge}" stroke-width="${strokeOf(ink)}"/>`);
      if (p.head > 0) out.push(`<polygon points="${arrow({ x: p.tip.x - 1, y: p.tip.y }, p.tip, arrowOf(ink))}" fill="${C.edge}"/>`);
    }
    for (const j of r.routes.junctions) out.push(`<circle cx="${j.x}" cy="${j.y}" r="${ink.arrows === 'fixed' ? 2.2 / ink.s : 2.2}" fill="${C.edge}"/>`);
  }
  const crossSet = new Set(sc.cross);
  L.edges.forEach((e, i) => {
    if (routed.has(i) || e.points.length < 2) return;
    const tail = (pts: readonly Pt[]) => `<polygon points="${arrow(pts[pts.length - 2], pts[pts.length - 1], arrowOf(ink))}" fill="${crossSet.has(i) ? C.cross : C.edge}"/>`;
    if (!crossSet.has(i)) {
      out.push(`<path d="${polyline(e.points)}" fill="none" stroke="${C.edge}" stroke-width="${strokeOf(ink)}"/>${tail(e.points)}`);
      return;
    }
    if (!opts.stubs) return;
    const [fb, tb] = [boxAt.get(sc.groupOf(e.from)!)!, boxAt.get(sc.groupOf(e.to)!)!];
    const { fromStub, toStub } = edgeStubs(e.points, fb, tb);
    const [ft, tt] = [fromStub[fromStub.length - 1], toStub[0]];
    const label = (id: string) => (sc.chainAt.has(id) ? `${sc.chainAt.get(id)!.steps} steps` : shortId(id));
    out.push(
      `<path d="${polyline(fromStub)}" fill="none" stroke="${C.cross}" stroke-width="${strokeOf(ink, 1.8)}"/>` +
        `<circle cx="${ft.x}" cy="${ft.y}" r="${ink.arrows === 'fixed' ? 2.5 / ink.s : 2.5}" fill="${C.cross}"/>` +
        `<text x="${ft.x + 4}" y="${ft.y + 16}" font-size="${FS_META}" fill="${C.muted}">${esc(label(e.to))}</text>` +
        `<path d="${polyline(toStub)}" fill="none" stroke="${C.cross}" stroke-width="${strokeOf(ink, 1.8)}"/>${toStub.length > 1 ? tail(toStub) : ''}` +
        `<circle cx="${tt.x}" cy="${tt.y}" r="${ink.arrows === 'fixed' ? 2.5 / ink.s : 2.5}" fill="${C.cross}"/>` +
        `<text x="${tt.x + 4}" y="${tt.y - 4}" font-size="${FS_META}" fill="${C.muted}">${esc(label(e.from))}</text>`,
    );
  });
  for (const n of L.nodes) {
    const chain = sc.chainAt.get(n.id);
    const b = sc.beadAt.get(n.id);
    if (chain) out.push(chainCard(n, chain));
    else if (b) out.push(card(n, b));
  }
  return out.join('');
}

/** (c) zoomed out: each row as its epic's summary, lettered at a fixed screen size, and one counted line per epic pair
 * in the margin right of the rows, so no line runs over a summary. */
function summaryLayer(sc: Scene, s: number): string {
  const L = sc.beads;
  const px = (n: number) => n / s;
  const out: string[] = [];
  const at = new Map(L.groups.map((b): [string, Box] => [b.id, b]));
  for (const g of L.groups) {
    const sm = sc.summaries.get(g.id)!;
    const flag = sm.needsYou > 0 ? `  ·  ${sm.needsYou} need${sm.needsYou === 1 ? 's' : ''} you` : '';
    const meta = `${sm.open} open · ${sm.done} done · ${sm.steps} step${sm.steps === 1 ? '' : 's'}${flag}`;
    // A row too short on screen for two lines of text (a folded chain makes a row one card high) gets one.
    const oneLine = g.h * s < 46;
    out.push(
      `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="${px(6)}" fill="${C.summary}" stroke="${sm.needsYou ? C.red : C.border}" stroke-width="${px(sm.needsYou ? 2 : 1)}"/>` +
        (oneLine
          ? `<text x="${g.x + px(14)}" y="${g.y + g.h / 2 + px(5)}" font-size="${px(14)}" fill="${sm.needsYou ? C.red : C.muted}"><tspan font-weight="600" fill="${C.text}">${esc(sm.title)}</tspan>  ${esc(meta)}</text>`
          : `<text x="${g.x + px(14)}" y="${g.y + g.h / 2 - px(4)}" font-size="${px(16)}" font-weight="600" fill="${C.text}">${esc(sm.title)}</text>` +
            `<text x="${g.x + px(14)}" y="${g.y + g.h / 2 + px(16)}" font-size="${px(13)}" fill="${sm.needsYou ? C.red : C.muted}">${esc(meta)}</text>`),
    );
  }
  const right = Math.max(...L.groups.map((g) => g.x + g.w));
  const row = new Map(L.groups.map((g, i): [string, number] => [g.id, i]));
  // Shortest spans take the lanes nearest the rows, so lines nest instead of crossing; each row spreads the ends
  // it carries evenly down its right side, so no two arrowheads land on one point.
  const lanes = [...sc.crossCounts].sort((p, q) => Math.abs(row.get(p.from)! - row.get(p.to)!) - Math.abs(row.get(q.from)! - row.get(q.to)!));
  const ends = new Map<string, string[]>();
  lanes.forEach((c, k) => {
    for (const g of [c.from, c.to]) ends.set(g, [...(ends.get(g) ?? []), `${k}:${g === c.from ? 'out' : 'in'}`]);
  });
  const endY = (g: string, key: string): number => {
    const box = at.get(g)!;
    const list = ends.get(g)!;
    return box.y + (box.h * (list.indexOf(key) + 1)) / (list.length + 1);
  };
  lanes.forEach((c, k) => {
    const [a, b] = [at.get(c.from)!, at.get(c.to)!];
    const x = right + px(18 + 14 * k);
    const [y1, y2] = [endY(c.from, `${k}:out`), endY(c.to, `${k}:in`)];
    const pts = [
      { x: a.x + a.w, y: y1 },
      { x, y: y1 },
      { x, y: y2 },
      { x: b.x + b.w, y: y2 },
    ];
    out.push(
      `<path d="${polyline(pts)}" fill="none" stroke="${C.cross}" stroke-width="${px(1.8)}"/>` +
        `<polygon points="${arrow(pts[2], pts[3], px(ARROW))}" fill="${C.cross}"/>` +
        `<text x="${x + px(4)}" y="${(y1 + y2) / 2}" font-size="${px(12)}" font-weight="600" fill="${C.text}">${c.count}</text>`,
    );
  });
  return out.join('');
}

/** The epics level as the view draws it (depGraph.tsx's EpicBoxView): fixed boxes, one counted line per group pair. */
function epicsLayer(sc: Scene): string {
  const L = sc.epics;
  const out: string[] = [];
  for (const e of L.edges) {
    const mid = e.points[Math.floor((e.points.length - 1) / 2)];
    const end = e.points[e.points.length - 1];
    out.push(
      `<path d="${polyline(e.points)}" fill="none" stroke="${C.edge}" stroke-width="${STROKE}"/>` +
        `<circle cx="${end.x}" cy="${end.y}" r="3" fill="${C.edge}"/>` +
        `<text x="${mid.x}" y="${mid.y + 4}" text-anchor="middle" font-size="${FS_META}" font-weight="600" fill="${C.muted}" stroke="${C.canvas}" stroke-width="3" paint-order="stroke">${e.count}</text>`,
    );
  }
  for (const g of L.groups) {
    const sm = sc.summaries.get(g.id)!;
    out.push(
      `<rect x="${g.x}" y="${g.y}" width="${EPIC_NODE_W}" height="${EPIC_NODE_H}" rx="6" fill="${C.surface}" stroke="${sm.needsYou ? C.red : C.border}" stroke-width="${sm.needsYou ? 2 : 1}" ${g.id === OTHER_GROUP_ID ? 'stroke-dasharray="6 4"' : ''}/>` +
        `<rect x="${g.x}" y="${g.y}" width="4" height="${EPIC_NODE_H}" fill="${C.edge}"/>` +
        `<text x="${g.x + 12}" y="${g.y + 24}" font-size="${FS_BODY}" font-weight="600" fill="${C.text}">${esc(fit(sm.title, EPIC_NODE_W - 24, FS_BODY))}</text>` +
        `<text x="${g.x + 12}" y="${g.y + 52}" font-size="${FS_META}" fill="${C.muted}">${sm.open} open · ${sm.done} done</text>` +
        `<text x="${g.x + 12}" y="${g.y + 74}" font-size="${FS_META}" fill="${sm.needsYou ? C.red : C.muted}">${sm.steps} steps${sm.needsYou ? ` · ${sm.needsYou} need you` : ''}</text>`,
    );
  }
  return out.join('');
}

// ---- frames ----

interface Camera {
  s: number;
  x: number;
  y: number;
}

interface FrameMeasure {
  option: string;
  frame: string;
  scale: number;
  /** Cards (beads or folded chains) at least partly inside the panel. */
  cards: number;
  /** Epic summaries or boxes at least partly inside the panel (the epics a reader can name from this frame). */
  epics: number;
  /** The card title's on-screen size; for a frame with no cards, the smallest text drawn. */
  textPx: number;
  arrowPx: number;
  /** How the cross-epic lines are drawn: as stubs (with a far-end label each) or as counted epic-to-epic lines. */
  crossDrawn: string;
  /** ELK runs and router runs this frame cost, reached from the frame before it. */
  relayouts: number;
}

interface Frame {
  file: string;
  title: string;
  note: string;
  svg: string;
  measure: FrameMeasure;
}

const visible = (b: Box, cam: Camera): boolean => {
  const [l, t] = [b.x * cam.s + cam.x, b.y * cam.s + cam.y];
  return l + b.w * cam.s > 0 && l < VW && t + b.h * cam.s > 0 && t < CH;
};

function frameSvg(title: string, note: string, cam: Camera, content: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${VW}" height="${VH}" viewBox="0 0 ${VW} ${VH}" font-family="Segoe UI, sans-serif">` +
    `<rect width="${VW}" height="${VH}" fill="${C.canvas}"/>` +
    `<svg x="0" y="${HEAD}" width="${VW}" height="${CH}" viewBox="0 0 ${VW} ${CH}"><g transform="translate(${cam.x},${cam.y}) scale(${cam.s})">${content}</g></svg>` +
    `<rect width="${VW}" height="${HEAD}" fill="${C.head}"/>` +
    `<text x="14" y="25" font-size="14" font-weight="600" fill="${C.text}">${esc(title)}</text>` +
    `<text x="${VW - 14}" y="25" text-anchor="end" font-size="12" fill="${C.muted}">${esc(note)}</text>` +
    `</svg>`
  );
}

/** The camera that fits the whole `size` in the panel, both ways (not clamped to MIN_SCALE: the point is to see it all). */
function fitWhole(size: { width: number; height: number }): Camera {
  const s = Math.min(1, (VW - MARGIN) / size.width, (CH - MARGIN) / size.height);
  return { s, x: (VW - size.width * s) / 2, y: (CH - size.height * s) / 2 };
}

/** The camera at scale `s` centred on `p` (canvas units). */
const centreOn = (p: Pt, s: number): Camera => ({ s, x: VW / 2 - p.x * s, y: CH / 2 - p.y * s });

/** The node with the most cross-epic lines: where a reader zooms in to see stubs. */
function focusPoint(sc: Scene): Pt {
  const n = new Map<string, number>();
  for (const i of sc.cross) for (const id of [sc.beads.edges[i].from, sc.beads.edges[i].to]) n.set(id, (n.get(id) ?? 0) + 1);
  const best = [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const node = sc.beads.nodes.find((x) => x.id === best) ?? sc.beads.nodes[0];
  return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
}

function frames(sc: Scene): Frame[] {
  const L = sc.beads;
  const cardsIn = (cam: Camera) => L.nodes.filter((b) => visible(b, cam)).length;
  const rowsIn = (cam: Camera) => L.groups.filter((b) => visible(b, cam)).length;
  const stubs = `${sc.cross.length} stubs, 2 labels each at ${FS_META}px × scale`;
  const out: Frame[] = [];
  const add = (file: string, title: string, note: string, cam: Camera, content: string, m: Omit<FrameMeasure, 'scale'>) =>
    out.push({ file, title, note, svg: frameSvg(title, note, cam, content), measure: { ...m, scale: r1(cam.s * 100) / 100 } });

  // (a) Today's switch. The epics level and the beads level each sit at 1:1 from the top-left, the page scrolls.
  // The view draws the epics level at 1:1 too (depGraph.tsx: no camera); a wider canvas scrolls.
  const top: Camera = { s: 1, x: MARGIN / 2, y: MARGIN / 2 };
  const epicCam = top;
  add('a1-epics', '(a) switch · Epics level', `1:1 · Ctrl+wheel accumulates a semantic scale; past ${ZOOM_IN_THRESHOLD} it switches`, epicCam, epicsLayer(sc), {
    option: 'a',
    frame: 'Epics level',
    cards: 0,
    epics: sc.epics.groups.filter((b) => visible(b, epicCam)).length,
    textPx: FS_META * epicCam.s,
    arrowPx: 0,
    crossDrawn: `${sc.epics.edges.length} counted lines`,
    relayouts: 1,
  });
  const ink1: Ink = { s: 1, arrows: 'fixed' };
  add('a2-beads', '(a) switch · Beads level, as it opens', '1:1 from the top-left; the page scrolls · ELK re-run on every switch', top, beadsLayer(sc, ink1), {
    option: 'a',
    frame: 'Beads level, as it opens',
    cards: cardsIn(top),
    epics: rowsIn(top),
    textPx: FS_BODY,
    arrowPx: ARROW,
    crossDrawn: stubs,
    relayouts: 1,
  });
  const half: Camera = { s: 0.5, x: MARGIN / 2, y: MARGIN / 2 };
  add('a3-beads-page-50', '(a) switch · Beads level, page zoom 50%', 'the page-wide CSS zoom (zoom.ts) at its minimum: the only visual zoom today', half, beadsLayer(sc, { s: 0.5, arrows: 'scaled' }), {
    option: 'a',
    frame: 'Beads level, page zoom 50%',
    cards: cardsIn(half),
    epics: rowsIn(half),
    textPx: FS_BODY * 0.5,
    arrowPx: ARROW * 0.5,
    crossDrawn: stubs,
    relayouts: 0,
  });

  // (b) Continuous pan and zoom on the beads level: a viewport transform only.
  const whole = fitWhole(L);
  const graphFit = Math.max(MIN_SCALE, Math.min(MAX_FIT_SCALE, (VW - MARGIN) / L.width));
  const focus = focusPoint(sc);
  for (const [file, label, cam] of [
    ['b1-whole', 'whole canvas', whole],
    ['b2-50', '50%, at the busiest cross-epic bead', centreOn(focus, 0.5)],
    ['b3-100', '100%, same point', centreOn(focus, 1)],
  ] as [string, string, Camera][]) {
    const fitNote = file === 'b1-whole' ? ` · the Graph view's fitCamera stops at ${Math.round(graphFit * 100)}%` : '';
    add(file, `(b) continuous · ${label}`, `scale ${Math.round(cam.s * 100)}% · strokes and arrowheads keep their screen size · no relayout${fitNote}`, cam, beadsLayer(sc, { s: cam.s, arrows: 'fixed' }), {
      option: 'b',
      frame: label,
      cards: cardsIn(cam),
      epics: rowsIn(cam),
      textPx: FS_BODY * cam.s,
      arrowPx: ARROW,
      crossDrawn: stubs,
      relayouts: 0,
    });
  }

  // (c) Morph: the same canvas, summaries over the rows when zoomed out, cards when zoomed in.
  const morph = (cam: Camera): string => {
    const t = Math.min(1, Math.max(0, (cam.s - MORPH_FAR) / (MORPH_NEAR - MORPH_FAR)));
    const near = t > 0 ? `<g opacity="${r1(t)}">${beadsLayer(sc, { s: cam.s, arrows: 'fixed' })}</g>` : '';
    const far = t < 1 ? `<g opacity="${r1(1 - t)}">${summaryLayer(sc, cam.s)}</g>` : '';
    return near + far;
  };
  // Room right of the rows for (c)'s counted-line lanes, at the whole-canvas scale.
  const wholeC = fitWhole({ width: L.width + (18 + 14 * sc.crossCounts.length) / whole.s, height: L.height });
  for (const [file, label, cam] of [
    ['c1-whole', 'whole canvas: epic summaries', wholeC],
    ['c2-45', '45%: crossfade', centreOn(focus, 0.45)],
    ['c3-100', '100%: cards and stubs', centreOn(focus, 1)],
  ] as [string, string, Camera][]) {
    const t = Math.min(1, Math.max(0, (cam.s - MORPH_FAR) / (MORPH_NEAR - MORPH_FAR)));
    add(file, `(c) morph · ${label}`, `scale ${Math.round(cam.s * 100)}% · summaries ≤ ${MORPH_FAR * 100}%, cards ≥ ${MORPH_NEAR * 100}% · no relayout`, cam, morph(cam), {
      option: 'c',
      frame: label,
      cards: t > 0 ? cardsIn(cam) : 0,
      epics: rowsIn(cam),
      textPx: t > 0 ? FS_BODY * cam.s : 13,
      arrowPx: ARROW,
      crossDrawn: t === 0 ? `${sc.crossCounts.length} counted lines` : t === 1 ? stubs : `both, crossfading`,
      relayouts: 0,
    });
  }
  return out;
}

/** (a)'s loss of place: where each epic sits on screen at the epics level against where its row sits once the beads level opens. */
function switchJump(sc: Scene): { mean: number; max: number; offscreen: number } {
  const top: Camera = { s: 1, x: MARGIN / 2, y: MARGIN / 2 };
  const epicCam = top;
  const centre = (b: Box, cam: Camera): Pt => ({ x: (b.x + b.w / 2) * cam.s + cam.x, y: (b.y + b.h / 2) * cam.s + cam.y });
  const rowAt = new Map(sc.beads.groups.map((b): [string, Box] => [b.id, b]));
  const d: number[] = [];
  let offscreen = 0;
  for (const g of sc.epics.groups) {
    const row = rowAt.get(g.id);
    if (!row) continue;
    const [p, q] = [centre({ ...g, w: EPIC_NODE_W, h: EPIC_NODE_H }, epicCam), centre(row, top)];
    d.push(Math.hypot(p.x - q.x, p.y - q.y));
    // The row's header (its name) is what a reader looks for after the switch.
    if (!visible({ ...row, h: 60 }, top)) offscreen++;
  }
  return { mean: Math.round(d.reduce((a, b) => a + b, 0) / Math.max(1, d.length)), max: Math.round(Math.max(0, ...d)), offscreen };
}

// ---- the gallery fixtures at their overview scale ----

interface GalleryFixture {
  name: string;
  nodeWidth: number;
  nodeHeight: number;
  nodes: { id: string; x: number; y: number }[];
  edges: [string, string][];
}

function galleryFrames(): { svg: string; rows: { name: string; scale: number; arrowScaled: number; textPx: number }[] } {
  const files = fs.readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json')).sort();
  const [pw, ph, cols] = [420, 300, 3];
  const cells: string[] = [];
  const rows: { name: string; scale: number; arrowScaled: number; textPx: number }[] = [];
  files.forEach((f, k) => {
    const fx = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, f), 'utf8')) as GalleryFixture;
    const routes = routeDependencies(fx, { nodeWidth: fx.nodeWidth, nodeHeight: fx.nodeHeight });
    const b = routes.bounds;
    const [W, H] = [fx.nodeWidth, fx.nodeHeight];
    const left = Math.min(b.left, ...routes.nodes.map((n) => n.x - W / 2)) - 12;
    const top = Math.min(b.top, ...routes.nodes.map((n) => n.y - H / 2)) - 12;
    const width = Math.max(b.right, ...routes.nodes.map((n) => n.x + W / 2)) + 12 - left;
    const height = Math.max(b.bottom, ...routes.nodes.map((n) => n.y + H / 2)) + 12 - top;
    const s = Math.min(1, pw / width, (ph - 24) / height);
    const half = (fixed: boolean, ox: number) => {
      const len = fixed ? ARROW / s : ARROW;
      const paths = drawnPaths(routes)
        .map((p) => `<path d="${p.d}" fill="none" stroke="${C.edge}" stroke-width="${STROKE / s}"/>` + (p.head > 0 ? `<polygon points="${arrow({ x: p.tip.x - 1, y: p.tip.y }, p.tip, len)}" fill="${C.edge}"/>` : ''))
        .join('');
      const boxes = routes.nodes.map((n) => `<rect x="${n.x - W / 2}" y="${n.y - H / 2}" width="${W}" height="${H}" rx="4" fill="${C.surface}" stroke="${C.border}" stroke-width="${1 / s}"/>`).join('');
      return `<g transform="translate(${ox},24) scale(${s}) translate(${-left},${-top})">${boxes}${paths}</g>`;
    };
    const [cx, cy] = [(k % cols) * (2 * pw + 24), Math.floor(k / cols) * (ph + 16)];
    cells.push(
      `<g transform="translate(${cx},${cy})"><rect width="${2 * pw + 8}" height="${ph}" fill="${C.canvas}"/>` +
        `<text x="6" y="16" font-size="12" fill="${C.text}">${esc(fx.name)} · ${Math.round(s * 100)}% · left: arrowheads scale (${r1(ARROW * s)}px) · right: fixed (${ARROW}px)</text>` +
        `${half(false, 0)}${half(true, pw + 8)}</g>`,
    );
    rows.push({ name: fx.name, scale: Math.round(s * 100) / 100, arrowScaled: r1(ARROW * s), textPx: r1(11 * s) });
  });
  const totalW = cols * (2 * pw + 24);
  const totalH = Math.ceil(files.length / cols) * (ph + 16);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" font-family="Segoe UI, sans-serif"><rect width="${totalW}" height="${totalH}" fill="${C.page}"/>${cells.join('')}</svg>`,
    rows,
  };
}

// ---- interactive pages ----

/** One option as a page you can use: the wheel zooms at the pointer, a drag pans. (a) accumulates a semantic scale and
 * swaps levels at the view's thresholds; (b) scales the beads level, with a toggle to the epics level; (c) crossfades. */
function interactivePage(option: 'a' | 'b' | 'c', sc: Scene): string {
  const one: Ink = { s: 1, arrows: 'scaled' };
  const beads = beadsLayer(sc, one).replace(/<path /g, '<path vector-effect="non-scaling-stroke" ');
  const epics = epicsLayer(sc);
  // (c)'s summaries are drawn at scale 1 here and re-lettered on every zoom by the script (data-px).
  const summaries = summaryLayer(sc, 1)
    .replace(/font-size="(\d+(?:\.\d+)?)"/g, 'font-size="$1" data-px="$1"')
    .replace(/<path /g, '<path vector-effect="non-scaling-stroke" ');
  const titles = {
    a: '(a) switch: Ctrl+wheel accumulates a semantic scale, then swaps level',
    b: '(b) continuous: wheel zooms the beads level at the pointer; the toggle switches level',
    c: '(c) morph: wheel zooms; epic summaries crossfade into cards',
  };
  const layers =
    option === 'a'
      ? `<g id="epics">${epics}</g><g id="beads" style="display:none">${beads}</g>`
      : option === 'b'
        ? `<g id="epics" style="display:none">${epics}</g><g id="beads">${beads}</g>`
        : `<g id="beads">${beads}</g><g id="far">${summaries}</g>`;
  const cfg = JSON.stringify({
    option,
    beads: { width: sc.beads.width, height: sc.beads.height },
    epics: { width: sc.epics.width, height: sc.epics.height },
    zin: ZOOM_IN_THRESHOLD,
    zout: ZOOM_OUT_THRESHOLD,
    far: MORPH_FAR,
    near: MORPH_NEAR,
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Zoom model ${option}</title>
<style>
  html, body { margin: 0; height: 100%; background: ${C.canvas}; color: ${C.text}; font: 13px "Segoe UI", sans-serif; overflow: hidden; }
  header { position: fixed; inset: 0 0 auto 0; height: 40px; display: flex; align-items: center; gap: 12px; padding: 0 14px; background: ${C.head}; z-index: 1; }
  header b { font-weight: 600; } header .hud { margin-left: auto; color: ${C.muted}; }
  button { background: transparent; color: inherit; border: 1px solid ${C.border}; padding: 3px 10px; font: inherit; cursor: pointer; }
  button[aria-pressed="true"] { background: #0e639c; }
  svg { position: fixed; top: 40px; left: 0; cursor: grab; }
  a { color: ${C.edge}; }
</style></head><body>
<header><b>${esc(titles[option])}</b>
${option === 'c' ? '' : '<span><button id="to-epics">Epics</button><button id="to-beads">Beads</button></span>'}
<a href="index.html">all options</a><span class="hud" id="hud"></span></header>
<svg id="view" xmlns="http://www.w3.org/2000/svg" font-family="Segoe UI, sans-serif"><g id="cam">${layers}</g></svg>
<script>
const cfg = ${cfg};
const svg = document.getElementById('view'), camEl = document.getElementById('cam'), hud = document.getElementById('hud');
const el = (id) => document.getElementById(id);
let level = cfg.option === 'a' ? 'epics' : 'beads';
let cam = { s: 1, x: 8, y: 8 }, acc = 1;
const size = () => ({ w: innerWidth, h: innerHeight - 40 });
function fitWhole(c) { const { w, h } = size(); const s = Math.min(1, (w - 16) / c.width, (h - 16) / c.height); return { s, x: (w - c.width * s) / 2, y: (h - c.height * s) / 2 }; }
function apply() {
  svg.setAttribute('width', size().w); svg.setAttribute('height', size().h);
  if (cfg.option === 'a') {
    camEl.setAttribute('transform', 'translate(' + cam.x + ',' + cam.y + ')');
    hud.textContent = level + ' level · semantic scale ' + acc.toFixed(2) + ' (switches at ' + (level === 'epics' ? '≥ ' + cfg.zin : '≤ ' + cfg.zout) + ') · drag scrolls';
  } else {
    camEl.setAttribute('transform', 'translate(' + cam.x + ',' + cam.y + ') scale(' + cam.s + ')');
    hud.textContent = level + ' level · ' + Math.round(cam.s * 100) + '% · no relayout';
  }
  if (cfg.option === 'c') {
    const t = Math.min(1, Math.max(0, (cam.s - cfg.far) / (cfg.near - cfg.far)));
    el('beads').setAttribute('opacity', t); el('far').setAttribute('opacity', 1 - t);
    el('beads').style.display = t > 0 ? '' : 'none'; el('far').style.display = t < 1 ? '' : 'none';
    for (const n of el('far').querySelectorAll('[data-px]')) n.setAttribute('font-size', n.dataset.px / cam.s);
  }
  for (const id of ['to-epics', 'to-beads']) { const b = el(id); if (b) b.setAttribute('aria-pressed', String(id === 'to-' + level)); }
}
function show(next) {
  level = next; acc = 1;
  if (el('epics')) el('epics').style.display = level === 'epics' ? '' : 'none';
  el('beads').style.display = level === 'beads' ? '' : 'none';
  cam = cfg.option === 'b' ? fitWhole(level === 'beads' ? cfg.beads : cfg.epics) : { s: 1, x: 8, y: 8 };
  if (cfg.option === 'b' && level === 'epics') cam.s = Math.min(1, cam.s);
  apply();
}
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (cfg.option === 'a') {
    if (!e.ctrlKey) { cam.y -= e.deltaY; cam.x -= e.deltaX; apply(); return; }
    acc = Math.min(2.4, Math.max(0.4, acc * (1 - e.deltaY * 0.0015)));
    if (level === 'epics' && acc >= cfg.zin) show('beads'); else if (level === 'beads' && acc <= cfg.zout) show('epics'); else apply();
    return;
  }
  const r = svg.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
  const next = Math.min(2.5, Math.max(0.05, cam.s * (1 - e.deltaY * 0.0015)));
  cam = { s: next, x: px - (px - cam.x) * next / cam.s, y: py - (py - cam.y) * next / cam.s };
  apply();
}, { passive: false });
let drag;
svg.addEventListener('pointerdown', (e) => { drag = { x: e.clientX - cam.x, y: e.clientY - cam.y }; svg.setPointerCapture(e.pointerId); });
svg.addEventListener('pointermove', (e) => { if (drag) { cam.x = e.clientX - drag.x; cam.y = e.clientY - drag.y; apply(); } });
svg.addEventListener('pointerup', () => { drag = undefined; });
for (const id of ['epics', 'beads']) { const b = el('to-' + id); if (b) b.onclick = () => show(id); }
addEventListener('resize', apply);
if (cfg.option === 'c') { cam = fitWhole({ width: cfg.beads.width + 200, height: cfg.beads.height }); apply(); } else show(level);
</script></body></html>
`;
}

function indexPage(fs_: Frame[], jump: { mean: number; max: number; offscreen: number }): string {
  const byOption = (o: string) => fs_.filter((f) => f.measure.option === o);
  const section = (o: string, title: string) =>
    `<h2>${esc(title)} <a href="${o}.html">try it</a></h2><div class="row">${byOption(o)
      .map((f) => `<figure><img src="../screenshots/${f.file}.png" alt="${esc(f.title)}"><figcaption>${esc(f.title)}<br><span>${esc(f.note)}</span></figcaption></figure>`)
      .join('')}</div>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Zoom model spike</title>
<style>
  body { margin: 0; padding: 24px; background: ${C.page}; color: ${C.text}; font: 13px/1.5 "Segoe UI", sans-serif; }
  h1 { font-size: 18px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 28px 0 8px; } a { color: ${C.edge}; }
  .row { display: flex; gap: 12px; flex-wrap: wrap; } figure { margin: 0; flex: 1 1 380px; max-width: 640px; }
  img { width: 100%; display: block; border: 1px solid #333; } figcaption span { color: ${C.muted}; }
</style></head><body>
<h1>Zoom model: the Epics/Beads switch, continuous pan and zoom, or a morph (bw-trds.9)</h1>
<p>The complex bw-demo scenario through the view's own layout (layoutEpics; layoutBeadRows "own" + routeEpicEdges), in a ${VW} × ${VH} panel.
Switching levels in (a) moves each epic ${jump.mean}px on average (at most ${jump.max}px), and ${jump.offscreen} epic row header(s) open off screen. Verdict and numbers: ../README.md.</p>
${section('a', '(a) keep the Epics/Beads switch')}
${section('b', '(b) continuous pan and zoom, switch kept as a toggle')}
${section('c', '(c) continuous zoom that morphs between levels')}
<h2>The dep-route gallery fixtures at their overview scale</h2>
<p>Each fixture fitted into a 420 × 300 panel: arrowheads that scale with the drawing (left) against ones held at 8px (right).</p>
<img src="../screenshots/gallery-overview.png" alt="gallery fixtures at overview scale">
</body></html>
`;
}

// ---- README metrics ----

function metricsBlock(sc: Scene, fr: Frame[], jump: { mean: number; max: number; offscreen: number }, gallery: { name: string; scale: number; arrowScaled: number }[]): string {
  const lines = [
    `Scenario: ${sc.beads.nodes.length} cards (${sc.chainAt.size} folded chain${sc.chainAt.size === 1 ? '' : 's'}) in ${sc.beads.groups.length} epic rows; ${sc.beads.edges.length} lines, ${sc.cross.length} of them cross-epic (${sc.crossCounts.length} epic pairs). Beads canvas ${sc.beads.width} × ${sc.beads.height}px; epics canvas ${sc.epics.width} × ${sc.epics.height}px. Panel ${VW} × ${VH}px.`,
    '',
    `Switching level in (a): each epic moves ${jump.mean}px on screen on average, at most ${jump.max}px; ${jump.offscreen} of ${sc.beads.groups.length} row headers open below the fold.`,
    '',
    '| option | frame | scale | cards in panel | epics in panel | card title on screen | arrowhead | cross-epic lines drawn as | relayouts to reach it |',
    '|---|---|---|---|---|---|---|---|---|',
    ...fr.map((f) => {
      const m = f.measure;
      const text = `${r1(m.textPx)}px${m.textPx < LEGIBLE_PX ? ' (illegible)' : ''}`;
      return `| ${m.option} | ${m.frame} | ${Math.round(m.scale * 100)}% | ${m.cards} | ${m.epics} | ${m.cards === 0 ? `— (summary text ${text})` : text} | ${m.arrowPx ? `${r1(m.arrowPx)}px` : '—'} | ${m.crossDrawn} | ${m.relayouts} |`;
    }),
    '',
    '| gallery fixture | overview scale in a 420 × 300 panel | arrowhead if it scales |',
    '|---|---|---|',
    ...gallery.map((g) => `| ${g.name} | ${Math.round(g.scale * 100)}% | ${g.arrowScaled}px |`),
  ];
  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const png = !args.includes('--no-png');
  const readme = !args.includes('--no-readme');
  const sc = await scene();
  const fr = frames(sc);
  const jump = switchJump(sc);
  const gallery = galleryFrames();

  const shots = path.join(HERE, 'screenshots');
  const pages = path.join(HERE, 'pages');
  fs.mkdirSync(shots, { recursive: true });
  fs.mkdirSync(pages, { recursive: true });
  if (png) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sharp = require('sharp');
    for (const f of fr) await sharp(Buffer.from(f.svg)).png().toFile(path.join(shots, `${f.file}.png`));
    await sharp(Buffer.from(gallery.svg)).png().toFile(path.join(shots, 'gallery-overview.png'));
  }
  for (const o of ['a', 'b', 'c'] as const) fs.writeFileSync(path.join(pages, `${o}.html`), interactivePage(o, sc));
  fs.writeFileSync(path.join(pages, 'index.html'), indexPage(fr, jump));

  for (const f of fr) {
    const m = f.measure;
    console.log(`${f.file}: scale ${m.scale}, ${m.cards} cards, ${m.epics} epics, text ${r1(m.textPx)}px, cross-epic as ${m.crossDrawn}, relayouts ${m.relayouts}`);
  }
  // Timings go to the console only, so a rerun leaves README.md unchanged.
  console.log(`layout: epics ${sc.epicLayoutMs}ms, beads + routing ${sc.beadLayoutMs}ms`);
  console.log(`switch jump: mean ${jump.mean}px, max ${jump.max}px, ${jump.offscreen} row header(s) off screen`);
  for (const g of gallery.rows) console.log(`gallery ${g.name}: overview ${g.scale}, scaled arrowhead ${g.arrowScaled}px`);

  if (readme) {
    const file = path.join(HERE, 'README.md');
    const text = fs.readFileSync(file, 'utf8');
    const block = `<!-- metrics:start -->\n${metricsBlock(sc, fr, jump, gallery.rows)}\n<!-- metrics:end -->`;
    const next = text.replace(/<!-- metrics:start -->[\s\S]*<!-- metrics:end -->/, block);
    if (next === text && !text.includes(block)) throw new Error('README.md has no metrics markers');
    fs.writeFileSync(file, next);
  }
  console.log(`wrote ${fr.length} frame(s)${png ? ' + gallery-overview.png' : ''} to ${shots}, pages to ${pages}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
