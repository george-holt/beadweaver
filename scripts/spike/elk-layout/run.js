'use strict';
// Spike bw-zahq: bundle a TypeScript entry here (it imports the pure layout modules from src/) and run it.
//   node scripts/spike/elk-layout/run.js [outDir]                              compare.ts (default out/elk-spike)
//   node scripts/spike/elk-layout/run.js --entry export-views.ts [out.json]   bw-pwtv's sketch data
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const args = process.argv.slice(2);
const at = args.indexOf('--entry');
const entry = at >= 0 ? args.splice(at, 2)[1] : 'compare.ts';
const bundle = path.join(__dirname, '..', '..', '..', 'out', `elk-spike-${path.basename(entry, '.ts')}.js`);
esbuild.buildSync({ entryPoints: [path.join(__dirname, entry)], bundle: true, platform: 'node', outfile: bundle, logLevel: 'warning' });
execFileSync(process.execPath, [bundle, ...args], { stdio: 'inherit' });
