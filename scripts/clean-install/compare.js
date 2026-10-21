#!/usr/bin/env node
'use strict';

/*
 * The session-runner comparison harness (bw-ucdc; docs/design/clean-install.md "Session runner comparison").
 * One comparison matrix across every way Beadweaver could run a dispatched session, built from runner adapters
 * (scripts/clean-install/runners/*.js) that are mostly static: each cell cites either a real run already made (by
 * run.js, interactive.js, or a driven-window scenario, all in docs/design/clean-install.md) or the shipped code, or
 * says why it is not measured. This script's own job is assembly and rendering, not re-running every probe.
 *
 *   node scripts/clean-install/compare.js [--runners term,hidden-term,bg-p,bg,ext-panel,sdk] [--out <dir>]
 *   node scripts/clean-install/compare.js --control [--model haiku] [--no-compile]
 *
 * --control (AC3): a fresh, cheap live demonstration that the harness can fail. It runs
 * `run.js --scenarios S0 --control-no-isolation` for real (one scenario, two profiles, a few cents of --model
 * haiku), reads the two saved event streams, and classifies their difference with the exact function
 * (matrix.classifyIsolationDiff) the isolation dimension's cells are built on. Expect it to report the known
 * difference as a failure, proving the classifier does not always say "identical".
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const matrix = require('./matrix');
const lib = require('./lib');
const { DIMENSIONS } = require('./dimensions');
const { tempWorkspace, keepTemp } = require('../temp-workspace.js');

const ROOT = path.resolve(__dirname, '..', '..');

const RUNNERS = {
  term: () => require('./runners/term'),
  'hidden-term': () => require('./runners/hiddenTerm'),
  'bg-p': () => require('./runners/bgP'),
  bg: () => require('./runners/bg'),
  'ext-panel': () => require('./runners/extPanel'),
  sdk: () => require('./runners/sdk'),
};

function parseArgs(argv) {
  const a = { runners: Object.keys(RUNNERS), out: undefined, control: false, model: 'haiku', compile: true };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--runners') a.runners = argv[++i].split(',');
    else if (k === '--out') a.out = path.resolve(argv[++i]);
    else if (k === '--control') a.control = true;
    else if (k === '--model') a.model = argv[++i];
    else if (k === '--no-compile') a.compile = false;
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

function claudeVersion() {
  const r = spawnSync('claude', ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' });
  return (r.stdout || '').trim() || undefined;
}

function buildMatrix(runnerIds) {
  const unknown = runnerIds.filter((id) => !(id in RUNNERS));
  if (unknown.length > 0) throw new Error(`unknown runner(s): ${unknown.join(', ')} (known: ${Object.keys(RUNNERS).join(', ')})`);
  const adapters = runnerIds.map((id) => RUNNERS[id]());
  return matrix.assemble(adapters, DIMENSIONS);
}

function runMatrix(args) {
  const m = buildMatrix(args.runners);
  const meta = { claudeVersion: claudeVersion(), date: new Date().toISOString().slice(0, 10) };
  const md = matrix.toMarkdown(m, meta);
  const json = matrix.toJSON(m, meta);
  // bw-qtsp: a default (temp) --out is removed at exit unless BW_KEEP_TEMP=1; name one with --out to keep the files.
  const out = args.out ?? tempWorkspace('bw-runner-matrix-');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'matrix.md'), md);
  fs.writeFileSync(path.join(out, 'matrix.json'), json);
  console.log(md);
  console.log(`\nWritten: ${path.join(out, 'matrix.md')}, ${path.join(out, 'matrix.json')}${args.out || keepTemp() ? '' : ' (removed at exit: --out <dir> or BW_KEEP_TEMP=1 keeps them)'}`);
  return 0;
}

/** AC3: a fresh live run.js control, classified by the same function an isolation cell's live measurement uses. */
function runControl(args) {
  const out = tempWorkspace('bw-runner-matrix-control-');
  const runArgs = ['scripts/clean-install/run.js', '--scenarios', 'S0', '--control-no-isolation', '--model', args.model, '--out', out];
  if (!args.compile) runArgs.push('--no-compile');
  console.log(`Running: node ${runArgs.join(' ')}`);
  const r = spawnSync(process.execPath, runArgs, { cwd: ROOT, encoding: 'utf8' });
  console.log(r.stdout);
  if (r.stderr) console.error(r.stderr);
  const emptyFile = path.join(out, 'S0-empty.jsonl');
  const pollutedFile = path.join(out, 'S0-polluted.jsonl');
  if (!fs.existsSync(emptyFile) || !fs.existsSync(pollutedFile)) {
    console.error(`control run did not produce both event streams in ${out}`);
    return 2;
  }
  const empty = lib.parseEvents(fs.readFileSync(emptyFile, 'utf8'));
  const polluted = lib.parseEvents(fs.readFileSync(pollutedFile, 'utf8'));
  const diff = lib.diffRuns(empty, polluted);
  const verdict = matrix.classifyIsolationDiff(diff);
  console.log(`\nclassifyIsolationDiff on this run's empty-vs-polluted diff: ${JSON.stringify(verdict)}`);
  console.log(`Event streams: ${out}`);
  if (verdict.ok) {
    console.error('\nRESULT: the control run was expected to differ (isolation dropped on the polluted side) but the classifier called it identical — the harness failed to detect a known break.');
    return 1;
  }
  console.log('\nRESULT: the classifier correctly flagged the known isolation break as a failure, not a pass (the harness can fail).');
  return 0;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  process.exit(args.control ? runControl(args) : runMatrix(args));
}

main();
