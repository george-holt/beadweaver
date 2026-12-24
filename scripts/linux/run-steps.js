#!/usr/bin/env node
'use strict';
/**
 * Runs inside the Linux-lane container (bw-qhru.7): each step timed, output streamed. Steps run
 * concurrently since none depend on each other after npm ci (bw-jkmb); a failing step does not
 * stop the others. Prints a summary table at the end.
 *
 * test:kit's independent files (kit/test/test-*.js) run through kit/test/run-all.js's own pool
 * (bw-tkvx), called in-process rather than via `npm run test:kit` so its output is captured with
 * the other concurrent steps' instead of streamed, and without run-all.js's host-repo extras (the
 * runs.jsonl line, the quarantine list), which need the .git the image leaves out.
 */
const path = require('node:path');
const { spawn } = require('node:child_process');
const runAll = require('../../kit/test/run-all.js');

const KIT_TEST_DIR = path.resolve(__dirname, '..', '..', 'kit', 'test');
// 4, not run-all.js's CPU-based default: the concurrency bw-jkmb measured in the container.
const KIT_CONCURRENCY = 4;

function kitTestFiles(dir = KIT_TEST_DIR) {
  return runAll.testFiles(dir);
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

/** Runs the kit files through run-all.js's pool, capturing its RUN/PASS/FAIL/TIMEOUT lines. */
async function runKitTestsParallel(concurrency = KIT_CONCURRENCY, dir = KIT_TEST_DIR, { timeoutMs } = {}) {
  const files = kitTestFiles(dir);
  const lines = [];
  const results = await runAll.runFiles(files, concurrency, { dir, timeoutMs, log: (l) => lines.push(l) });
  const failed = results.filter((r) => r.code !== 0 || r.timedOut).length;
  const output = [...lines, '', `${files.length - failed}/${files.length} test files passed`].join('\n');
  return { status: failed ? 1 : 0, output };
}

const STEPS = [
  { name: 'integration', run: () => runShell('npm run test:integration') },
  { name: 'test:scripts', run: () => runShell('npm run test:scripts') },
  { name: 'test:kit', run: () => runKitTestsParallel() },
  // bw-dhns.7: the OS boundary, with the real Claude Code and a stand-in model.
  { name: 'boundary', run: () => spawnCapture('node', ['scripts/linux/boundary.js']) },
];

// Never part of the default lane: a real claude session, which needs the user's sign-in (run.js mounts it).
const OPT_IN = [
  // bw-dhns.12: a real session told to get a file out of its worktree.
  { name: 'adversarial', run: () => spawnCapture('node', ['scripts/escape-suite/adversarial.js']) },
];

/** `--only <step>` runs that step alone; with no argument every step runs. `--only boundary --repeat <n>`: the suite n times. */
function chosen(argv, steps = STEPS) {
  if (argv.length === 0) return steps;
  const known = [...steps, ...OPT_IN];
  const found = argv[0] === '--only' ? known.filter((s) => s.name === argv[1]) : [];
  const repeat = argv.length === 4 && argv[1] === 'boundary' && argv[2] === '--repeat' && /^[1-9]\d*$/.test(argv[3]);
  if (!(argv.length === 2 || repeat) || found.length === 0) throw new Error(`run-steps takes --only <${known.map((s) => s.name).join('|')}> [--repeat <n> for boundary], not ${argv.join(' ')}`);
  if (repeat) process.env.BW_ESCAPE_REPEAT = argv[3];
  return found;
}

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

module.exports = { runSteps, formatSummary, exitCode, chosen, STEPS, kitTestFiles, runKitTestsParallel };

if (require.main === module) {
  (async () => {
    const results = await runSteps(chosen(process.argv.slice(2)), async (s) => {
      console.log(`\n=== ${s.name}: starting (concurrent with the other steps)`);
      const r = await s.run();
      console.log(`\n=== ${s.name} output:\n${r.output}`);
      return r.status;
    });
    console.log(`\n=== linux lane summary\n${formatSummary(results)}`);
    process.exit(exitCode(results));
  })();
}
