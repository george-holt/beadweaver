#!/usr/bin/env node
'use strict';
/**
 * Dep-route gallery (bw-trds.2): renders every Dependencies-view fixture (src/test/fixtures/edges/*.json) in a
 * chosen layout through the real `routeDependencies` (src/views/depRouter.ts), runs `checkRoutes`
 * (src/views/depRouteChecks.ts) on the result, and writes one page per fixture -- the drawing at actual size
 * above its rule-check table -- plus an index with every fixture's checks side by side. The bw-trds spikes reuse
 * it (as a CLI, or `require` it for `renderFixture`/`placeFixture`) so a human can compare variants cheaply.
 *
 *   npm run edges:dep-gallery
 *   npm run edges:dep-gallery -- --layout elk-bk --gap 72 --style late --no-shared --out test-results/my-spike
 *
 * Layouts: `fixture` (default: the placement committed with each fixture, ELK network simplex for the bw
 * graphs) or `elk-ns`/`elk-bk`/`elk-ls`, which re-place the fixture's boxes with elkjs's layered algorithm and
 * that node-placement strategy (NETWORK_SIMPLEX, BRANDES_KOEPF, LINEAR_SEGMENTS); only the box centres are kept,
 * ELK's own routes are discarded. `--gap` is ELK's gap between boxes in a layer, `--layer-gap` between layers.
 * `--style` and `--no-shared` are passed to the router. `--only <fixture>` renders one fixture; `--png` also
 * writes `<fixture>.png` at actual size (sharp).
 *
 * Reads the compiled `out/` (the `edges:dep-gallery` script runs `npm run compile:tests` first). Writes
 * `<out>/index.html`, `<out>/<fixture>.html`, `<out>/<fixture>.svg` and `<out>/checks.json` (default out:
 * `test-results/dep-gallery/<layout>/`, gitignored). Prints each fixture's rule counts. Exits 0 whatever the
 * violations (a spike's variant may break a rule on purpose; the table says so); 1 only if a fixture fails to
 * render.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const { routeDependencies } = require('../../out/views/depRouter');
const { checkRoutes, drawnPaths, ROUTE_RULES } = require('../../out/views/depRouteChecks');

const FIXTURE_DIR = path.join(ROOT, 'src', 'test', 'fixtures', 'edges');
const LAYOUTS = ['fixture', 'elk-ns', 'elk-bk', 'elk-ls'];
const STRATEGY = { 'elk-ns': 'NETWORK_SIMPLEX', 'elk-bk': 'BRANDES_KOEPF', 'elk-ls': 'LINEAR_SEGMENTS' };
const PAD = 24;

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

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (n) => (Number.isFinite(n) ? n.toFixed(1) : 'n/a');

function parseArgs(argv) {
  const args = { layout: 'fixture', gap: 24, layerGap: 72, style: undefined, shared: undefined, out: undefined, only: undefined, png: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--layout') args.layout = value();
    else if (a === '--gap') args.gap = Number(value());
    else if (a === '--layer-gap') args.layerGap = Number(value());
    else if (a === '--style') args.style = value();
    else if (a === '--no-shared') args.shared = false;
    else if (a === '--out') args.out = path.resolve(value());
    else if (a === '--only') args.only = value();
    else if (a === '--png') args.png = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!LAYOUTS.includes(args.layout)) throw new Error(`--layout must be one of ${LAYOUTS.join(', ')}`);
  if (!Number.isFinite(args.gap) || !Number.isFinite(args.layerGap)) throw new Error('--gap and --layer-gap take numbers');
  args.out ??= path.join(ROOT, 'test-results', 'dep-gallery', args.layout);
  return args;
}

/** Every committed fixture, by file name. */
function loadFixtures() {
  return fs
    .readdirSync(FIXTURE_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, f), 'utf8')));
}

/** The fixture with its boxes placed by `layout` (centres, as the router takes them). */
async function placeFixture(fixture, { layout = 'fixture', gap = 24, layerGap = 72 } = {}) {
  if (layout === 'fixture') return fixture;
  const ELK = require('elkjs/lib/elk.bundled.js');
  const W = fixture.nodeWidth;
  const H = fixture.nodeHeight;
  const g = await new ELK().layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.layered.nodePlacement.strategy': STRATEGY[layout],
      'elk.spacing.nodeNode': String(gap),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(layerGap),
      'elk.padding': '[top=20,left=20,bottom=20,right=20]',
    },
    children: fixture.nodes.map((n) => ({ id: n.id, width: W, height: H })),
    edges: fixture.edges.map(([from, to], i) => ({ id: `e${i}`, sources: [from], targets: [to] })),
  });
  const at = new Map(g.children.map((c) => [c.id, c]));
  return {
    ...fixture,
    nodes: fixture.nodes.map((n) => ({ id: n.id, x: Math.round(at.get(n.id).x + W / 2), y: Math.round(at.get(n.id).y + H / 2) })),
  };
}

