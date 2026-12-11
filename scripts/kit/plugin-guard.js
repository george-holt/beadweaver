#!/usr/bin/env node
'use strict';

/*
 * The guard runner of the shipped plugin (bw-thax.4, epic bw-njnn). scripts/kit/build-plugin.js copies this file to
 * plugin/hooks/guard.js, and plugin/hooks/hooks.json runs every safety guard through it:
 *
 *   node "${CLAUDE_PLUGIN_ROOT}/hooks/guard.js" <guard-name>      (stdin, stdout, stderr and the exit code pass through)
 *
 * It runs plugin/hooks/<guard-name>.js, the copy built into the installed extension, so a repo with nothing of
 * Beadweaver's installed is still guarded -- unless the repo's own kit already runs that guard for this session, in
 * which case it stands down, so one refused command is refused once, with one message.
 *
 * "The repo's own kit already runs it" is all four of (inRepoKitGoverns), the same conditions kit/hooks/run.js needs
 * before it runs a hook:
 *   1. the project's .claude/settings.json registers `<git-common-dir>/beadweaver/run.js <guard-name>`;
 *   2. the project is inside a git repository;
 *   3. <git-common-dir>/beadweaver/run.js exists;
 *   4. the repo's main branch commits .claude/kit/hooks/<guard-name>.js -- or, when main commits no .claude/kit at all
 *      (this repo, bw-ktzf: the install is untracked), the main checkout's own .claude/kit/hooks/<guard-name>.js exists.
 * Anything less and this copy runs. That is deliberate: there is no setting, environment variable or repo file that
 * switches a safety guard off (the decision on bw-njnn). A session cannot make this copy stand down without the
 * in-repo guard really being there: condition 4 reads main's committed tree, which only the merge queue moves. Editing
 * the worktree's settings.json to drop a registration makes this copy run, it never leaves the session unguarded.
 *
 * Self-contained on purpose (node builtins only, like run.js): it is the one file every guard call goes through.
 * The main-branch order is run.js's own (origin/HEAD's target, else main, else master), inlined for the same reason.
 *
 * Not a git repository, an unreadable settings file, an unknown guard name: the guard copy runs, or (for a name
 * that is not a guard file here) nothing runs and the call is allowed with a note on stderr, as the kit does on
 * ambiguity.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const GIT_TIMEOUT_MS = 30 * 1000;
// Just past the longest hook timeout hooks.json sets, so a timeout Claude Code enforces still fires first (as run.js).
const HOOK_TIMEOUT_MS = Number(process.env.BW_KIT_HOOK_TIMEOUT_MS) || 60 * 1000;
const HOOK_NAME = /^[a-z0-9][a-z0-9-]*$/i;

const git = (gitDir, args) => spawnSync('git', ['--git-dir', gitDir, ...args], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, windowsHide: true });

function commonDir(dir) {
  try {
    const r = spawnSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, windowsHide: true });
    return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  } catch {
    return null;
  }
}

/** A copy of run.js's mainBranch: keep the two the same. scripts/kit/plugin-guard.test.js covers main and master. */
function mainBranch(gitDir) {
  const has = (ref) => git(gitDir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).status === 0;
  const head = git(gitDir, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  const target = head.status === 0 ? head.stdout.trim() : '';
  const name = target.startsWith('refs/remotes/origin/') ? target.slice('refs/remotes/origin/'.length) : '';
  if (name && (has(`refs/heads/${name}`) || has(`refs/remotes/origin/${name}`))) return name;
  for (const branch of ['main', 'master']) if (has(`refs/heads/${branch}`)) return branch;
  return null;
}

/** True when a Claude Code settings file's text registers the in-repo kit's resolver for `hook` (kit/settings.fragment.json's shape). */
function registersHook(settingsText, hook) {
  if (!HOOK_NAME.test(hook)) return false;
  let settings;
  try {
    settings = JSON.parse(settingsText);
  } catch {
    return false;
  }
  const events = settings && typeof settings === 'object' && settings.hooks && typeof settings.hooks === 'object' ? Object.values(settings.hooks) : [];
  const re = new RegExp(`beadweaver/run\\.js["']?\\s+${hook}(?![\\w-])`);
  return events
    .flatMap((groups) => (Array.isArray(groups) ? groups : []))
    .some((group) => group && Array.isArray(group.hooks) && group.hooks.some((h) => h && typeof h.command === 'string' && re.test(h.command)));
}

/** True when the repo's own kit runs `hook` for a session whose project directory is `projectDir` (the four conditions above). */
function inRepoKitGoverns(projectDir, hook) {
  let text;
  try {
    text = fs.readFileSync(path.join(projectDir, '.claude', 'settings.json'), 'utf8');
  } catch {
    return false;
  }
  if (!registersHook(text, hook)) return false;
  const gitDir = commonDir(projectDir);
  if (!gitDir) return false;
  if (!fs.existsSync(path.join(gitDir, 'beadweaver', 'run.js'))) return false;
  const branch = mainBranch(gitDir);
  if (branch === null) return false;
  // run.js's own rule (bw-ktzf): main's committed .claude/kit governs when main commits one; only when it commits
  // none does the untracked install in the main checkout (<repo>/.claude/kit, never a bead worktree's) govern.
  if (git(gitDir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}:.claude/kit`]).status === 0) {
    return git(gitDir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}:.claude/kit/hooks/${hook}.js`]).status === 0;
  }
  return fs.existsSync(path.join(path.dirname(gitDir), '.claude', 'kit', 'hooks', `${hook}.js`));
}

function main() {
  const name = process.argv[2];
  if (!name || !HOOK_NAME.test(name)) {
    process.stderr.write(`plugin guard.js: not a guard name: ${name}\n`);
    process.exit(1);
  }
  const script = path.join(__dirname, `${name}.js`);
  if (!fs.existsSync(script)) {
    process.stderr.write(`plugin guard.js: ${script} does not exist, guard not run\n`);
    process.exit(0);
  }
  if (inRepoKitGoverns(process.env.CLAUDE_PROJECT_DIR || process.cwd(), name)) process.exit(0); // the repo's own kit refuses it, once
  const r = spawnSync(process.execPath, [script], { stdio: 'inherit', env: process.env, timeout: HOOK_TIMEOUT_MS, windowsHide: true });
  if (r.error && /** @type {NodeJS.ErrnoException} */ (r.error).code === 'ETIMEDOUT') process.stderr.write(`plugin guard.js: ${name} timed out after ${HOOK_TIMEOUT_MS} ms and was killed\n`);
  process.exit(r.status === null ? 1 : r.status);
}

if (require.main === module) main();
module.exports = { inRepoKitGoverns, registersHook, mainBranch };
