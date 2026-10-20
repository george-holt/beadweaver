// bw-fgxs: share of main commits (one per bead under squash-merge) touching each tier's area.
// Input: git log main --since=2026-10-13 --name-only --format=@@%h > paths.txt
const fs = require('fs');
const txt = fs.readFileSync(process.argv[2], 'utf8');
const commits = [];
let cur = null;
for (const line of txt.split(/\r?\n/)) {
  if (line.startsWith('@@')) { cur = { id: line.slice(2), files: [] }; commits.push(cur); }
  else if (line.trim() && cur) cur.files.push(line.trim());
}
const areas = {
  kit: f => f.startsWith('kit/') || f.startsWith('.claude/kit/'),
  integration: f => f.startsWith('src/') && !f.startsWith('src/webview') && !f.startsWith('src/test/unit'),
  e2e: f => f.startsWith('src/webview') || f.startsWith('scripts/demo/') || f.startsWith('media/') || f.startsWith('src/views') || f.startsWith('src/panels'),
  script: f => f.startsWith('scripts/'),
  anyCode: f => /^(src|kit|scripts|pack)\//.test(f),
};
const n = commits.length;
const out = {};
for (const k of Object.keys(areas)) out[k] = commits.filter(c => c.files.some(areas[k])).length;
out.docsOnly = commits.filter(c => c.files.length && c.files.every(f => f.startsWith('docs/') || f.endsWith('.md') || f.startsWith('.beads/'))).length;
console.log('commits', n);
for (const [k, v] of Object.entries(out)) console.log(k, v, (100 * v / n).toFixed(0) + '%');
