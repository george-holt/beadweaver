// bw-pmgy: renders the real DepBeadEdges layer (the one the Graph and Dependencies views both mount, graph.tsx and
// depGraph.tsx) on a fixture of bent cross-epic lines, to docs/demos/bw-pmgy/*.svg. Run: node scripts/demo/render-bw-pmgy-corners.js
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const { h } = require('preact');
const render = require('preact-render-to-string');

const root = path.resolve(__dirname, '..', '..');
const out = path.join(root, 'docs', 'demos', 'bw-pmgy');
const bundle = path.join(out, '.bundle.cjs');
fs.mkdirSync(out, { recursive: true });
esbuild.buildSync({
  entryPoints: [path.join(root, 'webview', 'dispatch', 'depBeadEdges.tsx')],
  bundle: true,
  outfile: bundle,
  format: 'cjs',
  platform: 'node',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
  logLevel: 'silent',
});
const { DepBeadEdges } = require(bundle);
fs.unlinkSync(bundle);

const boxes = [
  { id: 'a', x: 0, y: 0, w: 140, h: 240 },
  { id: 'b', x: 380, y: 0, w: 140, h: 240 },
];
const groupOf = (id) => (id.startsWith('a') ? 'a' : 'b');
const edge = (from, to, y) => ({
  from,
  to,
  points: [{ x: 30, y }, { x: 80, y }, { x: 80, y: y + 50 }, { x: 260, y: y + 50 }, { x: 260, y: y + 90 }, { x: 410, y: y + 90 }].map((p, i) => (i === 1 ? { x: 80, y } : p)),
});
const edges = [edge('a1', 'b1', 30), edge('a2', 'b2', 80)];
const props = { edges, groupBoxes: boxes, groupOf, dim: () => false, labelOf: (id) => id };
const css = `.dep-edge{fill:none;stroke:#4a90d9;stroke-width:2}.dep-edge.implied{stroke-dasharray:3 4}.dep-arrow{fill:#4a90d9}.dep-edge-dot{fill:#4a90d9}.dep-edge-stub-label{font:11px sans-serif;fill:#888}.box{fill:none;stroke:#bbb}`;
const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 540 260" width="1080" height="520" style="background:#fff"><style>${css}</style>` +
  boxes.map((b) => `<rect class="box" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"/>`).join('') +
  body +
  `</svg>`;
for (const [name, extra] of [
  ['cross-epic-whole', { revealed: () => true }],
  ['cross-epic-stubs', { revealed: () => false }],
  ['cross-epic-implied', { revealed: () => true, implied: true }],
]) {
  fs.writeFileSync(path.join(out, `${name}.svg`), svg(render(h(DepBeadEdges, { ...props, ...extra }))));
}
console.log('wrote', fs.readdirSync(out).join(', '));
