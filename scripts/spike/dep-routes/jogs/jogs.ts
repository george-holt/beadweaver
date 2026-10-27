// Spike bw-trds.5 (bundled and run by run.js): routes every dep-route fixture four ways -- today's router, (a) snap,
// (b) minimum jog, (c) both -- prints each variant's jog counts and rule-check failures, and writes the four side by
// side per fixture, drawn the way the dep-route gallery (scripts/edges/dep-gallery.js) draws them.
//
//   node scripts/spike/dep-routes/jogs/run.js [--tolerance N] [--only <fixture>] [--no-png] [--no-readme]
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_ROUTER_OPTIONS, DepRoutes, RouterGraph, RouterNode, routeDependencies } from '../../../../src/views/depRouter';
import { ROUTE_RULES, RouteCheck, checkRoutes, drawnPaths } from '../../../../src/views/depRouteChecks';
import { JogStats, SHARP, WOBBLE, jogStats } from './metrics';
import { routeDependencies as routeWithMinJog } from './router';
import { snapGraph } from './snap';

interface Fixture extends RouterGraph {
  name: string;
  nodeWidth: number;
  nodeHeight: number;
  nodes: RouterNode[];
}

interface Result {
  variant: string;
  routes: DepRoutes;
  check: RouteCheck;
  jogs: JogStats;
  /** Beads snap moved, by id, with their original y. */
  moved: Map<string, number>;
  maxMove: number;
}

const ROOT = process.cwd();
const HERE = path.join(ROOT, 'scripts', 'spike', 'dep-routes', 'jogs');
const FIXTURES = path.join(ROOT, 'src', 'test', 'fixtures', 'edges');
const CORNER = DEFAULT_ROUTER_OPTIONS.corner;
const MIN_JOG = 2 * CORNER;
const SNAP_GAP = 20;

const VARIANTS = [
  { key: 'base', title: "today's router" },
  { key: 'a', title: '(a) snap near-aligned beads' },
  { key: 'b', title: `(b) minimum jog ${MIN_JOG}px` },
  { key: 'c', title: '(c) snap + minimum jog' },
] as const;

const COLOR = {
  page: '#181818',
  text: '#cccccc',
  muted: '#9d9d9d',
  canvas: '#0f0f0f',
  box: '#1e1e1e',
  boxStroke: '#5a5a5a',
  ghost: '#6a6a6a',
  label: '#e0e0e0',
  line: '#4fc1ff',
  shared: '#9cdcfe',
  junction: '#ffffff',
  wobble: '#f0a000',
  pass: '#89d185',
  fail: '#f48771',
};
const PAD = 24;
const TITLE = 28;

const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function parseArgs(argv: string[]) {
  // 24px (three quarters of a bead's height) beat 16px on every fixture: README "Snap tolerance".
  const args = { tolerance: 24, only: undefined as string | undefined, png: true, readme: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--tolerance') args.tolerance = Number(argv[++i]);
    else if (a === '--only') args.only = argv[++i];
    else if (a === '--no-png') args.png = false;
    else if (a === '--no-readme') args.readme = false;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!Number.isFinite(args.tolerance)) throw new Error('--tolerance takes a number');
  return args;
}

function loadFixtures(): Fixture[] {
  return fs
    .readdirSync(FIXTURES)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(FIXTURES, f), 'utf8')));
}

/** The same geometry, to 1e-6: router.ts with minJog 0 must be today's router. */
function sameGeometry(a: DepRoutes, b: DepRoutes): boolean {
  const pa = drawnPaths(a);
  const pb = drawnPaths(b);
  if (pa.length !== pb.length) return false;
  return pa.every((p, i) => {
    const q = pb[i];
    const pts = (r: typeof p) => r.pieces.flatMap((piece) => (piece.kind === 'L' ? [piece.a, piece.b] : [piece.a, piece.b, piece.c]));
    const x = pts(p);
    const y = pts(q);
    return p.kind === q.kind && x.length === y.length && x.every((v, k) => Math.abs(v.x - y[k].x) < 1e-6 && Math.abs(v.y - y[k].y) < 1e-6);
  });
}

function runVariants(f: Fixture, tolerance: number): Result[] {
  const options = { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight };
  const snapped = snapGraph(f, { ...options, tolerance, gap: SNAP_GAP });
  const moved = new Map(f.nodes.filter((n) => snapped.graph.nodes.find((m) => m.id === n.id)!.y !== n.y).map((n) => [n.id, n.y]));
  const make = (variant: string, graph: RouterGraph, routes: DepRoutes, snap: boolean): Result => ({
    variant,
    routes,
    check: checkRoutes(graph, routes, options),
    jogs: jogStats(routes, CORNER),
    moved: snap ? moved : new Map(),
    maxMove: snap ? snapped.maxMove : 0,
  });
  return [
    make('base', f, routeDependencies(f, options), false),
    make('a', snapped.graph, routeDependencies(snapped.graph, options), true),
    make('b', f, routeWithMinJog(f, { ...options, minJog: MIN_JOG }), false),
    make('c', snapped.graph, routeWithMinJog(snapped.graph, { ...options, minJog: MIN_JOG }), true),
  ];
}

