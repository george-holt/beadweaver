/**
 * Spike bw-zahq: lay out the complex bw-demo scenario's per-epic graphs two ways — today's (layoutLanes +
 * routeEdge) and elkjs layered with the state columns as partitions — and write a side-by-side HTML page plus
 * per-graph metrics (crossings, edges through cards, overlapping edge length, canvas size, layout time).
 * No vscode, no DOM, no bead store: the scenario is the seed script's in-memory fixture.
 *
 *   node scripts/spike/elk-layout/run.js [outDir]
 */
import * as fs from 'fs';
import * as path from 'path';
import ELK from 'elkjs/lib/elk.bundled.js';
import { Issue } from '../../../src/backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../src/dispatch/model/dispatch';
import { CARD_H, CARD_W, LanesView, buildLanesView, laneInputs, layoutLanes } from '../../../src/views/dispatchGraphModel';
import { routeEdge } from '../../../src/views/dispatchEdges';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { complexScenario } = require('../../seed-bw-demo-complex.js');

type Pt = { x: number; y: number };
type Box = { id: string; x: number; y: number; col: number; title: string };
type Drawn = { width: number; height: number; cards: Box[]; edges: { from: string; to: string; pts: Pt[]; d: string }[]; ms: number };

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-16T00:00:00Z');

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

/** Sample a path of `M`, `L` and `C` commands (as routeEdge emits) into a polyline about 1px apart. */
function sampleSvgPath(d: string): Pt[] {
  const nums = d.match(/[MLC]|-?\d+(?:\.\d+)?/g)!;
  const out: Pt[] = [];
  let i = 0;
  let at: Pt = { x: 0, y: 0 };
  while (i < nums.length) {
    const cmd = nums[i++];
    const take = (): Pt => ({ x: Number(nums[i++]), y: Number(nums[i++]) });
    if (cmd === 'M') {
      at = take();
      out.push(at);
    } else if (cmd === 'L') {
      const b = take();
      out.push(...line(at, b));
      at = b;
    } else {
      const [p1, p2, p3] = [take(), take(), take()];
      const n = Math.max(2, Math.ceil(Math.hypot(p3.x - at.x, p3.y - at.y)));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const u = 1 - t;
        const f = (a: number, b: number, c: number, e: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * e;
        out.push({ x: f(at.x, p1.x, p2.x, p3.x), y: f(at.y, p1.y, p2.y, p3.y) });
      }
      at = p3;
    }
  }
  return out;
}

function line(a: Pt, b: Pt): Pt[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
  return Array.from({ length: n }, (_, k) => ({ x: a.x + ((b.x - a.x) * (k + 1)) / n, y: a.y + ((b.y - a.y) * (k + 1)) / n }));
}

function today(view: LanesView): Drawn {
  const t0 = performance.now();
  const layout = layoutLanes(laneInputs(view, false));
  const edges = view.edges
    .filter((e) => layout.cards.has(e.from) && layout.cards.has(e.to))
    .map((e) => {
      const r = routeEdge(e.from, e.to, layout.cards);
      return { from: e.from, to: e.to, d: r.d, pts: sampleSvgPath(r.d) };
    });
  const ms = performance.now() - t0;
  const lane = view.lanes[0];
  const cards: Box[] = [];
  lane.columns.forEach((col, c) => col.forEach((x) => cards.push({ id: x.id, title: x.title, col: c, ...layout.cards.get(x.id)! })));
  lane.plan.forEach((x) => cards.push({ id: x.id, title: x.title, col: 4, ...layout.cards.get(x.id)! }));
  return { width: layout.width, height: layout.height, cards, edges, ms };
}

const elk = new ELK();

