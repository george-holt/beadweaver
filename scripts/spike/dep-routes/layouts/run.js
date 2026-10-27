'use strict';
// Spike bw-trds.7: bundle layouts.ts (it imports the layouts, the router and its rule checks from src/) and run it.
//   node scripts/spike/dep-routes/layouts/run.js     prints the rule checks per layout; writes the side-by-side pages
//
// dependencyLayout.ts sizes its beads from dispatchGraphModel.ts's card (416 x 132). The bundle swaps that one
// module for the fixtures' 126 x 32 box, keeping GRAPH_SCALE 2, so the rows layouts run unchanged with every gap
// the view's own and boxes the size the ELK variants and the dep-route gallery draw (README "Scale").
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..', '..', '..', '..');
const bundle = path.join(root, 'out', 'dep-routes-layouts-spike.js');
const FIXTURE_CARD = `
export const GRAPH_SCALE = 2;
export const CARD_W = 126;
export const CARD_H = 32;
export const GROUP_HEAD_X = 10 * GRAPH_SCALE;
export const GROUP_HEAD_Y = 8 * GRAPH_SCALE;
export const GROUP_HEAD_H = 12 * GRAPH_SCALE;
`;
const fixtureCard = {
  name: 'fixture-card',
  setup(build) {
    build.onResolve({ filter: /\/dispatchGraphModel$/ }, (args) =>
      args.importer.endsWith(path.join('views', 'dependencyLayout.ts')) ? { path: 'fixture-card', namespace: 'fixture-card' } : undefined,
    );
    build.onLoad({ filter: /.*/, namespace: 'fixture-card' }, () => ({ contents: FIXTURE_CARD, loader: 'ts' }));
  },
};
// sharp loads a native binary, so it stays a runtime require rather than being bundled. (buildSync takes no plugins.)
esbuild
  .build({ entryPoints: [path.join(__dirname, 'layouts.ts')], bundle: true, platform: 'node', outfile: bundle, external: ['sharp'], plugins: [fixtureCard], logLevel: 'warning' })
  .then(() => execFileSync(process.execPath, [bundle, ...process.argv.slice(2)], { stdio: 'inherit', cwd: root }))
  .catch((e) => {
    if (e.status === undefined) console.error(e);
    process.exitCode = 1;
  });
