// bw-fgxs: runs.jsonl since 2026-10-19 by tier, kit perFile, and the keys runs.jsonl records. Run from the repo root.
const fs=require('fs');
const runs=fs.readFileSync('test-results/runs.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const nm=f=>typeof f==='string'?f:f.title||f.fullTitle||JSON.stringify(f);
const med=a=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[Math.floor(s.length/2)]:0};
const rs=runs.filter(r=>r.at>='2026-10-19');
const bt={};for(const r of rs)(bt[r.tier]??=[]).push(r);
for(const [t,a] of Object.entries(bt)){const d=a.map(r=>r.durationMs||0);const f=a.filter(r=>r.failed>0);
const ft={};for(const r of f)for(const x of r.failingTests||[]){const k=nm(x).slice(0,80);ft[k]=(ft[k]||0)+1}
console.log(`| ${t} | ${a.length} | ${(med(d)/1000).toFixed(0)}s | ${(Math.max(...d)/1000).toFixed(0)}s | ${f.length} | ${Object.entries(ft).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([k,v])=>k+' x'+v).join('; ')} |`)}
console.log('--- kit runs since 10-19');
for(const r of rs.filter(r=>r.tier==='kit')){
 const pf=r.perFile||{};const e=Array.isArray(pf)?pf.map(x=>[x.file||x.name,x.durationMs||x.ms]):Object.entries(pf).map(([k,v])=>[k,typeof v==='object'?v.durationMs||v.ms:v]);
 e.sort((a,b)=>b[1]-a[1]);
 console.log(r.at,r.bead,r.branch,(r.durationMs/1000).toFixed(0)+'s','failed',r.failed,'timedOut',JSON.stringify(r.timedOut),'top5',e.slice(0,5).map(x=>x[0]+':'+(x[1]/1000).toFixed(0)).join(', '),'failing',(r.failingTests||[]).map(nm).map(s=>s.slice(0,60)).join('|'), JSON.stringify(r.failedFiles||''));
}
console.log('--- keys last 50');
const ks={};for(const r of runs.slice(-50))for(const k of Object.keys(r))ks[k]=(ks[k]||0)+1;console.log(JSON.stringify(ks));
console.log(JSON.stringify(runs[runs.length-1]).slice(0,800));
