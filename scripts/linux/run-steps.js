#!/usr/bin/env node
'use strict';
/**
 * Runs inside the Linux-lane container (bw-qhru.7): each step timed, output streamed. Steps run
 * concurrently since none depend on each other after npm ci (bw-jkmb); a failing step does not
 * stop the others. Prints a summary table at the end.
 *
 * test:kit's ~20+ independent files (kit/test/test-*.js) run with bounded concurrency inside this
 * process rather than serially via `npm run test:kit`: kit/test/run-all.js itself stays serial, so
 * parallelizing it would be a kit edit (needs a human yes); doing it here, outside the kit, does
 * not.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const KIT_TEST_DIR = path.resolve(__dirname, '..', '..', 'kit', 'test');
const KIT_CONCURRENCY = 4;

function kitTestFiles(dir = KIT_TEST_DIR) {
  return fs.readdirSync(dir).filter((f) => /^test-.*\.js$/.test(f)).sort();
}

/** Spawns `cmd`/`args`, capturing combined stdout+stderr; never streams live (steps run concurrently). */
function spawnCapture(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let output = '';
    p.stdout.on('data', (d) => { output += d; });
    p.stderr.on('data', (d) => { output += d; });
    p.on('error', (e) => resolve({ status: 1, output: `${output}${e.message}\n` }));
    p.on('close', (code) => resolve({ status: code === null ? 1 : code, output }));
  });
}

function runShell(cmd) {
  return spawnCapture(cmd, [], { shell: true });
}

/** Mirrors kit/test/run-all.js's PASS/FAIL-per-file report, but over a bounded worker pool. */
async function runKitTestsParallel(concurrency = KIT_CONCURRENCY, dir = KIT_TEST_DIR) {
  const files = kitTestFiles(dir);
  const lines = new Array(files.length);
  let failed = 0;
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const idx = next++;
      const f = files[idx];
      const r = await spawnCapture(process.execPath, [path.join(dir, f)]);
      const ok = r.status === 0;
      if (!ok) failed++;
      const tail = r.output.trim().split('\n').slice(-1)[0] || '';
      lines[idx] = `${ok ? 'PASS' : 'FAIL'}  ${f}  ${tail}`;
      if (!ok) lines[idx] += `\n${r.output.split('\n').filter((l) => /fail|not ok|error/i.test(l)).slice(0, 10).join('\n')}`;
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  const output = [...lines, '', `${files.length - failed}/${files.length} test files passed`].join('\n');
  return { status: failed ? 1 : 0, output };
}

const STEPS = [
  { name: 'integration', run: () => runShell('npm run test:integration') },
  { name: 'test:scripts', run: () => runShell('npm run test:scripts') },
  { name: 'test:kit', run: () => runKitTestsParallel() },
];

async function runSteps(steps, run, now = () => Date.now()) {
  return Promise.all(steps.map(async (s) => {
    const t0 = now();
    const status = await run(s);
    return { name: s.name, status, ms: now() - t0 };
  }));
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

module.exports = { runSteps, formatSummary, exitCode, STEPS, kitTestFiles, runKitTestsParallel };

if (require.main === module) {
  (async () => {
    const results = await runSteps(STEPS, async (s) => {
      console.log(`\n=== ${s.name}: starting (concurrent with the other steps)`);
      const r = await s.run();
      console.log(`\n=== ${s.name} output:\n${r.output}`);
      return r.status;
    });
    console.log(`\n=== linux lane summary\n${formatSummary(results)}`);
    process.exit(exitCode(results));
  })();
}
