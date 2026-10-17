'use strict';
// Spike bw-zahq: bundle compare.ts (it imports the pure layout modules from src/) and run it.
//   node scripts/spike/elk-layout/run.js [outDir]   (default out/elk-spike)
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const bundle = path.join(__dirname, '..', '..', '..', 'out', 'elk-spike-compare.js');
esbuild.buildSync({ entryPoints: [path.join(__dirname, 'compare.ts')], bundle: true, platform: 'node', outfile: bundle, logLevel: 'warning' });
execFileSync(process.execPath, [bundle, ...process.argv.slice(2)], { stdio: 'inherit' });
