#!/usr/bin/env node
'use strict';
/**
 * `npm test` (bw-nxhe, bw-qhkb.2): the unit tier, plain node only, no VS Code window. Both steps always run.
 *   1. scripts/run-unit-node.js: the vscode-free files, plain node mocha (seconds).
 *   2. scripts/run-script-tests.js --unit (bw-qhkb.3): the tooling tests that start no process, under a process guard.
 * The files that need vscode run under `npm run test:integration-host` (src/test/runTest.ts via quiet-launch), not here.
 * Arguments (`--grep <pattern>`) go to step 1. Exit 0 only if every step exits 0; the first non-zero code wins.
 * Wall-clock limit (bw-pxaz): the node half has one (scripts/wall-clock-limit.js, BW_UNIT_NODE_LIMIT_MS, default 5 min);
 * this runner sets none for the host half, on purpose. The 3-hour hang was a plain-node mocha child that outlived its own
 * results; the host half is VS Code under quiet-launch.js, which already kills the whole launched tree on Ctrl+C or when
 * its parent goes, and a host run's length depends on the VS Code download and start, which no fixed limit here could
 * tell from a hang. A hung host test is bounded per test by mocha's 30 s timeout (src/test/suite/index.ts).
 * Running the host half even after the node half failed keeps one `npm test` showing every failure.
 */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/** The steps `npm test` runs for `args`. Plain node only: no step launches VS Code (bw-qhkb.2). */
function buildSteps(args, node = process.execPath) {
  return [
    { name: 'unit tests, plain node', argv: [path.join(__dirname, 'run-unit-node.js'), ...args] },
    // bw-qhkb.3: the tooling tests that start no process (scripts/script-test-tiers.json "unit"), node:test under a process guard.
    // They take no --grep (node:test has no name filter here); a narrowed run skips them, as it does for any file the pattern misses.
    ...(args.some((a) => a === '--grep' || a.startsWith('--grep='))
      ? []
      : [{ name: 'unit tests, tooling (node:test)', argv: [path.join(__dirname, 'run-script-tests.js'), '--unit'] }]),
  ];
}

function main() {
  const node = process.execPath;
  let status = 0;
  for (const step of buildSteps(process.argv.slice(2), node)) {
    console.log(`\n== ${step.name} ==`);
    const r = spawnSync(node, step.argv, { stdio: 'inherit' });
    const code = r.status === null ? 1 : r.status;
    if (code !== 0 && status === 0) status = code;
  }
  process.exit(status);
}

if (require.main === module) main();

module.exports = { buildSteps };
