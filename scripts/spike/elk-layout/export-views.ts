/**
 * bw-pwtv: export the complex bw-demo scenario as one JSON file for the design sketches: every open bead with its
 * state look, the epics, and two elkjs layouts of the whole store without state columns (A.1): epics only (beads with
 * no epic grouped as "Other"), and beads inside their epic groups. Pure: no vscode, no bead store.
 *
 *   node scripts/spike/elk-layout/run.js --entry export-views.ts [out.json]
 */
import * as fs from 'fs';
import * as path from 'path';
import ELK from 'elkjs/lib/elk.bundled.js';
import { Issue } from '../../../src/backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../src/dispatch/model/dispatch';
import { cardLook } from '../../../src/views/dispatchGraphModel';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { complexScenario } = require('../../seed-bw-demo-complex.js');

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-16T00:00:00Z');
const OTHER = 'other';

/** Codicon name -> a plain glyph the sketches can draw without the icon font. */
const GLYPH: Record<string, string> = {
  'circle-large-outline': '○', 'circle-slash': '⊘', sync: '⟳', refresh: '↻', question: '?', error: '!',
  'git-pull-request': '⇄', 'git-merge': '⇄', clock: '◷', watch: '◷', 'debug-disconnect': '⌁', person: '◉',
  edit: '✎', lock: '⊡', beaker: '◈', trash: '⌫', 'link-external': '↗', check: '✓',
};

function issues(): Issue[] {
  const { beads, deps } = complexScenario() as {
    beads: { id: string; title: string; type: string; epic?: string; status?: string; priority: string; labels?: string[]; acceptance?: string }[];
    deps: { id: string; on: string; type: string }[];
  };
  return beads.map((b) => ({
    id: b.id, title: b.title, status: b.status ?? 'open', priority: Number(b.priority), issueType: b.type,
    acceptanceCriteria: b.acceptance ?? '', createdAt: '2026-10-09T00:00:00Z', updatedAt: '2026-10-09T00:00:00Z',
    ...(b.epic ? { parent: b.epic } : {}), ...(b.labels ? { labels: b.labels } : {}),
    dependencies: deps.filter((d) => d.id === b.id).map((d) => ({ dependsOnId: d.on, type: d.type })),
  })) as Issue[];
}

const elk = new ELK();
const BASE = {
  'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX', 'elk.spacing.edgeNode': '10', 'elk.spacing.edgeEdge': '6',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '6', 'elk.layered.spacing.edgeNodeBetweenLayers': '10',
};
type Pt = { x: number; y: number };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pts = (e: any, dx = 0, dy = 0): Pt[] => {
  const s = e.sections[0];
  return [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p: Pt) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) }));
};

