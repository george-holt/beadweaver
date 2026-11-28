#!/usr/bin/env node
'use strict';

/*
 * One-screen summary of a capture directory written by hang-watch.js (bw-qvwf): each captured process's chain, thread wait
 * reasons, lock probes, the store files it holds open, and who else holds the store.
 *
 *   node scripts/diagnostics/bd-hang/capture-summary.js <captures-dir>
 */

const fs = require('node:fs');
const path = require('node:path');

const dir = process.argv[2];
for (const f of fs.readdirSync(dir).filter((x) => /-capture-\d+\.json$/.test(x)).sort()) {
  const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  console.log(`== ${f} (pid ${r.pid}, ${r.at})`);
  console.log('chain:', r.chain.map((c) => `${c.name}[${c.pid}] ${String(c.cmd ?? '').slice(-70)} started ${c.startedAt}`).join('\n       '));
  const waits = {};
  for (const t of [].concat(r.steps.threads ?? [])) waits[`${t.state}/${t.wait}`] = (waits[`${t.state}/${t.wait}`] ?? 0) + 1;
  console.log('thread states:', JSON.stringify(waits));
  for (const l of r.steps.locks ?? []) console.log(`lock probe ${l.file.split('bw-demo')[1] ?? l.file}: exists=${l.exists} sharedRead=${l.openSharedRead} readByte=${l.readByte} exclusiveOpen=${l.openExclusive}`);
  const id = String(r.pid);
  const handles = fs.readFileSync(path.join(dir, f.replace('-capture-', '-handles-').replace('.json', '.txt')), 'utf8').split('\n').filter((l) => /bw-demo/.test(l));
  console.log('store files this process has open:\n  ' + (handles.map((l) => l.trim()).join('\n  ') || '(none)'));
  const holdersFile = path.join(dir, f.replace('-capture-', '-holders-of-store-').replace('.json', '.txt'));
  if (fs.existsSync(holdersFile)) {
    const holders = fs.readFileSync(holdersFile, 'utf8').split('\n').filter((l) => /pid:/.test(l));
    const byPid = new Map();
    for (const l of holders) {
      const m = /^(\S+)\s+pid:\s+(\d+).*?:\s+(.*)$/.exec(l.trim());
      if (m) byPid.set(m[2], [...(byPid.get(m[2]) ?? []), m[3].split('bw-demo')[1] ?? m[3]]);
    }
    console.log(`processes holding files under the store's .beads: ${byPid.size}`);
    for (const [p, files] of [...byPid].slice(0, 12)) console.log(`  pid ${p}: ${files.join(', ')}`);
  }
  console.log('dump:', JSON.stringify(r.steps.dump ?? 'not taken'));
  console.log();
}