async function elkLayout(view: LanesView): Promise<Drawn> {
  const lane = view.lanes[0];
  const nodes: Box[] = [];
  lane.columns.forEach((col, c) => col.forEach((x) => nodes.push({ id: x.id, title: x.title, col: c, x: 0, y: 0 })));
  lane.plan.forEach((x) => nodes.push({ id: x.id, title: x.title, col: 4, x: 0, y: 0 }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = view.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  const t0 = performance.now();
  const g = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.partitioning.activate': 'true',
      'elk.padding': '[top=16,left=16,bottom=16,right=16]',
      'elk.spacing.nodeNode': '24',
      'elk.layered.spacing.nodeNodeBetweenLayers': '56',
      'elk.spacing.edgeNode': '12',
      'elk.spacing.edgeEdge': '8',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '8',
      'elk.layered.spacing.edgeNodeBetweenLayers': '12',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      // ELK_WRAP=1: fold a long chain into rows at roughly this width:height, instead of one very wide row.
      ...(process.env.ELK_WRAP ? { 'elk.layered.wrapping.strategy': process.env.ELK_WRAP_STRATEGY ?? 'SINGLE_EDGE', 'elk.aspectRatio': process.env.ELK_WRAP } : {}),
    },
    children: nodes.map((n) => ({ id: n.id, width: CARD_W, height: CARD_H, layoutOptions: { 'elk.partitioning.partition': String(n.col) } })),
    edges: edges.map((e) => ({ id: `${e.from}>${e.to}`, sources: [e.from], targets: [e.to] })),
  });
  const ms = performance.now() - t0;
  const at = new Map(g.children!.map((c) => [c.id, c]));
  const cards = nodes.map((n) => ({ ...n, x: at.get(n.id)!.x!, y: at.get(n.id)!.y! }));
  const drawn = (g.edges ?? []).map((e) => {
    const s = e.sections![0];
    const corners = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint];
    const [from, to] = e.id.split('>');
    const pts = [corners[0], ...corners.slice(1).flatMap((p, k) => line(corners[k], p))];
    return { from, to, pts, d: rounded(corners, 6) };
  });
  return { width: g.width!, height: g.height!, cards, edges: drawn, ms };
}