/** A label that fits inside a box `width` wide at 11px (about 6.2px a character). */
function fit(id, width) {
  const max = Math.max(3, Math.floor((width - 12) / 6.2));
  return id.length <= max ? id : `${id.slice(0, max - 1)}…`;
}

/** The fixture routed and drawn: an SVG at actual size (1 graph unit = 1px) and its rule check. */
function renderFixture(fixture, routerOptions = {}) {
  const options = { ...routerOptions, nodeWidth: fixture.nodeWidth, nodeHeight: fixture.nodeHeight };
  const routes = routeDependencies(fixture, options);
  const check = checkRoutes(fixture, routes, options);
  const W = fixture.nodeWidth;
  const H = fixture.nodeHeight;

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const n of routes.nodes) {
    left = Math.min(left, n.x - W / 2);
    right = Math.max(right, n.x + W / 2);
    top = Math.min(top, n.y - H / 2);
    bottom = Math.max(bottom, n.y + H / 2);
  }
  const b = routes.bounds;
  left = Math.min(left, b.left) - PAD;
  top = Math.min(top, b.top) - PAD;
  right = Math.max(right, b.right) + PAD;
  bottom = Math.max(bottom, b.bottom) + PAD;
  const width = Math.ceil(right - left);
  const height = Math.ceil(bottom - top);

  const boxes = routes.nodes.map(
    (n) =>
      `<g><title>${esc(n.id)}</title><rect x="${n.x - W / 2}" y="${n.y - H / 2}" width="${W}" height="${H}" rx="4" fill="${COLOR.box}" stroke="${COLOR.boxStroke}"/>` +
      `<text x="${n.x}" y="${n.y + 4}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="11" fill="${COLOR.label}">${esc(fit(n.id, W))}</text></g>`,
  );
  // A keep-out region (an epic header band, bw-qvsa) is drawn behind the lines, so a line through it shows.
  const bands = (fixture.keepOut ?? []).map(
    (k) => `<rect x="${k.left}" y="${k.top}" width="${k.right - k.left}" height="${k.bottom - k.top}" fill="#c0392b" fill-opacity="0.12" stroke="#c0392b" stroke-dasharray="4 3"><title>epic header band</title></rect>`,
  );
  const lines = drawnPaths(routes).map((p) => {
    const stroke = p.kind === 'branch' ? COLOR.line : COLOR.shared;
    const name = p.kind === 'branch' ? `${p.source} -> ${p.target}` : `${p.kind} of ${p.target} (${p.members.length})`;
    return `<path d="${p.d}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"><title>${esc(name)}</title></path>`;
  });
  const heads = drawnPaths(routes)
    .filter((p) => p.head > 0)
    .map((p) => {
      const { x, y } = p.tip;
      const h = p.head;
      return `<path d="M${x},${y}L${x - h},${y - h / 2}L${x - h},${y + h / 2}Z" fill="${p.kind === 'branch' ? COLOR.line : COLOR.shared}"/>`;
    });
  const dots = routes.junctions.map((j) => `<circle cx="${j.x}" cy="${j.y}" r="2.5" fill="${COLOR.junction}"/>`);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}">` +
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="${COLOR.canvas}"/>` +
    `${bands.join('')}${boxes.join('')}${lines.join('')}${heads.join('')}${dots.join('')}</svg>`;

  return {
    name: fixture.name,
    svg,
    width,
    height,
    check,
    stats: {
      nodes: fixture.nodes.length,
      edges: fixture.edges.length,
      bundles: routes.bundleCount,
      crossings: routes.crossings.crossings.length,
      detours: routes.detours,
      tightened: routes.tightened,
      stretch: routes.stretch,
    },
  };
}

function checksTable(r) {
  const rows = ROUTE_RULES.map((rule) => {
    const n = r.check.counts[rule];
    return `<tr><td>${rule}</td><td class="${n ? 'fail' : 'pass'}">${n ? `${n} violation${n === 1 ? '' : 's'}` : 'pass'}</td></tr>`;
  });
  const measures = [
    ['min clearance', num(r.check.minClearance)],
    ['min shaft', num(r.check.minShaft)],
    ['min rail gap', num(r.check.minRailGap)],
    ['nodes / edges', `${r.stats.nodes} / ${r.stats.edges}`],
    ['bundles', r.stats.bundles],
    ['crossings', r.stats.crossings],
    ['detours', r.stats.detours],
    ['corners tightened', r.stats.tightened],
    ['stretch', num(r.stats.stretch)],
    ['canvas', `${r.width} × ${r.height}px`],
  ].map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`);
  const list = r.check.violations.length
    ? `<ul class="violations">${r.check.violations.map((v) => `<li><b>${v.rule}</b> ${esc(v.message)}</li>`).join('')}</ul>`
    : '';
  return `<table><thead><tr><th>rule</th><th>result</th></tr></thead><tbody>${rows.join('')}</tbody></table>` +
    `<table><thead><tr><th>measure</th><th>value</th></tr></thead><tbody>${measures.join('')}</tbody></table>${list}`;
}

