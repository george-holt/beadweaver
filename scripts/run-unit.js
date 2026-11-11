#!/usr/bin/env node
'use strict';
/**
 * `npm test` (bw-nxhe): the unit tier in its two runners, one after the other, both always run.
 *   1. scripts/run-unit-node.js: the vscode-free files, plain node mocha (seconds).
 *   2. src/test/runTest.ts via quiet-launch: the files that need vscode, in a downloaded VS Code.
 * Arguments (`--grep <pattern>`) go to both. Exit 0 only if both exit 0; the first non-zero code wins.
 * Running the host half even after the node half failed keeps one `npm test` showing every failure.
 */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const args = process.argv.slice(2);
const node = process.execPath;
const steps = [
  { name: 'unit tests, plain node', argv: [path.join(__dirname, 'run-unit-node.js'), ...args] },
  { name: 'unit tests, extension host', argv: [path.join(__dirname, 'quiet-launch.js'), node, path.join(__dirname, '..', 'out', 'test', 'runTest.js'), '--tier=unit', ...args] },
];

let status = 0;
for (const step of steps) {
  console.log(`\n== ${step.name} ==`);
  const r = spawnSync(node, step.argv, { stdio: 'inherit' });
  const code = r.status === null ? 1 : r.status;
  if (code !== 0 && status === 0) status = code;
}
process.exit(status);
