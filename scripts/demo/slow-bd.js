#!/usr/bin/env node
'use strict';

/*
 * A `bd` that is slow to write (bw-gyke.7): the demo for "every action is acknowledged at once" needs the gap between a
 * click and the store's answer to be long enough to see on every surface, and the real bd answers in well under a second.
 * `installSlowBd(dir)` puts a `bd` shim in <dir>; with <dir> first on PATH the extension host's own `bd` calls (it spawns
 * plain `bd`, src/backend/bdProcess.ts) go through it. The shim waits, then runs the real bd with the same arguments,
 * stdin and exit code, so nothing about what bd does changes -- only when it answers.
 *
 * It is slow only while the flag file exists (BW_SLOW_BD_FLAG), so the demo script, which shares this PATH, turns the delay on
 * for the click it is showing and off for its own setup reads. Only a write is slowed; a read answers at once, which is what
 * lets the demo show the stale store next to the pending word.
 *
 *   BW_SLOW_BD_FLAG   path of the flag file: the delay applies while it exists, and its content is the delay in ms
 *   BW_REAL_BD        the real bd binary (absolute path)
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/** Subcommands that change the store; everything else (show, list, ready, ...) is a read and answers at once. */
const WRITE_VERBS = new Set(['update', 'label', 'close', 'create', 'comment', 'comments', 'reopen', 'set-state', 'dep', 'delete', 'remember', 'forget']);

const isWrite = (args) => WRITE_VERBS.has(String(args[0] ?? ''));

/**
 * What the flag file asks of this call: `{ ms, fail }`. The flag holds the delay in ms (`9000`), or `fail:9000` for a write that waits
 * that long and then fails (a failed Start for the demo). A read, a missing flag or a flag with no number asks for nothing.
 */
function planFor(args, flag) {
  const none = { ms: 0, fail: false };
  if (!flag || !isWrite(args)) return none;
  try {
    const text = fs.readFileSync(flag, 'utf8').trim();
    const fail = text.startsWith('fail:');
    const n = Number(fail ? text.slice(5) : text);
    return Number.isFinite(n) && n > 0 ? { ms: n, fail } : none;
  } catch {
    return none;
  }
}

/** The delay in ms the flag file asks for; 0 when it does not exist or holds no positive number. */
const delayFor = (args, flag) => planFor(args, flag).ms;

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Writes the shim (`bd.cmd` on Windows, an executable `bd` elsewhere) into `dir` and returns `dir`. */
function installSlowBd(dir, { win32 = process.platform === 'win32', node = process.execPath } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const self = __filename;
  if (win32) {
    fs.writeFileSync(path.join(dir, 'bd.cmd'), `@echo off\r\n"${node}" "${self}" %*\r\n`);
  } else {
    const file = path.join(dir, 'bd');
    fs.writeFileSync(file, `#!/bin/sh\nexec "${node}" "${self}" "$@"\n`);
    fs.chmodSync(file, 0o755);
  }
  return dir;
}

function main() {
  const args = process.argv.slice(2);
  const real = process.env.BW_REAL_BD;
  if (!real) {
    console.error('slow-bd: BW_REAL_BD is not set');
    process.exit(2);
  }
  const { ms, fail } = planFor(args, process.env.BW_SLOW_BD_FLAG);
  if (ms > 0) sleep(ms);
  if (fail) {
    console.error('Error: the beads database did not accept the write (demo: a failing bd)');
    process.exit(1);
  }
  const r = spawnSync(real, args, { stdio: 'inherit', shell: /\.(cmd|bat)$/i.test(real), windowsHide: true });
  process.exit(r.status ?? 1);
}

if (require.main === module) main();

module.exports = { WRITE_VERBS, isWrite, planFor, delayFor, installSlowBd };
