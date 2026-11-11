// Extension-host CPU between two user-timing marks: busy vs idle, and the hottest source-mapped frames (inclusive).
// node hostbusy.js <trace.json> <from mark substring> <to mark substring>   (BW_MAP: the bundle's sourcemap)
// (landed from bw-augu's scratch harness by bw-bjfw; BW_TM overrides where @jridgewell/trace-mapping is found)
const fs = require('fs');
const path = require('path');
const { TraceMap, originalPositionFor } = require(process.env.BW_TM || path.join(__dirname, '..', 'node_modules', '@jridgewell', 'trace-mapping'));
const map = new TraceMap(fs.readFileSync(process.env.BW_MAP, 'utf8'));
const raw = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const ev = raw.traceEvents || raw;
const marks = ev.filter((e) => /^bw:/.test(e.name) && (e.cat || '').includes('user_timing')).sort((a, b) => a.ts - b.ts);
const at = (s) => marks.find((m) => m.name.includes(s))?.ts;
const from = at(process.argv[3]), to = at(process.argv[4]);
const profiles = {};
for (const e of ev) if (e.name === 'Profile') profiles[e.pid + ':' + e.id] = { nodes: new Map(), samples: [], deltas: [], start: e.args?.data?.startTime };
for (const e of ev) {
  if (e.name !== 'ProfileChunk') continue;
  const p = profiles[e.pid + ':' + e.id];
  if (!p) continue;
  const d = e.args.data || {};
  for (const n of d.cpuProfile?.nodes || []) p.nodes.set(n.id, n);
  for (const s of d.cpuProfile?.samples || []) p.samples.push(s);
  for (const t of d.timeDeltas || []) p.deltas.push(t);
}
const host = Object.values(profiles).find((p) => [...p.nodes.values()].some((n) => /dist[\\/]extension\.js/.test(n.callFrame?.url || '')));
const parent = new Map();
for (const n of host.nodes.values()) for (const c of n.children || []) parent.set(c, n.id);
for (const n of host.nodes.values()) if (n.parent) parent.set(n.id, n.parent);
const label = (n) => {
  const c = n.callFrame;
  if (/dist[\\/]extension\.js/.test(c.url)) {
    const p = originalPositionFor(map, { line: c.lineNumber + 1, column: c.columnNumber });
    return `${(p.source || '?').replace(/.*?(src|node_modules|kit|scripts)[\\/]/, '$1/')}:${p.line}`;
  }
  return `${c.functionName || '(anon)'} ${c.url ? c.url.split(/[\\/]/).pop() : ''}`.trim();
};
let ts = host.start, total = 0, idle = 0;
const incl = {}, self = {}, spawnStacks = {};
for (let i = 0; i < host.samples.length; i++) {
  ts += host.deltas[i] || 0;
  if (ts < from || ts > to) continue;
  const dt = (host.deltas[i + 1] || 0) / 1e3;
  total += dt;
  const leaf = host.nodes.get(host.samples[i]);
  if (!leaf) continue;
  if (leaf.callFrame.functionName === '(idle)') { idle += dt; continue; }
  self[label(leaf)] = (self[label(leaf)] || 0) + dt;
  if (leaf.callFrame.functionName === 'spawn') {
    const chain = [];
    let pid2 = parent.get(host.samples[i]);
    while (pid2 !== undefined && chain.length < 40) { const n = host.nodes.get(pid2); if (!n) break; chain.push(label(n)); pid2 = parent.get(pid2); }
    const key = chain.filter((l) => !/^(\(anon\)|processTicksAndRejections|runMicrotasks|\(root\))/.test(l)).slice(0, 9).join('\n      <- ');
    spawnStacks[key] = (spawnStacks[key] || 0) + dt;
  }
  const seen = new Set();
  let id = host.samples[i];
  while (id !== undefined) { const n = host.nodes.get(id); if (!n) break; const l = label(n); if (!seen.has(l)) { seen.add(l); incl[l] = (incl[l] || 0) + dt; } id = parent.get(id); }
}
console.log(`window ${process.argv[3]} -> ${process.argv[4]}: ${((to - from) / 1e3).toFixed(0)} ms; host sampled ${total.toFixed(0)} ms, idle ${idle.toFixed(0)} ms, busy ${(total - idle).toFixed(0)} ms`);
console.log('-- self'); Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([l, v]) => console.log(`${v.toFixed(0).padStart(7)} ms  ${l}`));
console.log('-- who calls spawn');
Object.entries(spawnStacks).sort((a, b) => b[1] - a[1]).slice(0, 6).forEach(([k, v]) => console.log(`${v.toFixed(0).padStart(7)} ms\n      ${k}`));
console.log('-- inclusive, our code'); Object.entries(incl).filter(([l]) => /^(src|kit|scripts)\//.test(l)).sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([l, v]) => console.log(`${v.toFixed(0).padStart(7)} ms  ${l}`));
