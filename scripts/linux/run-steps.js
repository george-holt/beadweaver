#!/usr/bin/env node
'use strict';
/**
 * Runs inside the Linux-lane container (bw-qhru.7): each step in order, timed, output streamed. A failing step does
 * not stop the later ones; the exit code is non-zero if any failed. Prints a summary table at the end.
 */
const { spawnSync } = require('node:child_process');

const STEPS = [
  { name: 'integration', cmd: 'npm run test:integration' },
  { name: 'test:scripts', cmd: 'npm run test:scripts' },
  { name: 'test:kit', cmd: 'npm run test:kit' },
];

function runSteps(steps, run, now = () => Date.now()) {
  return steps.map((s) => {
    const t0 = now();
    const status = run(s);
    return { name: s.name, status, ms: now() - t0 };
  });
}

function formatSummary(results) {
  const w = Math.max(...results.map((r) => r.name.length));
  const line = (r) => `${r.name.padEnd(w)}  ${r.status === 0 ? 'PASS' : `FAIL(${r.status})`}  ${(r.ms / 1000).toFixed(1)}s`;
  const total = results.reduce((a, r) => a + r.ms, 0);
  return [...results.map(line), `${'total'.padEnd(w)}  ${results.every((r) => r.status === 0) ? 'PASS' : 'FAIL'}  ${(total / 1000).toFixed(1)}s`].join('\n');
}

function exitCode(results) {
  return results.every((r) => r.status === 0) ? 0 : 1;
}

module.exports = { runSteps, formatSummary, exitCode, STEPS };

if (require.main === module) {
  const results = runSteps(STEPS, (s) => {
    console.log(`\n=== ${s.name}: ${s.cmd}`);
    const r = spawnSync(s.cmd, { shell: true, stdio: 'inherit' });
    return r.status === null ? 1 : r.status;
  });
  console.log(`\n=== linux lane summary\n${formatSummary(results)}`);
  process.exit(exitCode(results));
}