function page(title, subtitle, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { margin: 0; padding: 24px; background: ${COLOR.page}; color: ${COLOR.text}; font: 13px/1.5 "Segoe UI", sans-serif; }
  h1 { font-size: 18px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 32px 0 8px; }
  .sub { color: ${COLOR.muted}; margin: 0 0 16px; }
  .drawing { overflow-x: auto; margin: 0 0 12px; } .drawing svg { display: block; }
  .tables { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
  table { border-collapse: collapse; } th, td { text-align: left; padding: 3px 12px 3px 0; border-bottom: 1px solid #333; }
  th { color: ${COLOR.muted}; font-weight: 600; }
  .pass { color: ${COLOR.pass}; } .fail { color: ${COLOR.fail}; }
  .violations { color: ${COLOR.fail}; flex-basis: 100%; }
  a { color: ${COLOR.line}; }
</style></head><body>
<h1>${esc(title)}</h1><p class="sub">${esc(subtitle)}</p>
${body}
</body></html>
`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const routerOptions = {};
  if (args.style !== undefined) routerOptions.style = args.style;
  if (args.shared !== undefined) routerOptions.shared = args.shared;
  const variant = [
    `layout ${args.layout}${args.layout === 'fixture' ? '' : ` (gap ${args.gap}, layer gap ${args.layerGap})`}`,
    `style ${routerOptions.style ?? 'center'}`,
    routerOptions.shared === false ? 'no shared stems' : 'shared stems',
  ].join(' · ');

  fs.mkdirSync(args.out, { recursive: true });
  const fixtures = loadFixtures().filter((f) => !args.only || f.name === args.only);
  if (fixtures.length === 0) throw new Error(`no fixture named ${args.only}`);
  const results = [];
  for (const fixture of fixtures) {
    const r = renderFixture(await placeFixture(fixture, args), routerOptions);
    results.push(r);
    fs.writeFileSync(path.join(args.out, `${r.name}.svg`), r.svg);
    if (args.png) await require('sharp')(Buffer.from(r.svg)).png().toFile(path.join(args.out, `${r.name}.png`));
    const body = `<div class="drawing">${r.svg}</div><div class="tables">${checksTable(r)}</div><p><a href="index.html">all fixtures</a></p>`;
    fs.writeFileSync(path.join(args.out, `${r.name}.html`), page(r.name, `${variant} · drawn at actual size`, body));
    const counts = ROUTE_RULES.map((rule) => `${rule} ${r.check.counts[rule]}`).join(', ');
    console.log(`${r.name}: ${r.check.violations.length} violation(s) [${counts}]; min clearance ${num(r.check.minClearance)}, min shaft ${num(r.check.minShaft)}, min rail gap ${num(r.check.minRailGap)}; ${r.stats.crossings} crossing(s)`);
  }

  const head = `<tr><th>fixture</th>${ROUTE_RULES.map((rule) => `<th>${rule}</th>`).join('')}<th>min clearance</th><th>min shaft</th><th>min rail gap</th><th>crossings</th></tr>`;
  const summary = results.map(
    (r) =>
      `<tr><td><a href="${esc(r.name)}.html">${esc(r.name)}</a></td>` +
      ROUTE_RULES.map((rule) => `<td class="${r.check.counts[rule] ? 'fail' : 'pass'}">${r.check.counts[rule]}</td>`).join('') +
      `<td>${num(r.check.minClearance)}</td><td>${num(r.check.minShaft)}</td><td>${num(r.check.minRailGap)}</td><td>${r.stats.crossings}</td></tr>`,
  );
  const sections = results.map((r) => `<h2 id="${esc(r.name)}"><a href="${esc(r.name)}.html">${esc(r.name)}</a></h2><div class="drawing">${r.svg}</div><div class="tables">${checksTable(r)}</div>`);
  fs.writeFileSync(
    path.join(args.out, 'index.html'),
    page('Dep-route gallery', `${variant} · ${results.length} fixtures, drawn at actual size`, `<table><thead>${head}</thead><tbody>${summary.join('')}</tbody></table>${sections.join('')}`),
  );
  fs.writeFileSync(
    path.join(args.out, 'checks.json'),
    `${JSON.stringify({ variant: { ...args, out: undefined, router: routerOptions }, fixtures: results.map((r) => ({ name: r.name, ...r.check, stats: r.stats })) }, null, 2)}\n`,
  );
  console.log(`wrote ${results.length} page(s), index.html and checks.json to ${args.out}`);
}

module.exports = { loadFixtures, placeFixture, renderFixture, LAYOUTS };

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
