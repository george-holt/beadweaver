'use strict';
// Spike bw-trds.6: bundle departure.ts (it imports the router's types and its rule checks from src/) and run it.
//   node scripts/spike/dep-routes/departure/run.js     prints the widths and rail gaps; writes the side-by-side pages (see README.md)
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..', '..', '..', '..');
const bundle = path.join(root, 'out', 'dep-routes-departure-spike.js');
// sharp loads a native binary, so it stays a runtime require rather than being bundled.
esbuild.buildSync({ entryPoints: [path.join(__dirname, 'departure.ts')], bundle: true, platform: 'node', outfile: bundle, external: ['sharp'], logLevel: 'warning' });
try {
  execFileSync(process.execPath, [bundle, ...process.argv.slice(2)], { stdio: 'inherit', cwd: root });
} catch (e) {
  process.exitCode = e.status ?? 1;
}
