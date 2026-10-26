'use strict';
// Spike bw-uczr.17: bundle rows.ts (it imports the pure layout modules from src/) and run it.
//   node scripts/spike/elk-rows/run.js     screenshots/ and the metrics table in README.md, both next to this file
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const bundle = path.join(__dirname, '..', '..', '..', 'out', 'elk-rows-spike.js');
// sharp loads a native binary, so it stays a runtime require rather than being bundled.
esbuild.buildSync({ entryPoints: [path.join(__dirname, 'rows.ts')], bundle: true, platform: 'node', outfile: bundle, external: ['sharp'], logLevel: 'warning' });
execFileSync(process.execPath, [bundle, ...process.argv.slice(2)], { stdio: 'inherit', cwd: path.join(__dirname, '..', '..', '..') });
