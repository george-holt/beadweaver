// bw-reme.12: old vs new epic drag grip, side by side (rest and hover), light and dark, real size and 4x zoom.
// The NEW resting gradient is read out of the worktree's webview/dispatch/dispatch.css (the `.handle .grip` rule), so the
// image cannot drift from the stylesheet; the OLD one is the bw-reme.8 rule (plain --muted, 1.3px). Theme variables are
// stubbed to representative VS Code values (light: Light Modern; dark: Dark Modern) -- real theme values cannot be
// resolved offline. Also prints the resting contrast of the dot centre against the page background.
// Usage: node render.js <worktree> <outDir>   (writes grips.html and prints contrast)
const fs = require('fs');
const path = require('path');
const [worktree, outDir] = process.argv.slice(2);
const css = fs.readFileSync(path.join(worktree, 'webview/dispatch/dispatch.css'), 'utf8');
const newRest = /\.handle \.grip\s*\{[^}]*background-image:\s*([^;]+);/.exec(css)[1];
const oldRest = 'radial-gradient(circle at center, var(--muted) 1.3px, transparent 1.8px)';
const hover = /\.handle:hover \.grip,\s*\.handle:focus-visible \.grip\s*\{[^}]*background-image:\s*([^;]+);/.exec(css)[1];

const themes = {
  light: { bg: '#f8f8f8', fg: '#3b3b3b', desc: '#717171', hover: '#f2f2f2' },
  dark: { bg: '#1f1f1f', fg: '#cccccc', desc: '#9d9d9d', hover: '#2a2d2e' },
};
const mixPct = Number(/color-mix\(in srgb, var\(--muted\) (\d+)%/.exec(newRest)[1]) / 100;
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
for (const [n, t] of Object.entries(themes)) {
  const bg = hex(t.bg), d = hex(t.desc);
  const blend = d.map((v, i) => v * mixPct + bg[i] * (1 - mixPct));
  console.log(`${n}: old rest ${ratio(d, bg).toFixed(2)}:1  new rest (${mixPct * 100}% mix) ${ratio(blend, bg).toFixed(2)}:1  hover ${ratio(hex(t.fg), hex(t.hover)).toFixed(2)}:1`);
}

const cell = (theme, label, bgImg, hoverBg, zoom) => `<div class="cell" style="zoom:${zoom}"><div class="handle" style="background:${hoverBg}"><span class="grip" style="background-image:${bgImg}"></span></div><small>${label}</small></div>`;
const block = (name, t) => `<section style="--vscode-editor-background:${t.bg};--vscode-foreground:${t.fg};--muted:${t.desc};background:${t.bg};color:${t.fg}">
  <h3>${name}</h3>
  ${[1, 4].map((z) => `<div class="row">${cell(name, 'old rest', oldRest, 'transparent', z)}${cell(name, 'new rest', newRest, 'transparent', z)}${cell(name, 'old hover', hover, t.hover, z)}${cell(name, 'new hover', hover, t.hover, z)}</div>`).join('')}
</section>`;
fs.writeFileSync(path.join(outDir, 'grips.html'), `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
body{margin:0;font:12px 'Segoe UI',sans-serif;display:flex}
section{padding:12px 24px;width:900px}
.row{display:flex;gap:28px;align-items:flex-end;margin:10px 0}
.cell{display:flex;flex-direction:column;align-items:center;gap:4px}
.handle{display:flex;align-items:center;justify-content:center;min-width:22px;height:34px;border-radius:3px}
.grip{display:block;width:10px;height:15px;background-size:5px 5px}
small{font-size:10px;white-space:nowrap}
</style></head><body>${block('light', themes.light)}${block('dark', themes.dark)}</body></html>`);
