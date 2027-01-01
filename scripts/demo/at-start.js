'use strict';
/**
 * Runs a capture on the commit a bead branch started from (bw-czcn.4), so the user can see the same screen as it was.
 * `npm run demo:record` uses it for the before recording; any other capture command can.
 *
 *   startingCommit(cwd) -> sha, or undefined when the checkout has no target branch to have started from
 *   atStartingCommit(cwd, fn, { sha, log }) -> fn({ dir, sha }) on a temporary worktree of that commit, installed and
 *                        compiled; the worktree is removed whether fn returned or threw
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

// The landed tree first (a queue merge moves it, not the user's main), then the ordinary names of a target branch.
const TARGETS = ['refs/beadweaver/main', 'refs/remotes/origin/HEAD', 'main', 'master'];

function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : undefined;
}

/** The merge base of HEAD with the target branch; of several names for it, the one that leaves the fewest commits. */
function startingCommit(cwd) {
  let best;
  for (const ref of TARGETS) {
    const base = git(cwd, 'merge-base', 'HEAD', ref);
    if (base && (!best || git(cwd, 'merge-base', '--is-ancestor', best, base) !== undefined)) best = base;
  }
  return best;
}

function npm(dir, args) {
  const r = spawnSync(`npm ${args}`, { cwd: dir, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`building the starting commit failed (npm ${args}):\n${`${r.stdout}\n${r.stderr}`.trim().slice(-4000)}`);
}

const readText = (file) => {
  try {
    return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  } catch {
    return undefined;
  }
};

/** The installed packages of the checkout at `top`, which a bead worktree may take from a folder above it. */
function installedPackages(top) {
  for (let dir = path.resolve(top); ; dir = path.dirname(dir)) {
    const found = path.join(dir, 'node_modules');
    if (fs.existsSync(found)) return found;
    if (dir === path.dirname(dir)) return undefined;
  }
}

/** Installs (or borrows) the packages of the worktree at `dir` and compiles it, when it has anything to compile. */
function build(dir, top, log) {
  const manifest = JSON.parse(readText(path.join(dir, 'package.json')) ?? '{}');
  const lock = readText(path.join(dir, 'package-lock.json'));
  const installed = installedPackages(top);
  if (lock !== readText(path.join(top, 'package-lock.json'))) {
    log('the starting commit has other dependencies: installing them');
    npm(dir, lock === undefined ? 'install' : 'ci');
  } else if (installed) {
    fs.symlinkSync(installed, path.join(dir, 'node_modules'), 'junction');
  }
  if (manifest.scripts?.compile) {
    log('compiling the starting commit');
    npm(dir, 'run compile');
  }
}

async function atStartingCommit(cwd, fn, { sha = startingCommit(cwd), log = console.log } = {}) {
  if (!sha) throw new Error(`no starting commit: ${cwd} shares no history with a target branch`);
  const top = git(cwd, 'rev-parse', '--show-toplevel');
  const scratch = tempWorkspace('bw-start-');
  const dir = path.join(scratch, 'tree');
  const remove = () => {
    // The link to the packages goes first, by itself: removing a worktree can follow a junction and empty its target.
    const link = path.join(dir, 'node_modules');
    if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link);
    git(top, 'worktree', 'remove', '--force', dir);
    removeTempWorkspace(scratch);
    git(top, 'worktree', 'prune');
  };
  try {
    if (git(top, 'worktree', 'add', '--detach', dir, sha) === undefined) throw new Error(`could not check out the starting commit ${sha}`);
    build(dir, top, log);
    return await fn({ dir, sha });
  } finally {
    remove();
  }
}

module.exports = { startingCommit, atStartingCommit };
