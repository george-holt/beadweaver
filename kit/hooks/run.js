#!/usr/bin/env node
'use strict';

/*
 * Kit hook resolver (bw-rcxh.3, bw-axzc.1). Every kit hook entry in .claude/settings.json runs
 * `node <git-common-dir>/beadweaver/run.js <hook-name>`; this runs that hook from main's COMMITTED
 * .claude/kit, never from any working tree.
 *
 * Why: a working tree follows whatever its branch holds. A dispatched session's $CLAUDE_PROJECT_DIR is its bead
 * worktree, whose kit the agent can edit; the main checkout's kit changes with every `git checkout` the human
 * makes (22 of 24 local branches carried a different kit on 2026-10-29, and a branch without a hook switched it
 * off). So the governing kit is main's tree id of .claude/kit, extracted once to
 * <git-common-dir>/beadweaver/kit/<tree id>/ and refreshed by the next hook run after main moves: no install
 * step in any working tree. Hook state lives in <git-common-dir>/beadweaver/state/ (lib/kit-location.js).
 *
 * This file is itself installed to <git-common-dir>/beadweaver/run.js by scripts/kit/install.js, because the
 * command in settings.json must point outside every working tree, or the resolver stays branch-dependent.
 *
 * Not in a git repo, no main branch, or main has no such hook: exit 0 with a note on stderr -- the kit allows on
 * ambiguity, and a hook that is not committed on main constrains nothing yet.
 *
 * Usage: node run.js <hook-name>      (stdin, stdout, stderr and the exit code pass through)
 *
 * Neither child can block this wrapper forever (bw-tzrz): four wrappers whose Claude session had gone sat for ten
 * days in a spawnSync with no timeout. Each git call and the extraction get 30 s; the hook gets
 * BW_KIT_HOOK_TIMEOUT_MS, by default 1260 s, just past the longest hook timeout settings.fragment.json sets
 * (1200 s), so a timeout Claude Code enforces still fires first. A hook killed here exits 1 (non-blocking for
 * Claude Code) with a note on stderr.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const GIT_TIMEOUT_MS = 30 * 1000;
const HOOK_TIMEOUT_MS = Number(process.env.BW_KIT_HOOK_TIMEOUT_MS) || 1260 * 1000;

const git = (gitDir, args, opts = {}) =>
  spawnSync('git', ['--git-dir', gitDir, ...args], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, ...opts });

function commonDir(dir) {
  try {
    const r = spawnSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS });
    return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  } catch {
    return null;
  }
}

// main's .claude/kit tree id: 'master' if it exists, else 'main' (lib/git-workspace.js resolveBaseRef).
function kitTreeId(gitDir) {
  for (const branch of ['master', 'main']) {
    const r = git(gitDir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}:.claude/kit`]);
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return null;
}

// Extracts the tree into kit/<id>, once: into a scratch directory first, then renamed into place, so a hook
// racing another never sees a half-written copy.
function materialize(gitDir, treeId, kitRoot) {
  const dest = path.join(kitRoot, treeId);
  if (fs.existsSync(path.join(dest, '.complete'))) return dest;
  const archive = git(gitDir, ['archive', '--format=tar', treeId], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  if (archive.status !== 0) {
    process.stderr.write(`kit run.js: git archive failed: ${String(archive.stderr)} ${archive.error || ''}\n`);
    return null;
  }
  fs.mkdirSync(kitRoot, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(kitRoot, '.tmp-'));
  try {
    // cwd, not -C: GNU tar reads a Windows drive path ("C:\...") as host:path.
    const untar = spawnSync('tar', ['-xf', '-'], { cwd: scratch, input: archive.stdout, timeout: GIT_TIMEOUT_MS });
    if (untar.status !== 0) {
      process.stderr.write(`kit run.js: tar failed: ${String(untar.stderr)} ${untar.error || ''}\n`);
      return null;
    }
    fs.writeFileSync(path.join(scratch, '.complete'), `${treeId}\n`);
    fs.rmSync(dest, { recursive: true, force: true }); // an interrupted earlier extraction, never a complete one
    fs.renameSync(scratch, dest);
    return dest;
  } catch (e) {
    process.stderr.write(`kit run.js: extraction failed: ${e.message}\n`);
    return fs.existsSync(path.join(dest, '.complete')) ? dest : null; // lost a race to a complete copy
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function main() {
  const name = process.argv[2];
  if (!name || !/^[a-z0-9][a-z0-9-]*$/i.test(name)) {
    process.stderr.write(`kit run.js: not a kit hook name: ${name}\n`);
    process.exit(1);
  }
  const gitDir = commonDir(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  if (!gitDir) {
    process.stderr.write('kit run.js: not inside a git repository, kit hook not run\n');
    process.exit(0);
  }
  const treeId = kitTreeId(gitDir);
  if (!treeId) {
    process.stderr.write('kit run.js: main has no committed .claude/kit, kit hook not run\n');
    process.exit(0);
  }
  const kit = materialize(gitDir, treeId, path.join(gitDir, 'beadweaver', 'kit'));
  if (!kit) {
    process.stderr.write(`kit run.js: could not extract main's .claude/kit (${treeId}), kit hook not run\n`);
    process.exit(0);
  }
  const script = path.join(kit, 'hooks', `${name}.js`);
  if (!fs.existsSync(script)) {
    process.stderr.write(`kit run.js: ${script} does not exist, kit hook not run\n`);
    process.exit(0);
  }
  const r = spawnSync(process.execPath, [script], { stdio: 'inherit', env: process.env, timeout: HOOK_TIMEOUT_MS });
  if (r.error && /** @type {NodeJS.ErrnoException} */ (r.error).code === 'ETIMEDOUT') process.stderr.write(`kit run.js: ${name} timed out after ${HOOK_TIMEOUT_MS} ms and was killed\n`);
  process.exit(r.status === null ? 1 : r.status);
}

main();
