'use strict';
// Spike bw-trds.5: bundle jogs.ts (it imports the router and its rule checks from src/) and run it.
//   node scripts/spike/dep-routes/jogs/run.js     prints the counts; writes the side-by-side pages (see README.md)
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..', '..', '..', '..');
const bundle = path.join(root, 'out', 'dep-routes-jogs-spike.js');
// sharp loads a native binary, so it stays a runtime require rather than being bundled.
esbuild.buildSync({ entryPoints: [path.join(__dirname, 'jogs.ts')], bundle: true, platform: 'node', outfile: bundle, external: ['sharp'], logLevel: 'warning' });
execFileSync(process.execPath, [bundle, ...process.argv.slice(2)], { stdio: 'inherit', cwd: root });
