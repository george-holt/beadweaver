'use strict';
/**
 * A wall-clock limit for the plain-node unit run (bw-pxaz). bw-nxhe's `--exit` ends a run that finished but left a handle
 * open; it does not end a test that never finishes (a loop, a promise nothing resolves in a hook mocha cannot time out).
 * That run stayed alive about 3 hours on 2026-11-10. So scripts/run-unit-node.js spawns mocha through `runLimited`, which
 * kills the child at the limit and reports which files had not finished.
 *
 *   trackFileProgress(runner, file)   used by a mocha reporter: appends `S <file>` / `E <file>` as a top-level suite
 *                                     starts / ends, so the parent can see where the child was when it was killed
 *   runLimited(args, opts)            spawnSync of node with a `timeout`; returns { status, timedOut, unfinished, message }
 *   limitMs(env)                      the limit: BW_UNIT_NODE_LIMIT_MS (positive integer, milliseconds) or 5 minutes
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEFAULT_LIMIT_MS = 5 * 60 * 1000;
const LIMIT_ENV = 'BW_UNIT_NODE_LIMIT_MS';
const MAX_NOT_STARTED_NAMED = 15;

function limitMs(env = process.env) {
  const raw = env[LIMIT_ENV];
  if (raw === undefined || raw === '') return DEFAULT_LIMIT_MS;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${LIMIT_ENV} must be a positive integer (milliseconds), got "${raw}"`);
  return n;
}

function trackFileProgress(runner, progressFile = process.env.BW_RUN_PROGRESS_FILE) {
  if (!progressFile) return;
  const top = (suite) => suite.file && suite.parent && suite.parent.root;
  runner.on('suite', (suite) => { if (top(suite)) fs.appendFileSync(progressFile, `S ${suite.file}\n`); });
  runner.on('suite end', (suite) => { if (top(suite)) fs.appendFileSync(progressFile, `E ${suite.file}\n`); });
}

/** Files (as given) that started and did not end, and files that never started. */
function readUnfinished(progressFile, files) {
  const open = new Map();
  const started = new Set();
  let text = '';
  try { text = fs.readFileSync(progressFile, 'utf8'); } catch { /* child died before writing anything */ }
  for (const line of text.split('\n')) {
    if (!line) continue;
    const file = path.resolve(line.slice(2));
    started.add(file);
    open.set(file, (open.get(file) ?? 0) + (line[0] === 'S' ? 1 : -1));
  }
  const inFlight = files.filter((f) => (open.get(path.resolve(f)) ?? 0) > 0);
  const notStarted = files.filter((f) => !started.has(path.resolve(f)));
  return { inFlight, notStarted };
}

function describe({ inFlight, notStarted }, limit, rel) {
  const lines = [`unit tests (plain node): killed after the ${limit} ms wall-clock limit (${LIMIT_ENV}); these files had not finished:`];
  if (inFlight.length) lines.push('  running when killed:', ...inFlight.map((f) => `    ${rel(f)}`));
  if (notStarted.length) {
    lines.push(`  never started (${notStarted.length}):`, ...notStarted.slice(0, MAX_NOT_STARTED_NAMED).map((f) => `    ${rel(f)}`));
    if (notStarted.length > MAX_NOT_STARTED_NAMED) lines.push(`    ... and ${notStarted.length - MAX_NOT_STARTED_NAMED} more`);
  }
  if (!inFlight.length && !notStarted.length) lines.push('  (every file had ended; the run did not exit after the last one)');
  return lines.join('\n');
}

/**
 * opts: files (all files the run was given), progressFile (the reporter writes it, via BW_RUN_PROGRESS_FILE in env),
 * limitMs, cwd, env, rel (file -> display path). Output is inherited; the message is returned, not printed.
 */
function runLimited(args, { files, progressFile, limitMs: limit = limitMs(), cwd, env, rel = (f) => path.relative(cwd ?? process.cwd(), f) || f } = {}) {
  const r = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    cwd,
    env: { ...env, BW_RUN_PROGRESS_FILE: progressFile },
    timeout: limit,
    killSignal: 'SIGKILL',
  });
  const timedOut = r.error?.code === 'ETIMEDOUT';
  // bw-ghwn: a child that never started (a command line too long) writes nothing of its own.
  const message = timedOut ? describe(readUnfinished(progressFile, files), limit, rel) : r.error ? `unit tests (plain node): mocha could not start: ${r.error.message}` : '';
  return { status: timedOut ? 1 : r.status === null ? 1 : r.status, timedOut, message, unfinished: timedOut ? readUnfinished(progressFile, files) : null };
}

module.exports = { runLimited, trackFileProgress, limitMs, readUnfinished, DEFAULT_LIMIT_MS, LIMIT_ENV };