async function main() {
  const out = path.resolve(process.argv[2] ?? 'out/views-data.json');
  const model = deriveDispatch({ issues: issues(), liveSessions: new Set(), now: NOW }, PREFS);
  const epicIds = new Set(model.epics.map((e) => e.id));
  const groupOf = (epicId?: string) => (epicId && epicIds.has(epicId) ? epicId : OTHER);

  const beads = model.items.map((i) => {
    const look = cardLook(i);
    return {
      id: i.id, title: i.title, epic: groupOf(i.epicId), state: i.state, group: i.group, attention: i.attention,
      glyph: GLYPH[look.icon] ?? '•', word: look.word, depth: i.depth, unmet: i.unmet, unblockCount: i.unblockCount,
    };
  });
  const ids = new Set(beads.map((b) => b.id));
  const edges = beads.flatMap((b) => b.unmet.filter((u) => ids.has(u)).map((u) => ({ from: u, to: b.id })));
  // Steps until a bead can start: the longest chain of open blockers. The model's `depth` stops at 2 (graph.ts).
  const stepMemo = new Map<string, number>();
  const stepsOf = (id: string, seen = new Set<string>()): number => {
    if (stepMemo.has(id)) return stepMemo.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const mine = beads.find((b) => b.id === id)!.unmet.filter((u) => ids.has(u));
    const s = mine.length === 0 ? 0 : 1 + Math.max(...mine.map((u) => stepsOf(u, seen)));
    stepMemo.set(id, s);
    return s;
  };
  for (const b of beads) (b as typeof b & { steps: number }).steps = stepsOf(b.id);
  const closed = model.closedItems.map((c) => ({ id: c.id, epic: groupOf(c.epicId) }));
  const groups = [...model.epics.map((e) => ({ id: e.id, title: e.title })), { id: OTHER, title: 'Other (no epic)' }]
    .map((g) => {
      const own = beads.filter((b) => b.epic === g.id);
      const count = (pred: (b: (typeof beads)[number]) => boolean) => own.filter(pred).length;
      return {
        ...g, open: own.length, done: closed.filter((c) => c.epic === g.id).length,
        needsYou: count((b) => b.attention === 'act'), working: count((b) => b.group === 'system' || b.group === 'queue'),
        ready: count((b) => b.group === 'ready'), blocked: count((b) => b.group === 'blocked'), plan: count((b) => b.group === 'plan'),
        longest: Math.max(0, ...own.map((b) => (b as typeof b & { steps: number }).steps)),
      };
    })
    .filter((g) => g.open + g.done > 0);

  // LoD 1: epics only, edges aggregated with a count.
  const agg = new Map<string, number>();
  for (const e of edges) {
    const [a, b] = [beads.find((x) => x.id === e.from)!.epic, beads.find((x) => x.id === e.to)!.epic];
    if (a !== b) agg.set(`${a}>${b}`, (agg.get(`${a}>${b}`) ?? 0) + 1);
  }
  const g1 = await elk.layout({
    id: 'root',
    layoutOptions: { ...BASE, 'elk.spacing.nodeNode': '28', 'elk.layered.spacing.nodeNodeBetweenLayers': '70', 'elk.padding': '[top=20,left=20,bottom=20,right=20]' },
    children: groups.map((g) => ({ id: g.id, width: 230, height: 96 })),
    edges: [...agg].map(([k]) => ({ id: k, sources: [k.split('>')[0]], targets: [k.split('>')[1]] })),
  });
  const lodEpic = {
    width: Math.round(g1.width!), height: Math.round(g1.height!),
    nodes: g1.children!.map((c) => ({ id: c.id, x: Math.round(c.x!), y: Math.round(c.y!), w: 230, h: 96 })),
    edges: (g1.edges ?? []).map((e) => ({ from: e.id.split('>')[0], to: e.id.split('>')[1], count: agg.get(e.id)!, points: pts(e) })),
  };

  // LoD 2: beads inside their epic groups, every edge drawn (hierarchical layout so cross-epic edges route too).
  const CW = 128, CH = 30;
  const g2 = await elk.layout({
    id: 'root',
    layoutOptions: { ...BASE, 'elk.hierarchyHandling': 'INCLUDE_CHILDREN', 'elk.spacing.nodeNode': '22', 'elk.layered.spacing.nodeNodeBetweenLayers': '44', 'elk.padding': '[top=16,left=16,bottom=16,right=16]' },
    children: groups.filter((g) => g.open > 0).map((g) => ({
      id: `g:${g.id}`,
      layoutOptions: { 'elk.padding': '[top=34,left=10,bottom=10,right=10]', 'elk.spacing.nodeNode': '8', 'elk.layered.spacing.nodeNodeBetweenLayers': '26' },
      children: beads.filter((b) => b.epic === g.id).map((b) => ({ id: b.id, width: CW, height: CH })),
    })),
    edges: edges.map((e) => ({ id: `${e.from}>${e.to}`, sources: [e.from], targets: [e.to] })),
  });
  const nodes: { id: string; x: number; y: number; w: number; h: number }[] = [];
  const boxes: { id: string; x: number; y: number; w: number; h: number }[] = [];
  const groupAt = new Map<string, { x: number; y: number }>();
  for (const g of g2.children!) {
    for (const c of g.children ?? []) groupAt.set(c.id, { x: g.x!, y: g.y! });
    boxes.push({ id: g.id.slice(2), x: Math.round(g.x!), y: Math.round(g.y!), w: Math.round(g.width!), h: Math.round(g.height!) });
    for (const c of g.children ?? []) nodes.push({ id: c.id, x: Math.round(g.x! + c.x!), y: Math.round(g.y! + c.y!), w: CW, h: CH });
  }
  // Edges are reported in the coordinates of the container ELK put them in; find each edge wherever it landed.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const placed: { from: string; to: string; points: Pt[] }[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collect = (n: any, dx: number, dy: number) => {
    for (const e of n.edges ?? []) {
      const [from, to] = e.id.split('>');
      // ELK reports an edge's points relative to the lowest common ancestor of its two ends, wherever the edge was
      // declared: an edge inside one epic is relative to that epic's box (checked: 50 of 60 were off before this).
      const [ga, gb] = [groupAt.get(from), groupAt.get(to)];
      const inOne = ga && gb && ga.x === gb.x && ga.y === gb.y;
      placed.push({ from, to, points: pts(e, dx + (inOne ? ga.x : 0), dy + (inOne ? ga.y : 0)) });
    }
    for (const c of n.children ?? []) if (c.id.startsWith('g:')) collect(c, dx + c.x, dy + c.y);
  };
  collect(g2, 0, 0);
  const lodBead = { width: Math.round(g2.width!), height: Math.round(g2.height!), groups: boxes, nodes, edges: placed };

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ groups, beads, edges, lodEpic, lodBead }));
  console.log(`${beads.length} open beads, ${edges.length} edges, ${groups.length} groups; epic LoD ${lodEpic.width}x${lodEpic.height}, bead LoD ${lodBead.width}x${lodBead.height}; wrote ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