/** One variant's drawing, its top-left at (ox, oy), at actual size. */
function drawing(f: Fixture, r: Result, title: string): { body: string; width: number; height: number } {
  const W = f.nodeWidth;
  const H = f.nodeHeight;
  const { routes } = r;
  const b = routes.bounds;
  const left = Math.min(b.left, ...routes.nodes.map((n) => n.x - W / 2)) - PAD;
  const top = Math.min(b.top, ...routes.nodes.map((n) => n.y - H / 2), ...[...r.moved.values()].map((y) => y - H / 2)) - PAD - TITLE;
  const right = Math.max(b.right, ...routes.nodes.map((n) => n.x + W / 2)) + PAD;
  const bottom = Math.max(b.bottom, ...routes.nodes.map((n) => n.y + H / 2), ...[...r.moved.values()].map((y) => y + H / 2)) + PAD;
  const width = Math.ceil(right - left);
  const height = Math.ceil(bottom - top);
  const ghosts = routes.nodes
    .filter((n) => r.moved.has(n.id))
    .map((n) => `<rect x="${n.x - W / 2}" y="${r.moved.get(n.id)! - H / 2}" width="${W}" height="${H}" rx="4" fill="none" stroke="${COLOR.ghost}" stroke-dasharray="3 3"><title>${esc(n.id)} before snap</title></rect>`);
  const boxes = routes.nodes.map(
    (n) =>
      `<g><title>${esc(n.id)}</title><rect x="${n.x - W / 2}" y="${n.y - H / 2}" width="${W}" height="${H}" rx="4" fill="${COLOR.box}" stroke="${COLOR.boxStroke}"/>` +
      `<text x="${n.x}" y="${n.y + 4}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="11" fill="${COLOR.label}">${esc(n.id)}</text></g>`,
  );
  const paths = drawnPaths(routes);
  const lines = paths.map((p) => {
    const name = p.kind === 'branch' ? `${p.source} -> ${p.target}` : `${p.kind} of ${p.target} (${p.members.length})`;
    return `<path d="${p.d}" fill="none" stroke="${p.kind === 'branch' ? COLOR.line : COLOR.shared}" stroke-width="1.5" stroke-linejoin="round"><title>${esc(name)}</title></path>`;
  });
  const heads = paths
    .filter((p) => p.head > 0)
    .map((p) => `<path d="M${p.tip.x},${p.tip.y}L${p.tip.x - p.head},${p.tip.y - p.head / 2}L${p.tip.x - p.head},${p.tip.y + p.head / 2}Z" fill="${p.kind === 'branch' ? COLOR.line : COLOR.shared}"/>`);
  const dots = routes.junctions.map((j) => `<circle cx="${j.x}" cy="${j.y}" r="2.5" fill="${COLOR.junction}"/>`);
  const wobbles = r.jogs.wobbles.map(
    (j) => `<circle cx="${j.x}" cy="${(j.y1 + j.y2) / 2}" r="11" fill="none" stroke="${COLOR.wobble}" stroke-width="1.5"><title>wobble ${j.length.toFixed(1)}px: ${esc(j.path)}</title></circle>`,
  );
  const fails = r.check.violations.length;
  const caption =
    `<text x="${left + PAD}" y="${top + 20}" font-family="Segoe UI, sans-serif" font-size="14" fill="${COLOR.text}">${esc(title)} ` +
    `<tspan fill="${COLOR.muted}">· ${r.jogs.wobbles.length} wobbles · ${r.jogs.short.length} short jogs · ${r.jogs.sharp} sharp corners · ${r.routes.detours} detours</tspan> ` +
    `<tspan fill="${fails ? COLOR.fail : COLOR.pass}">· ${fails ? `${fails} rule failures` : 'rules pass'}</tspan></text>`;
  const body =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}">` +
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="${COLOR.canvas}"/>` +
    `${caption}${ghosts.join('')}${boxes.join('')}${lines.join('')}${heads.join('')}${dots.join('')}${wobbles.join('')}</svg>`;
  return { body, width, height };
}

/** The four drawings in a 2x2 grid, as one SVG (for the PNG). */
function grid(cells: { body: string; width: number; height: number }[]): string {
  const w = Math.max(...cells.map((c) => c.width));
  const h = Math.max(...cells.map((c) => c.height));
  const gap = 12;
  const inner = cells.map((c, i) => `<g transform="translate(${(i % 2) * (w + gap)},${Math.floor(i / 2) * (h + gap)})">${c.body}</g>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${2 * w + gap}" height="${2 * h + gap}"><rect width="100%" height="100%" fill="${COLOR.page}"/>${inner}</svg>`;
}

