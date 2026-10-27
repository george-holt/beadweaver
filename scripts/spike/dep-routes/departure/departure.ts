// Spike bw-trds.6 (bundled and run by run.js): routes every dep-route fixture three ways -- (c) today's router, (a) a
// trunk and departure rail for every fan-out source, (b) only for fan-outs of 3 or more -- prints each variant's
// width increase over (c) and its minimum rail separation, and writes the three side by side per fixture, drawn the
// way the dep-route gallery (scripts/edges/dep-gallery.js) draws them. Exits 1 if any two rails whose heights overlap
// are closer than `laneSpacing`, if any rule check fails, or if router.ts with departure off is not today's router.
//
//   node scripts/spike/dep-routes/departure/run.js [--trunk N] [--only <fixture>] [--no-png] [--no-readme]
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_ROUTER_OPTIONS, DepRoutes, RouterGraph, RouterNode, pieceSegments, routeDependencies } from '../../../../src/views/depRouter';
import { ROUTE_RULES, RouteCheck, checkRoutes, drawnPaths } from '../../../../src/views/depRouteChecks';
import { Departure, DepartureRoutes, routeDependencies as routeWithDeparture } from './router';

interface Fixture extends RouterGraph {
  name: string;
  nodeWidth: number;
  nodeHeight: number;
  nodes: RouterNode[];
}

/** A vertical rail as drawn: a fan-in's merge rail, or a fan-out's departure rail. */
interface DrawnRail {
  owner: string;
  kind: 'merge' | 'departure';
  x: number;
  top: number;
  bottom: number;
}

interface Result {
  variant: string;
  routes: DepRoutes;
  departures: Departure[];
  splits: { x: number; y: number }[];
  check: RouteCheck;
  width: number;
  rails: DrawnRail[];
  /** The least distance between two rails whose heights overlap (Infinity if none do), and which two. */
  minRail: { gap: number; between: string };
}

const ROOT = process.cwd();
const HERE = path.join(ROOT, 'scripts', 'spike', 'dep-routes', 'departure');
const FIXTURES = path.join(ROOT, 'src', 'test', 'fixtures', 'edges');
const LANE = DEFAULT_ROUTER_OPTIONS.laneSpacing;
const EPS = 1e-6;

const VARIANTS = [
  { key: 'c', title: "(c) none: today's router", departure: 0 },
  { key: 'a', title: '(a) trunk + departure rail, every fan-out (2+)', departure: 2 },
  { key: 'b', title: '(b) trunk + departure rail, fan-outs of 3+', departure: 3 },
] as const;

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
};
/** The two biggest fan-outs of each fixture are drawn in these, in every variant, so their lines can be followed. */
const HIGHLIGHT = ['#f0a000', '#c586c0'];
const PAD = 24;
const TITLE = 28;

const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function parseArgs(argv: string[]) {
  const args = { trunk: 32, only: undefined as string | undefined, png: true, readme: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--trunk') args.trunk = Number(argv[++i]);
    else if (a === '--only') args.only = argv[++i];
    else if (a === '--no-png') args.png = false;
    else if (a === '--no-readme') args.readme = false;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!Number.isFinite(args.trunk)) throw new Error('--trunk takes a number');
  return args;
}

function loadFixtures(): Fixture[] {
  return fs
    .readdirSync(FIXTURES)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(FIXTURES, f), 'utf8')));
}

/** The same geometry, to 1e-6: router.ts with departure 0 must be today's router. */
function sameGeometry(a: DepRoutes, b: DepRoutes): boolean {
  const pa = drawnPaths(a);
  const pb = drawnPaths(b);
  if (pa.length !== pb.length || a.crossings.crossings.length !== b.crossings.crossings.length) return false;
  return pa.every((p, i) => {
    const q = pb[i];
    const pts = (r: typeof p) => r.pieces.flatMap((piece) => (piece.kind === 'L' ? [piece.a, piece.b] : [piece.a, piece.b, piece.c]));
    const x = pts(p);
    const y = pts(q);
    return p.kind === q.kind && x.length === y.length && x.every((v, k) => Math.abs(v.x - y[k].x) < EPS && Math.abs(v.y - y[k].y) < EPS);
  });
}

