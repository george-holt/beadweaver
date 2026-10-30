#!/usr/bin/env node
'use strict';

/*
 * Kit hook resolver (bw-rcxh.3). Every kit hook entry in .claude/settings.json runs
 * `node <main checkout>/.claude/kit/hooks/run.js <hook-name>`; this runs the MAIN checkout's copy of
 * that hook, never the project dir's own.
 *
 * Why: a dispatched session's $CLAUDE_PROJECT_DIR is its bead worktree, which carries its own checkout
 * of the guards. If the hook ran from there, the agent could edit the guard that constrains it and the
 * edit would take effect on its next tool call. The main checkout is outside the worktree and is
 * protected by the claim guard (kit paths need a human confirmation), so the guard stays out of reach.
 *
 * The main checkout is found from CLAUDE_PROJECT_DIR (else cwd) with `git rev-parse --git-common-dir`.
 * Not in a git repo, or the main checkout has no such hook: exit 0 with a note on stderr -- the kit
 * allows on ambiguity, and a hook that is not installed there constrains nothing yet.
 *
 * Usage: node run.js <hook-name>      (stdin, stdout, stderr and the exit code pass through)
 *
 * Neither child can block this wrapper forever (bw-tzrz): four wrappers whose Claude session had gone sat for ten
 * days in a spawnSync with no timeout. The git lookup gets 30 s; the hook gets BW_KIT_HOOK_TIMEOUT_MS, by default
 * 1260 s, just past the longest hook timeout settings.fragment.json sets (1200 s), so a timeout Claude Code
 * enforces still fires first. A hook killed here exits 1 (non-blocking for Claude Code) with a note on stderr.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const GIT_TIMEOUT_MS = 30 * 1000;
const HOOK_TIMEOUT_MS = Number(process.env.BW_KIT_HOOK_TIMEOUT_MS) || 1260 * 1000;

function mainRoot(dir) {
  try {
    const r = spawnSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS });
    if (r.status !== 0) return null;
    return path.dirname(r.stdout.trim());
  } catch {
    return null;
  }
}

function main() {
  const name = process.argv[2];
  if (!name || !/^[a-z0-9][a-z0-9-]*$/i.test(name)) {
    process.stderr.write(`kit run.js: not a kit hook name: ${name}\n`);
    process.exit(1);
  }
  const root = mainRoot(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  if (!root) {
    process.stderr.write('kit run.js: not inside a git repository, kit hook not run\n');
    process.exit(0);
  }
  const script = path.join(root, '.claude', 'kit', 'hooks', `${name}.js`);
  if (!fs.existsSync(script)) {
    process.stderr.write(`kit run.js: ${script} does not exist, kit hook not run\n`);
    process.exit(0);
  }
  const r = spawnSync(process.execPath, [script], { stdio: 'inherit', env: process.env, timeout: HOOK_TIMEOUT_MS });
  if (r.error && r.error.code === 'ETIMEDOUT') process.stderr.write(`kit run.js: ${name} timed out after ${HOOK_TIMEOUT_MS} ms and was killed\n`);
  process.exit(r.status === null ? 1 : r.status);
}

main();