function page(title: string, subtitle: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { margin: 0; padding: 24px; background: ${COLOR.page}; color: ${COLOR.text}; font: 13px/1.5 "Segoe UI", sans-serif; }
  h1 { font-size: 18px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 32px 0 8px; }
  .sub { color: ${COLOR.muted}; margin: 0 0 16px; max-width: 90ch; }
  .grid { display: grid; grid-template-columns: repeat(2, max-content); gap: 12px; overflow-x: auto; }
  .grid svg { display: block; }
  table { border-collapse: collapse; margin: 0 0 16px; } th, td { text-align: left; padding: 3px 12px 3px 0; border-bottom: 1px solid #333; }
  th { color: ${COLOR.muted}; font-weight: 600; }
  .pass { color: ${COLOR.pass}; } .fail { color: ${COLOR.fail}; }
  ul { color: ${COLOR.fail}; }
  a { color: ${COLOR.line}; }
</style></head><body>
<h1>${esc(title)}</h1><p class="sub">${subtitle}</p>
${body}
</body></html>
`;
}

const LEGEND =
  `Drawn at actual size, as the dep-route gallery draws them. <b style="color:${COLOR.wobble}">Orange rings</b> mark each wobble ` +
  `(an S-step under ${WOBBLE}px). Dashed boxes are where snap moved a bead from. Short jogs: S-steps under ${MIN_JOG}px (twice the ` +
  `${CORNER}px corner radius). Sharp corners: corners drawn with neither leg ${SHARP}px or longer.`;

const tableRow = (f: Fixture, r: Result) =>
  `<tr><td>${esc(f.name)}</td><td>${r.variant}</td><td>${r.jogs.wobbles.length}</td><td>${r.jogs.short.length}</td><td>${r.jogs.sharp}/${r.jogs.corners}</td>` +
  `<td>${r.routes.detours}</td><td>${r.routes.crossings.crossings.length}</td><td>${Math.round(r.jogs.length)}</td><td>${r.moved.size}${r.moved.size ? ` (≤${r.maxMove}px)` : ''}</td>` +
  `<td class="${r.check.violations.length ? 'fail' : 'pass'}">${r.check.violations.length}</td></tr>`;
const TABLE_HEAD = '<tr><th>fixture</th><th>variant</th><th>wobbles</th><th>short jogs</th><th>sharp/corners</th><th>detours</th><th>crossings</th><th>line px</th><th>beads moved</th><th>rule failures</th></tr>';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fixtures = loadFixtures().filter((f) => !args.only || f.name === args.only);
  if (!fixtures.length) throw new Error(`no fixture named ${args.only}`);
  const pagesDir = path.join(HERE, 'pages');
  const shotsDir = path.join(HERE, 'screenshots');
  fs.mkdirSync(pagesDir, { recursive: true });
  fs.mkdirSync(shotsDir, { recursive: true });
  console.log(`snap tolerance ${args.tolerance}px, gap ${SNAP_GAP}px; minimum jog ${MIN_JOG}px; wobble < ${WOBBLE}px, sharp corner < ${SHARP}px`);

  const all: { f: Fixture; results: Result[] }[] = [];
  for (const f of fixtures) {
    const options = { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight };
    if (!sameGeometry(routeDependencies(f, options), routeWithMinJog(f, { ...options, minJog: 0 }))) throw new Error(`${f.name}: router.ts with minJog 0 differs from src/views/depRouter.ts`);
    const results = runVariants(f, args.tolerance);
    all.push({ f, results });
    console.log(`${f.name}:`);
    for (const r of results) {
      const counts = ROUTE_RULES.map((rule) => `${rule} ${r.check.counts[rule]}`).join(', ');
      console.log(
        `  ${r.variant.padEnd(4)} wobbles ${String(r.jogs.wobbles.length).padStart(2)}, short jogs ${String(r.jogs.short.length).padStart(2)}, ` +
          `sharp corners ${String(r.jogs.sharp).padStart(2)}/${r.jogs.corners}, detours ${r.routes.detours}, crossings ${r.routes.crossings.crossings.length}, ` +
          `moved ${r.moved.size}; rule failures ${r.check.violations.length} [${counts}]`,
      );
      for (const v of r.check.violations) console.log(`       ${v.rule}: ${v.message}`);
    }
    const cells = results.map((r, i) => drawing(f, r, VARIANTS[i].title));
    const violations = results
      .filter((r) => r.check.violations.length)
      .map((r) => `<p>${esc(VARIANTS.find((v) => v.key === r.variant)!.title)}:</p><ul>${r.check.violations.map((v) => `<li><b>${v.rule}</b> ${esc(v.message)}</li>`).join('')}</ul>`)
      .join('');
    fs.writeFileSync(
      path.join(pagesDir, `${f.name}.html`),
      page(
        `${f.name}: wobbles, four ways`,
        `${LEGEND} <a href="index.html">All fixtures</a>.`,
        `<table><thead>${TABLE_HEAD}</thead><tbody>${results.map((r) => tableRow(f, r)).join('')}</tbody></table>${violations}<div class="grid">${cells.map((c) => c.body).join('')}</div>`,
      ),
    );
    if (args.png) await require('sharp')(Buffer.from(grid(cells))).png().toFile(path.join(shotsDir, `${f.name}.png`));
  }

  const totals = VARIANTS.map((v) => {
    const rs = all.map((x) => x.results.find((r) => r.variant === v.key)!);
    return {
      v,
      wobbles: rs.reduce((n, r) => n + r.jogs.wobbles.length, 0),
      short: rs.reduce((n, r) => n + r.jogs.short.length, 0),
      sharp: rs.reduce((n, r) => n + r.jogs.sharp, 0),
      corners: rs.reduce((n, r) => n + r.jogs.corners, 0),
      detours: rs.reduce((n, r) => n + r.routes.detours, 0),
      crossings: rs.reduce((n, r) => n + r.routes.crossings.crossings.length, 0),
      moved: rs.reduce((n, r) => n + r.moved.size, 0),
      failures: rs.reduce((n, r) => n + r.check.violations.length, 0),
    };
  });
  console.log('totals over every fixture:');
  for (const t of totals)
    console.log(`  ${t.v.key.padEnd(4)} wobbles ${t.wobbles}, short jogs ${t.short}, sharp corners ${t.sharp}/${t.corners}, detours ${t.detours}, crossings ${t.crossings}, moved ${t.moved}, rule failures ${t.failures}`);

  const index = all.map(({ f, results }) => results.map((r) => tableRow(f, r)).join('')).join('');
  const sections = all.map(({ f }) => `<h2><a href="${esc(f.name)}.html">${esc(f.name)}</a></h2><img src="../screenshots/${esc(f.name)}.png" alt="${esc(f.name)}, four variants" style="max-width:100%">`).join('');
  fs.writeFileSync(path.join(pagesDir, 'index.html'), page('Wobbles and sharp turns: four variants', `${LEGEND}`, `<table><thead>${TABLE_HEAD}</thead><tbody>${index}</tbody></table>${args.png ? sections : ''}`));

  if (args.readme && !args.only) {
    const md = [
      '| variant | wobbles | short jogs | sharp / corners | detours | crossings | beads moved | rule failures |',
      '|---|---|---|---|---|---|---|---|',
      ...totals.map((t) => `| ${t.v.title} | ${t.wobbles} | ${t.short} | ${t.sharp} / ${t.corners} | ${t.detours} | ${t.crossings} | ${t.moved} | ${t.failures} |`),
      '',
      '| fixture | variant | wobbles | short jogs | sharp / corners | detours | crossings | line px | beads moved | rule failures |',
      '|---|---|---|---|---|---|---|---|---|---|',
      ...all.flatMap(({ f, results }) =>
        results.map(
          (r) =>
            `| ${f.name} | ${r.variant} | ${r.jogs.wobbles.length} | ${r.jogs.short.length} | ${r.jogs.sharp} / ${r.jogs.corners} | ${r.routes.detours} | ${r.routes.crossings.crossings.length} | ${Math.round(r.jogs.length)} | ${r.moved.size}${r.moved.size ? ` (max ${r.maxMove}px)` : ''} | ${r.check.violations.length} |`,
        ),
      ),
    ].join('\n');
    const readme = path.join(HERE, 'README.md');
    if (fs.existsSync(readme)) {
      const text = fs.readFileSync(readme, 'utf8');
      const replaced = text.replace(/<!-- metrics:start -->[\s\S]*<!-- metrics:end -->/, `<!-- metrics:start -->\n${md}\n<!-- metrics:end -->`);
      if (replaced !== text) fs.writeFileSync(readme, replaced);
    }
  }
  console.log(`wrote ${all.length} page(s) and index.html to ${pagesDir}${args.png ? `, ${all.length} PNG(s) to ${shotsDir}` : ''}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
