'use strict';
/**
 * How a test starts the real `bd` (bw-ecuc). On Windows `bd` on PATH is `bd.cmd`, an npm launcher that can only be
 * spawned through a shell (cmd.exe), which re-splits a multi-word or multi-line argument. The program itself sits
 * next to the launcher at `node_modules/@beads/bd/bin/bd.exe`; this finds it (`BW_BD_EXE` if set, else a scan of PATH
 * for the launcher's folder, once per process) and spawns it with plain argv and no shell. Where no exe is found,
 * tests fall back to the launcher through a shell on Windows; elsewhere `bd` itself is the program.
 *
 * Plain CommonJS so the script tier (no compile step) and, through src/test/fakes/realBd.ts, the integration tier
 * share one implementation. The kit's tests cannot require outside kit/ and use the kit's own runner
 * (kit/hooks/lib/bd-common.js). Tests never write `shell: process.platform === 'win32'` for bd themselves:
 * src/test/suite/realBdLint.test.ts fails the build if one does.
 */
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** The exe under one PATH folder that holds the npm launcher, or undefined. */
function exeBesideLauncher(dir, exists = fs.existsSync) {
  if (!dir || !exists(path.join(dir, 'bd.cmd'))) return undefined;
  const exe = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe');
  return exists(exe) ? exe : undefined;
}

/** The command to spawn for a platform and environment: `BW_BD_EXE`, then each PATH folder, else the launcher. */
function resolveBdCommand(platform, env, exists = fs.existsSync) {
  if (platform !== 'win32') return { command: 'bd', shell: false };
  if (env.BW_BD_EXE && exists(env.BW_BD_EXE)) return { command: env.BW_BD_EXE, shell: false };
  // PATH of the platform asked about (win32 is ';'), not of the host running the test: a Linux run of the win32 tests
  // would otherwise split 'C:/nvm/nodejs' at its drive colon (bw-ufnv).
  for (const dir of (env.PATH ?? env.Path ?? '').split(';')) {
    const exe = exeBesideLauncher(dir, exists);
    if (exe) return { command: exe, shell: false };
  }
  return { command: 'bd', shell: true };
}

let current;

/** The command to spawn for bd, resolved on first use in this process. */
function bdCommand() {
  current ??= resolveBdCommand(process.platform, process.env);
  return current;
}

/** Spawn bd for a test: `bdSpawn(['list'], { cwd })`. Output is utf8 text. */
function bdSpawn(args, opts = {}) {
  const { command, shell } = bdCommand();
  return spawnSync(command, args, { ...opts, encoding: 'utf8', shell });
}

/** Run bd and return its stdout; throws on a non-zero exit, like execFileSync. */
function runBd(args, opts = {}) {
  const { command, shell } = bdCommand();
  return String(execFileSync(command, args, { encoding: 'utf8', shell, ...opts }) ?? '');
}

/** Is a real bd installed? (The suites skip when it is not.) */
function bdAvailable() {
  try {
    runBd(['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

module.exports = { exeBesideLauncher, resolveBdCommand, bdCommand, bdSpawn, runBd, bdAvailable };