/** An orthogonal polyline with its corners rounded by `r` (quadratic), for a softer look like today's curves. */
function rounded(p: Pt[], r: number): string {
  let d = `M ${p[0].x} ${p[0].y}`;
  for (let k = 1; k < p.length - 1; k++) {
    const [a, b, c] = [p[k - 1], p[k], p[k + 1]];
    const rr = Math.min(r, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    const toward = (q: Pt, len: number): Pt => {
      const L = Math.hypot(q.x - b.x, q.y - b.y) || 1;
      return { x: b.x + ((q.x - b.x) * len) / L, y: b.y + ((q.y - b.y) * len) / L };
    };
    const s = toward(a, rr);
    const e = toward(c, rr);
    d += ` L ${s.x} ${s.y} Q ${b.x} ${b.y} ${e.x} ${e.y}`;
  }
  const last = p[p.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

function segIntersect(a: Pt, b: Pt, c: Pt, d: Pt): Pt | undefined {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (Math.abs(den) < 1e-9) return undefined;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t > 0 && t < 1 && u > 0 && u < 1 ? { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) } : undefined;
}

const near = (p: Pt, q: Pt, r: number) => Math.abs(p.x - q.x) <= r && Math.abs(p.y - q.y) <= r;

/** Crossings between edges that share no endpoint; edges passing through a card other than their own two; length (px) where two edges sharing no endpoint run within 1.5px of each other. */
function metrics(g: Drawn) {
  let crossings = 0;
  let overlap = 0;
  let overlapPairs = 0;
  for (let i = 0; i < g.edges.length; i++) {
    for (let j = i + 1; j < g.edges.length; j++) {
      const [A, B] = [g.edges[i], g.edges[j]];
      if (A.from === B.from || A.from === B.to || A.to === B.from || A.to === B.to) continue;
      const found: Pt[] = [];
      for (let k = 1; k < A.pts.length; k++) {
        for (let m = 1; m < B.pts.length; m++) {
          const x = segIntersect(A.pts[k - 1], A.pts[k], B.pts[m - 1], B.pts[m]);
          if (x && !found.some((f) => near(f, x, 4))) found.push(x);
        }
      }
      let shared = 0;
      for (const p of A.pts) if (B.pts.some((q) => near(p, q, 1.5))) shared++;
      crossings += found.length;
      if (shared > 10) {
        overlap += shared;
        overlapPairs++;
      }
    }
  }
  let throughCards = 0;
  for (const e of g.edges) {
    const hit = g.cards.some(
      (c) => c.id !== e.from && c.id !== e.to && e.pts.some((p) => p.x > c.x + 1 && p.x < c.x + CARD_W - 1 && p.y > c.y + 1 && p.y < c.y + CARD_H - 1),
    );
    if (hit) throughCards++;
  }
  return { cards: g.cards.length, edges: g.edges.length, crossings, throughCards, overlapPairs, overlapPx: overlap, width: Math.round(g.width), height: Math.round(g.height), ms: Number(g.ms.toFixed(1)) };
}

const COL = ['Ready', 'In flight', 'Next', 'Later', 'Needs planning'];
const FILL = ['#2e7d32', '#1565c0', '#6a1b9a', '#5d4037', '#616161'];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function svg(g: Drawn): string {
  const cards = g.cards
    .map(
      (c) =>
        `<g><rect x="${c.x}" y="${c.y}" width="${CARD_W}" height="${CARD_H}" rx="6" fill="#fff" stroke="${FILL[c.col]}" stroke-width="2"/>` +
        `<rect x="${c.x}" y="${c.y}" width="6" height="${CARD_H}" rx="3" fill="${FILL[c.col]}"/>` +
        `<text x="${c.x + 14}" y="${c.y + 20}" font-size="12" font-weight="600" fill="#222">${esc(c.id)} · ${COL[c.col]}</text>` +
        `<text x="${c.x + 14}" y="${c.y + 40}" font-size="12" fill="#444">${esc(c.title.slice(0, 30))}</text></g>`,
    )
    .join('');
  const edges = g.edges.map((e) => `<path d="${e.d}" fill="none" stroke="#c2410c" stroke-width="1.5" opacity="0.85"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${g.width}" height="${g.height}" viewBox="0 0 ${g.width} ${g.height}">${edges}${cards}</svg>`;
}

async function main() {
  const out = path.resolve(process.argv[2] ?? 'out/elk-spike');
  fs.mkdirSync(out, { recursive: true });
  const model = deriveDispatch({ issues: issues(), liveSessions: new Set(), now: NOW }, PREFS);
  const rows: object[] = [];
  let html = '<!doctype html><meta charset="utf-8"><title>ELK spike</title><body style="font-family:sans-serif;background:#f4f4f4">';
  const all = buildLanesView(model, {});
  for (const epic of model.epics) {
    // One epic's lane at a time (the product no longer narrows the graph to one epic, bw-dmsk).
    const view = { ...all, lanes: all.lanes.filter((l) => l.id === epic.id) };
    if (view.lanes.length === 0 || view.lanes[0].columns.flat().length + view.lanes[0].plan.length === 0) continue;
    const [a, b] = [today(view), await elkLayout(view)];
    const [ma, mb] = [metrics(a), metrics(b)];
    rows.push({ epic: epic.id, layout: 'today', ...ma }, { epic: epic.id, layout: 'elk', ...mb });
    fs.writeFileSync(path.join(out, `${epic.id}-today.svg`), svg(a));
    fs.writeFileSync(path.join(out, `${epic.id}-elk.svg`), svg(b));
    const caption = (m: ReturnType<typeof metrics>) => `crossings ${m.crossings} · through cards ${m.throughCards} · overlapping pairs ${m.overlapPairs} · ${m.width}×${m.height}`;
    const section =
      `<h2>${esc(epic.id)} — ${esc(epic.title)}</h2><div style="display:flex;gap:24px;align-items:flex-start">` +
      `<figure><figcaption>Today: ${caption(ma)}</figcaption>${svg(a)}</figure><figure><figcaption>elkjs: ${caption(mb)}</figcaption>${svg(b)}</figure></div>`;
    html += section;
    fs.writeFileSync(path.join(out, `${epic.id}.html`), `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;background:#f4f4f4;margin:8px">${section}`);
  }
  fs.writeFileSync(path.join(out, 'index.html'), html);
  fs.writeFileSync(path.join(out, 'metrics.json'), JSON.stringify(rows, null, 2));
  console.table(rows);
  console.log(`wrote ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