/** Every rail as drawn: each merge rail measured as checkRoutes measures it, each departure rail likewise from its
 * source's branches. */
function drawnRails(routes: DepRoutes, departures: readonly Departure[]): DrawnRail[] {
  const drawn = drawnPaths(routes);
  const extent = (paths: typeof drawn, x: number) => {
    const ys = paths
      .flatMap((p) => p.pieces.flatMap(pieceSegments).flat())
      .filter((q) => Math.abs(q.x - x) < EPS)
      .map((q) => q.y);
    return { top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  const merge = routes.shared
    .filter((p) => p.kind === 'stem')
    .map((stem): DrawnRail => {
      const x = stem.points[0].x;
      return { owner: `merge rail of ${stem.target}`, kind: 'merge', x, ...extent(drawn.filter((p) => p.target === stem.target && (p.kind !== 'branch' || p.bundled)), x) };
    });
  const departure = departures.map((d): DrawnRail => ({ owner: `departure rail of ${d.source}`, kind: 'departure', x: d.x, ...extent(drawn.filter((p) => p.kind === 'branch' && p.source === d.source), d.x) }));
  return [...merge, ...departure];
}

function minRailGap(rails: readonly DrawnRail[]): Result['minRail'] {
  let best = { gap: Infinity, between: '' };
  for (let i = 0; i < rails.length; i++)
    for (let j = i + 1; j < rails.length; j++) {
      const a = rails[i];
      const b = rails[j];
      if (a.top > b.bottom || b.top > a.bottom) continue;
      const gap = Math.abs(a.x - b.x);
      if (gap < best.gap) best = { gap, between: `${a.owner} / ${b.owner}` };
    }
  return best;
}

function runVariants(f: Fixture, trunk: number): Result[] {
  const options = { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight };
  return VARIANTS.map((v) => {
    const routes: DepartureRoutes = routeWithDeparture(f, { ...options, departure: v.departure, trunk });
    const rails = drawnRails(routes, routes.departures);
    return {
      variant: v.key,
      routes,
      departures: routes.departures,
      splits: routes.splits,
      check: checkRoutes(f, routes, options),
      width: routes.bounds.right - routes.bounds.left,
      rails,
      minRail: minRailGap(rails),
    };
  });
}

/** The fixture's two biggest fan-outs of 3 or more, biggest first. */
function highlighted(f: Fixture): string[] {
  const out = new Map<string, number>();
  for (const [s] of f.edges) out.set(s, (out.get(s) ?? 0) + 1);
  return [...out.entries()]
    .filter(([, n]) => n >= 3)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 2)
    .map(([id]) => id);
}

const railText = (r: Result) => (Number.isFinite(r.minRail.gap) ? `${r.minRail.gap.toFixed(1)}px` : 'no overlapping rails');
const increase = (r: Result, base: Result) => {
  const px = r.width - base.width;
  return `${px >= 0 ? '+' : ''}${Math.round(px)}px (${px >= 0 ? '+' : ''}${((100 * px) / base.width).toFixed(1)}%)`;
};

/** One variant's drawing at actual size. */
function drawing(f: Fixture, r: Result, base: Result, title: string, marked: string[]): { body: string; width: number; height: number } {
  const W = f.nodeWidth;
  const H = f.nodeHeight;
  const { routes } = r;
  const b = routes.bounds;
  const left = Math.min(b.left, ...routes.nodes.map((n) => n.x - W / 2)) - PAD;
  const top = Math.min(b.top, ...routes.nodes.map((n) => n.y - H / 2)) - PAD - TITLE;
  const right = Math.max(b.right, ...routes.nodes.map((n) => n.x + W / 2)) + PAD;
  const bottom = Math.max(b.bottom, ...routes.nodes.map((n) => n.y + H / 2)) + PAD;
  const width = Math.ceil(right - left);
  const height = Math.ceil(bottom - top);
  const colorOf = (source: string | undefined, fallback: string) => {
    const k = source === undefined ? -1 : marked.indexOf(source);
    return k >= 0 ? HIGHLIGHT[k] : fallback;
  };
  const boxes = routes.nodes.map((n) => {
    const k = marked.indexOf(n.id);
    return (
      `<g><title>${esc(n.id)}</title><rect x="${n.x - W / 2}" y="${n.y - H / 2}" width="${W}" height="${H}" rx="4" fill="${COLOR.box}" stroke="${k >= 0 ? HIGHLIGHT[k] : COLOR.boxStroke}"${k >= 0 ? ' stroke-width="2"' : ''}/>` +
      `<text x="${n.x}" y="${n.y + 4}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="11" fill="${COLOR.label}">${esc(n.id)}</text></g>`
    );
  });
  const paths = drawnPaths(routes);
  // Highlighted sources' lines last, so they read on top.
  const order = paths.map((p, i) => i).sort((i, j) => Number(marked.includes(paths[i].source ?? '')) - Number(marked.includes(paths[j].source ?? '')) || i - j);
  const lines = order.map((i) => {
    const p = paths[i];
    const name = p.kind === 'branch' ? `${p.source} -> ${p.target}` : `${p.kind} of ${p.target} (${p.members.length})`;
    return `<path d="${p.d}" fill="none" stroke="${colorOf(p.source, p.kind === 'branch' ? COLOR.line : COLOR.shared)}" stroke-width="1.5" stroke-linejoin="round"><title>${esc(name)}</title></path>`;
  });
  const heads = paths
    .filter((p) => p.head > 0)
    .map((p) => `<path d="M${p.tip.x},${p.tip.y}L${p.tip.x - p.head},${p.tip.y - p.head / 2}L${p.tip.x - p.head},${p.tip.y + p.head / 2}Z" fill="${colorOf(p.kind === 'branch' ? p.source : undefined, p.kind === 'branch' ? COLOR.line : COLOR.shared)}"/>`);
  const dots = routes.junctions.map((j) => `<circle cx="${j.x}" cy="${j.y}" r="2.5" fill="${COLOR.junction}"/>`);
  const splits = r.splits.map((s, i) => `<circle cx="${s.x}" cy="${s.y}" r="2.5" fill="${colorOf(r.departures[i].source, COLOR.junction)}" stroke="${COLOR.junction}" stroke-width="0.75"/>`);
  const fails = r.check.violations.length;
  const caption =
    `<text x="${left + PAD}" y="${top + 20}" font-family="Segoe UI, sans-serif" font-size="14" fill="${COLOR.text}">${esc(title)} ` +
    `<tspan fill="${COLOR.muted}">· width ${Math.round(r.width)}px${r === base ? '' : ` ${increase(r, base)}`} · ${r.departures.length} trunks · min rail gap ${railText(r)} · ${r.routes.crossings.crossings.length} crossings</tspan> ` +
    `<tspan fill="${fails ? COLOR.fail : COLOR.pass}">· ${fails ? `${fails} rule failures` : 'rules pass'}</tspan></text>`;
  const body =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}">` +
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="${COLOR.canvas}"/>` +
    `${caption}${boxes.join('')}${lines.join('')}${heads.join('')}${dots.join('')}${splits.join('')}</svg>`;
  return { body, width, height };
}

/** The drawings stacked top to bottom, as one SVG (for the PNG): every variant at the same x scale, so widths compare. */
function stack(cells: { body: string; width: number; height: number }[]): string {
  const w = Math.max(...cells.map((c) => c.width));
  const gap = 12;
  let y = 0;
  const inner = cells
    .map((c) => {
      const g = `<g transform="translate(0,${y})">${c.body}</g>`;
      y += c.height + gap;
      return g;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${y - gap}"><rect width="100%" height="100%" fill="${COLOR.page}"/>${inner}</svg>`;
}

