'use strict';
// Spike bw-trds.9: bundle zoom.ts (it imports the view's model, layout and router from src/) and run it.
//   node scripts/spike/dep-routes/zoom/run.js     writes screenshots/, pages/ and the metrics in README.md (see README.md)
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..', '..', '..', '..');
const bundle = path.join(root, 'out', 'dep-routes-zoom-spike.js');
// sharp loads a native binary, so it stays a runtime require rather than being bundled.
esbuild.buildSync({ entryPoints: [path.join(__dirname, 'zoom.ts')], bundle: true, platform: 'node', outfile: bundle, external: ['sharp'], logLevel: 'warning' });
try {
  execFileSync(process.execPath, [bundle, ...process.argv.slice(2)], { stdio: 'inherit', cwd: root });
} catch (e) {
  process.exitCode = e.status ?? 1;
}
