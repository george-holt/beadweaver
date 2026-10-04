import { esc } from './html';
import { Graph, GraphNode, GraphState } from './graphModel';

const W = 220;
const H = 48;
const GX = 90;
const GY = 18;
const PAD = 20;

const STATES: [GraphState, string, string][] = [
  ['draft', 'draft', '#8a8a8a'],
  ['blocked', 'blocked', '#6b7280'],
  ['eligible', 'eligible', '#2e8b57'],
  ['running', 'running', '#2f6fd1'],
  ['needs-input', 'needs input', '#d18b2f'],
  ['failed', 'failed', '#c93c3c'],
  ['needs-merge', 'awaiting merge', '#8a4fc9'],
  ['human', 'human-owned', '#2f9fa8'],
];
const LABEL = new Map(STATES.map(([s, l]) => [s, l]));

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  .muted { color: var(--vscode-descriptionForeground); }
  .legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 8px 0 12px; }
  .legend span { display: inline-flex; align-items: center; gap: 5px; }
  .swatch { width: 14px; height: 14px; border-radius: 3px; display: inline-block; }
  .swatch.conflict { background: none; border: 2px dashed #e5484d; }
  svg { max-width: 100%; height: auto; }
  svg text { font-family: var(--vscode-font-family); fill: #fff; }
  .node rect { stroke: rgba(0,0,0,.35); stroke-width: 1; }
  .node .id { font-size: 11px; font-family: var(--vscode-editor-font-family); font-weight: bold; }
  .node .title, .node .state { font-size: 11px; }
  .node.has-conflict rect { stroke: #e5484d; stroke-width: 3; }
  .edge { fill: none; stroke: var(--vscode-foreground); stroke-opacity: .55; stroke-width: 1.5; }
  .conflict { stroke: #e5484d; stroke-width: 2; stroke-dasharray: 6 4; fill: none; }
  ${STATES.map(([s, , c]) => `.state-${s} rect { fill: ${c}; }`).join('\n  ')}
  ul.conflicts { padding-left: 1.4em; }
  code { font-family: var(--vscode-editor-font-family); }
`;

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Static page, no script: bead titles and globs are data from the store, so nothing here may execute. */
export function renderGraph(graph: Graph): string {
  if (graph.nodes.length === 0) {
    return page('<p class="muted">No open beads.</p>');
  }
  const rowOf = new Map<string, number>();
  const perLayer = new Map<number, number>();
  for (const n of graph.nodes) {
    const row = perLayer.get(n.layer) ?? 0;
    perLayer.set(n.layer, row + 1);
    rowOf.set(n.id, row);
  }
  const pos = new Map(graph.nodes.map((n) => [n.id, { x: PAD + n.layer * (W + GX), y: PAD + rowOf.get(n.id)! * (H + GY) }]));
  const layers = Math.max(...graph.nodes.map((n) => n.layer)) + 1;
  const rows = Math.max(...perLayer.values());
  const width = PAD * 2 + layers * W + (layers - 1) * GX;
  const height = PAD * 2 + rows * H + (rows - 1) * GY;

  const edges = graph.edges
    .map((e) => {
      const a = pos.get(e.from)!;
      const b = pos.get(e.to)!;
      const x1 = a.x + W;
      const y1 = a.y + H / 2;
      const x2 = b.x;
      const y2 = b.y + H / 2;
      const mx = (x1 + x2) / 2;
      return `<path class="edge" data-from="${esc(e.from)}" data-to="${esc(e.to)}" d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}"><title>${esc(e.from)} blocks ${esc(e.to)}</title></path>`;
    })
    .join('\n');

  const conflicts = graph.conflicts
    .map((c) => {
      const a = pos.get(c.a)!;
      const b = pos.get(c.b)!;
      return `<line class="conflict" data-a="${esc(c.a)}" data-b="${esc(c.b)}" x1="${a.x + W / 2}" y1="${a.y + H / 2}" x2="${b.x + W / 2}" y2="${b.y + H / 2}"><title>${esc(c.a)} and ${esc(c.b)} overlap: ${esc(c.globs[0])} / ${esc(c.globs[1])}</title></line>`;
    })
    .join('\n');

  const nodes = graph.nodes.map((n) => node(n, pos.get(n.id)!)).join('\n');

  const legend = STATES.map(([, l, c]) => `<span><i class="swatch" style="background:${c}"></i>${esc(l)}</span>`).join('');
  const list = graph.conflicts.length
    ? `<h2>Footprint conflicts (${graph.conflicts.length})</h2>
<ul class="conflicts">${graph.conflicts
        .map((c) => `<li><code>${esc(c.a)}</code> and <code>${esc(c.b)}</code>: <code>${esc(c.globs[0])}</code> overlaps <code>${esc(c.globs[1])}</code></li>`)
        .join('')}</ul>`
    : '<p class="muted">No footprint conflicts between open beads.</p>';

  return page(`<div class="legend">${legend}<span><i class="swatch conflict"></i>footprint conflict</span></div>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Bead dependency graph">
${edges}
${conflicts}
${nodes}
</svg>
${list}`);
}

function node(n: GraphNode, p: { x: number; y: number }): string {
  const warn = n.conflicts.length ? ' ⚠' : '';
  const conflictNote = n.conflicts.length ? `; footprint conflicts with ${n.conflicts.join(', ')}` : '';
  return `<g class="node state-${n.state}${n.conflicts.length ? ' has-conflict' : ''}" data-id="${esc(n.id)}" transform="translate(${p.x},${p.y})">
<title>${esc(n.id)} ${esc(n.title)} (${esc(LABEL.get(n.state))}${esc(conflictNote)})</title>
<rect width="${W}" height="${H}" rx="6"/>
<text class="id" x="8" y="16">${esc(n.id)}${warn}</text>
<text class="state" x="${W - 8}" y="16" text-anchor="end">${esc(LABEL.get(n.state))}</text>
<text class="title" x="8" y="35">${esc(clip(n.title, 34))}</text>
</g>`;
}

function page(body: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>Beadweaver Graph</title>
<style>${STYLE}</style></head>
<body>
<h1>Graph</h1>
<p class="muted">Open beads. Arrows run from a blocker to the bead waiting on it.</p>
${body}
</body></html>`;
}
