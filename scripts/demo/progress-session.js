#!/usr/bin/env node
'use strict';

/*
 * The scripted session behind `npm run demo:progress` (bw-ajwn.9): a stand-in for the `claude` executable, put first
 * on PATH by scripts/demo/progress-run.js as claude.cmd. It works a bead the way /bw-dispatch asks a real session to,
 * minus the thinking, and reports its progress through the same real paths a real session uses:
 *
 *   - each phase through kit/scripts/bw-phase.js (a `bw-event` phase comment on the bead), scope through handoff;
 *   - each test pass through scripts/test-log.js's appendRun, run from the bead's worktree, so the line lands in the
 *     demo repo's own test-results/runs.jsonl keyed to the bead by its branch (bead/<id>) -- the bead panel's
 *     Timeline joins it from there (src/dispatch/testRuns.ts);
 *   - the commit and the done handoff through fake-session.js, exactly as the other scripted demos do.
 *
 * Each phase lingers a few seconds (PHASE_SCRIPT) so the cockpit's card, tree row and strip can be seen showing it.
 * A resume (`--resume`) only hands off again: this demo never sends a bead back.
 */

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { plan } = require('./fake-claude');
const { main: handOff, repoRoot, ensureWorktree } = require('./fake-session');

const ROOT = path.resolve(__dirname, '..', '..');
const BW_PHASE = path.join(ROOT, 'kit', 'scripts', 'bw-phase.js');

/**
 * What the scripted session does, in order: `phase` entries are reported through bw-phase.js and held for `holdS`
 * seconds; `run` entries are one logged test pass that took `durationS` seconds (the session waits that long first).
 * One criterion, two behaviors: a failing run before each green, so neither green is "green without a failing run".
 */
const PHASE_SCRIPT = [
  { phase: 'scope', holdS: 3 },
  { phase: 'read-source', holdS: 4 },
  { phase: 'seams', holdS: 3 },
  { phase: 'interfaces', holdS: 3 },
  { phase: 'red', ac: 1, behavior: 1, name: 'the greeting names the user', holdS: 4 },
  { run: { passed: 11, failed: 1, failingTests: ['greeting names the user'] }, durationS: 3 },
  { phase: 'green', ac: 1, behavior: 1, name: 'the greeting names the user', holdS: 2 },
  { run: { passed: 12, failed: 0, failingTests: [] }, durationS: 3 },
  { phase: 'red', ac: 1, behavior: 2, name: 'an empty name falls back to "there"', holdS: 25 },
  { run: { passed: 12, failed: 1, failingTests: ['an empty name falls back'] }, durationS: 3 },
  { phase: 'green', ac: 1, behavior: 2, name: 'an empty name falls back to "there"', holdS: 2 },
  { run: { passed: 13, failed: 0, failingTests: [] }, durationS: 4 },
  { phase: 'refactor', holdS: 4 },
  { phase: 'handoff', holdS: 1 },
];

const wait = (seconds) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);

function reportPhase(id, step, cwd) {
  const args = [BW_PHASE, id, step.phase];
  if (step.ac !== undefined) args.push('--ac', String(step.ac), '--behavior', String(step.behavior));
  if (step.name) args.push('--name', step.name);
  const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`bw-phase.js ${step.phase} failed: ${(r.stderr || '').trim()}`);
  console.log(`[scripted session] ${id}: phase ${step.phase}${step.ac !== undefined ? ` ${step.ac}.${step.behavior}` : ''}`);
}

function logRun(id, step, cwd) {
  const { appendRun } = require('../test-log');
  appendRun({ tier: 'unit', command: 'npm test', skipped: 0, durationMs: step.durationS * 1000, ...step.run }, { cwd });
  console.log(`[scripted session] ${id}: test run ${step.run.passed} passing, ${step.run.failed} failing`);
}

function work(argv) {
  const id = argv[0];
  const root = repoRoot(process.cwd());
  const { wt } = ensureWorktree(root, id);
  for (const step of PHASE_SCRIPT) {
    if (step.phase) {
      reportPhase(id, step, wt);
      wait(step.holdS);
    } else {
      wait(step.durationS);
      logRun(id, step, wt);
    }
  }
  handOff(argv);
}

if (require.main === module) {
  try {
    const p = plan(process.argv.slice(2), process.env, process.cwd());
    if (p.revision !== undefined) handOff(p.argv);
    else work(p.argv);
  } catch (err) {
    console.error(`[scripted session] ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { PHASE_SCRIPT };