function page(title: string, subtitle: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { margin: 0; padding: 24px; background: ${COLOR.page}; color: ${COLOR.text}; font: 13px/1.5 "Segoe UI", sans-serif; }
  h1 { font-size: 18px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 32px 0 8px; }
  .sub { color: ${COLOR.muted}; margin: 0 0 16px; max-width: 90ch; }
  .stack { display: grid; gap: 12px; overflow-x: auto; }
  .stack svg { display: block; }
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

const legend = (marked: string[]) =>
  `Drawn at actual size, as the dep-route gallery draws them, stacked so the widths compare. ` +
  (marked.length ? `${marked.map((id, k) => `<b style="color:${HIGHLIGHT[k]}">${esc(id)}</b>`).join(' and ')}'s lines are drawn in colour in every variant. ` : '') +
  `White dots: where a fan-in's branches meet its stem. Ringed dots: where a fan-out's branches split off its trunk. ` +
  `Min rail gap: the least distance between two rails (merge or departure) whose heights overlap; at least ${LANE}px is the rule.`;

const tableRow = (f: Fixture, r: Result, base: Result) =>
  `<tr><td>${esc(f.name)}</td><td>${r.variant}</td><td>${Math.round(r.width)}</td><td>${r === base ? '' : increase(r, base)}</td><td>${r.routes.stretch.toFixed(3)}</td>` +
  `<td>${r.departures.length}</td><td class="${r.minRail.gap < LANE - EPS ? 'fail' : 'pass'}">${railText(r)}</td><td>${r.routes.crossings.crossings.length}</td><td>${r.routes.detours}</td>` +
  `<td class="${r.check.violations.length ? 'fail' : 'pass'}">${r.check.violations.length}</td></tr>`;
const TABLE_HEAD = '<tr><th>fixture</th><th>variant</th><th>width px</th><th>increase over (c)</th><th>stretch</th><th>trunks</th><th>min rail gap</th><th>crossings</th><th>detours</th><th>rule failures</th></tr>';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fixtures = loadFixtures().filter((f) => !args.only || f.name === args.only);
  if (!fixtures.length) throw new Error(`no fixture named ${args.only}`);
  const pagesDir = path.join(HERE, 'pages');
  const shotsDir = path.join(HERE, 'screenshots');
  fs.mkdirSync(pagesDir, { recursive: true });
  fs.mkdirSync(shotsDir, { recursive: true });
  console.log(`trunk ${args.trunk}px; rails must be at least ${LANE}px apart where their heights overlap`);

  const problems: string[] = [];
  const all: { f: Fixture; results: Result[] }[] = [];
  for (const f of fixtures) {
    const options = { nodeWidth: f.nodeWidth, nodeHeight: f.nodeHeight };
    if (!sameGeometry(routeDependencies(f, options), routeWithDeparture(f, { ...options, departure: 0 }))) throw new Error(`${f.name}: router.ts with departure 0 differs from src/views/depRouter.ts`);
    const results = runVariants(f, args.trunk);
    const base = results[0];
    all.push({ f, results });
    console.log(`${f.name}:`);
    for (const r of results) {
      const counts = ROUTE_RULES.map((rule) => `${rule} ${r.check.counts[rule]}`).join(', ');
      console.log(
        `  ${r.variant}  width ${String(Math.round(r.width)).padStart(4)}px, increase ${r === base ? '0px (the baseline)' : increase(r, base)}, stretch ${r.routes.stretch.toFixed(3)}, ` +
          `trunks ${r.departures.length}, min rail separation ${railText(r)}${r.minRail.between ? ` (${r.minRail.between})` : ''}, crossings ${r.routes.crossings.crossings.length}; ` +
          `rule failures ${r.check.violations.length} [${counts}]`,
      );
      for (const v of r.check.violations) console.log(`       ${v.rule}: ${v.message}`);
      if (r.minRail.gap < LANE - EPS) problems.push(`${f.name} (${r.variant}): rails ${r.minRail.gap.toFixed(2)}px apart: ${r.minRail.between}`);
      if (r.check.violations.length) problems.push(`${f.name} (${r.variant}): ${r.check.violations.length} rule failures`);
    }
    const marked = highlighted(f);
    const cells = results.map((r, i) => drawing(f, r, base, VARIANTS[i].title, marked));
    const violations = results
      .filter((r) => r.check.violations.length)
      .map((r) => `<p>${esc(VARIANTS.find((v) => v.key === r.variant)!.title)}:</p><ul>${r.check.violations.map((v) => `<li><b>${v.rule}</b> ${esc(v.message)}</li>`).join('')}</ul>`)
      .join('');
    fs.writeFileSync(
      path.join(pagesDir, `${f.name}.html`),
      page(
        `${f.name}: shared departure, three ways`,
        `${legend(marked)} <a href="index.html">All fixtures</a>.`,
        `<table><thead>${TABLE_HEAD}</thead><tbody>${results.map((r) => tableRow(f, r, base)).join('')}</tbody></table>${violations}<div class="stack">${cells.map((c) => c.body).join('')}</div>`,
      ),
    );
    if (args.png) await require('sharp')(Buffer.from(stack(cells))).png().toFile(path.join(shotsDir, `${f.name}.png`));
  }

  const totals = VARIANTS.map((v) => {
    const rs = all.map((x) => x.results.find((r) => r.variant === v.key)!);
    const bases = all.map((x) => x.results[0]);
    const width = rs.reduce((n, r) => n + r.width, 0);
    const baseWidth = bases.reduce((n, r) => n + r.width, 0);
    return {
      v,
      width,
      increase: width - baseWidth,
      percent: (100 * (width - baseWidth)) / baseWidth,
      worst: Math.max(...rs.map((r, i) => (100 * (r.width - bases[i].width)) / bases[i].width)),
      trunks: rs.reduce((n, r) => n + r.departures.length, 0),
      minRail: Math.min(...rs.map((r) => r.minRail.gap)),
      crossings: rs.reduce((n, r) => n + r.routes.crossings.crossings.length, 0),
      failures: rs.reduce((n, r) => n + r.check.violations.length, 0),
    };
  });
  console.log('totals over every fixture:');
  for (const t of totals)
    console.log(
      `  ${t.v.key}  width ${Math.round(t.width)}px, increase ${Math.round(t.increase)}px (${t.percent.toFixed(1)}%, worst fixture ${t.worst.toFixed(1)}%), trunks ${t.trunks}, ` +
        `min rail separation ${Number.isFinite(t.minRail) ? `${t.minRail.toFixed(1)}px` : 'none overlap'}, crossings ${t.crossings}, rule failures ${t.failures}`,
    );

  const index = all.map(({ f, results }) => results.map((r) => tableRow(f, r, results[0])).join('')).join('');
  const sections = all.map(({ f }) => `<h2><a href="${esc(f.name)}.html">${esc(f.name)}</a></h2><img src="../screenshots/${esc(f.name)}.png" alt="${esc(f.name)}, three variants" style="max-width:100%">`).join('');
  fs.writeFileSync(path.join(pagesDir, 'index.html'), page('Shared departure: three variants', legend([]), `<table><thead>${TABLE_HEAD}</thead><tbody>${index}</tbody></table>${args.png ? sections : ''}`));

  if (args.readme && !args.only) {
    const md = [
      '| variant | total width | increase over (c) | worst fixture | trunks | min rail separation | crossings | rule failures |',
      '|---|---|---|---|---|---|---|---|',
      ...totals.map(
        (t) =>
          `| ${t.v.title} | ${Math.round(t.width)}px | ${Math.round(t.increase)}px (${t.percent.toFixed(1)}%) | ${t.worst.toFixed(1)}% | ${t.trunks} | ${Number.isFinite(t.minRail) ? `${t.minRail.toFixed(1)}px` : 'none overlap'} | ${t.crossings} | ${t.failures} |`,
      ),
      '',
      '| fixture | variant | width | increase over (c) | stretch | trunks | min rail separation | crossings | rule failures |',
      '|---|---|---|---|---|---|---|---|---|',
      ...all.flatMap(({ f, results }) =>
        results.map(
          (r) =>
            `| ${f.name} | ${r.variant} | ${Math.round(r.width)}px | ${r === results[0] ? '—' : increase(r, results[0])} | ${r.routes.stretch.toFixed(3)} | ${r.departures.length} | ${railText(r)} | ${r.routes.crossings.crossings.length} | ${r.check.violations.length} |`,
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
  if (problems.length) {
    console.error(`FAILED:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
