'use strict';

/*
 * The one resolver for a repo's main (integration) branch name (bw-ktag). Beadweaver used to assume `main` in some
 * places and probe `master`-then-`main` in others, so a repo whose default branch is `master` hit failures (a fetch
 * of `origin main` that does not exist) and a repo with both branches picked differently in the hooks than in the
 * extension. Every caller -- the extension (src/dispatch/mainBranch.ts), the kit's hooks, the dispatch and promote
 * scripts -- resolves through here, in this order:
 *
 *   0. the repo's recorded target branch (bw-rjqy), when one is set in ~/.beadweaver/projects/<name>.json, whether or
 *      not it exists (a missing one is refused by `targetBranchProblem`, never silently replaced by the default);
 *   1. the branch `origin/HEAD` points at (`refs/remotes/origin/HEAD`), when that branch exists locally or as a
 *      remote-tracking ref;
 *   2. local `main`, then local `master`;
 *   3. null -- the repo has no identifiable main branch, and the caller decides what that means (a destructive
 *      caller allows or refuses; a defaulting one falls back to `main`).
 *
 * Local git only, never the network. The user's branch is read, never renamed.
 *
 * Self-contained on purpose (node builtins only): scripts/dispatch/merge-gate.js and the plugin build reach it
 * through kit/hooks/lib/, which the VSIX carves out whole for this file (.vscodeignore).
 */

const { spawnSync, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function git(repoRoot, args) {
  const r = spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  return r.status === 0 && !r.error ? r.stdout.trim() : null;
}

function refExists(repoRoot, ref) {
  return git(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== null;
}

const ORIGIN_HEAD = 'refs/remotes/origin/';

/** The branch name `origin/HEAD` points at, or null (no origin, no origin/HEAD, or it is detached). */
function originHeadBranch(repoRoot) {
  const target = git(repoRoot, ['symbolic-ref', '--quiet', `${ORIGIN_HEAD}HEAD`]);
  return target !== null && target.startsWith(ORIGIN_HEAD) && target.length > ORIGIN_HEAD.length ? target.slice(ORIGIN_HEAD.length) : null;
}

/**
 * The repo's main branch name (`main`, `master`, or whatever `origin/HEAD` names), or null when there is none.
 * `repoRoot` is any directory of the repo (a bead worktree resolves the same as the main checkout: origin/HEAD and
 * the branch refs are shared).
 */
function resolveMainBranch(repoRoot) {
  return recordedTargetBranch(repoRoot) ?? defaultBranch(repoRoot);
}

/** The repo's default branch, ignoring any recorded target (steps 1-3 above). */
function defaultBranch(repoRoot) {
  return pickMainBranch(originHeadBranch(repoRoot), (ref) => refExists(repoRoot, ref));
}

/**
 * Per-repo target branch (bw-rjqy): the branch beads land on when it is not the default branch. Recorded in
 * `<BEADWEAVER_HOME or ~/.beadweaver>/projects/<name>.json` as `targetBranch` (the file mode and storeLocation live in,
 * so nothing is written into a Stealth repo's tree); `<name>` is the main checkout's directory name, the key
 * src/settings/projectSettings.ts uses. Read with node builtins only, to keep this file self-contained.
 * Returns the recorded name, or null when none is recorded (or the file is missing/unreadable/invalid).
 */
function recordedTargetBranch(repoRoot) {
  const name = projectNameOf(repoRoot);
  if (name === null) return null;
  const home = process.env.BEADWEAVER_HOME && process.env.BEADWEAVER_HOME !== '' ? process.env.BEADWEAVER_HOME : path.join(os.homedir(), '.beadweaver');
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(home, 'projects', `${name}.json`), 'utf8'));
    const t = raw && typeof raw === 'object' ? raw.targetBranch : undefined;
    return typeof t === 'string' && t.trim() !== '' ? t.trim() : null;
  } catch {
    return null;
  }
}

/** The directory name of the repo's main checkout, from any of its worktrees (a bead worktree's own name is not the project's). */
function projectNameOf(repoRoot) {
  // File reads only, no git process: callers on the extension host's render path (the decision screen) read the setting
  // without the sync spawn bw-btnm removed from it. Walks up to the nearest `.git`: a directory is the main checkout; a file
  // (`gitdir: <main>/.git/worktrees/<id>`, a linked worktree) leads back to the main checkout's `.git`.
  let dir = path.resolve(repoRoot);
  for (;;) {
    const dotGit = path.join(dir, '.git');
    try {
      const stat = fs.statSync(dotGit);
      if (stat.isDirectory()) return path.basename(dir);
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      const gitdir = m ? path.resolve(dir, m[1]) : null;
      const linked = gitdir === null ? null : /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(gitdir);
      return path.basename(linked ? linked[1] : dir); // a submodule or an odd layout: the folder that holds the .git file
    } catch {
      // no .git here: look one level up
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * A ref git can compare against for `branch` (bw-rjqy): the local branch, else `origin/<branch>` when only the remote-tracking
 * copy exists (a target the human never checked out), else the name itself.
 */
function comparableRef(repoRoot, branch) {
  if (refExists(repoRoot, `refs/heads/${branch}`)) return branch;
  return refExists(repoRoot, `${ORIGIN_HEAD}${branch}`) ? `origin/${branch}` : branch;
}

/**
 * Why the recorded target cannot be used, or null when none is recorded or it exists (locally, or as a remote-tracking
 * ref on origin -- local git only). The launch and the merge refuse on this message instead of landing on a default.
 */
function targetBranchProblem(repoRoot) {
  const target = recordedTargetBranch(repoRoot);
  if (target === null) return null;
  if (refExists(repoRoot, `refs/heads/${target}`) || refExists(repoRoot, `${ORIGIN_HEAD}${target}`)) return null;
  return `The recorded target branch "${target}" does not exist locally or on origin (set in ${path.join('~', '.beadweaver', 'projects', `${projectNameOf(repoRoot)}.json`)}, "targetBranch"). Create or fetch it, or remove the setting to land on the default branch.`;
}

/**
 * The decision, with no git in it: `originHead` is the branch name origin/HEAD points at (or null) and `hasRef(ref)`
 * says whether a full ref (`refs/heads/x`, `refs/remotes/origin/x`) exists. Unit-tested as a table.
 */
function pickMainBranch(originHead, hasRef) {
  if (originHead && (hasRef(`refs/heads/${originHead}`) || hasRef(`${ORIGIN_HEAD}${originHead}`))) {
    return originHead;
  }
  for (const candidate of ['main', 'master']) {
    if (hasRef(`refs/heads/${candidate}`)) return candidate;
  }
  return null;
}

/** `git` without blocking the thread (bw-btnm): the extension host must not spawn synchronously per bead. */
function gitAsync(repoRoot, args) {
  return new Promise((resolve) => {
    execFile('git', ['-C', repoRoot, ...args], { encoding: 'utf8', windowsHide: true, timeout: 30000 }, (err, stdout) => {
      resolve(err ? null : String(stdout).trim());
    });
  });
}

/** `resolveMainBranch` over async git: the same order, no thread blocked. */
async function resolveMainBranchAsync(repoRoot) {
  const recorded = recordedTargetBranch(repoRoot); // a small file read plus one git call; the recorded target wins (bw-rjqy)
  if (recorded !== null) return recorded;
  const exists = async (ref) => (await gitAsync(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) !== null;
  const target = await gitAsync(repoRoot, ['symbolic-ref', '--quiet', `${ORIGIN_HEAD}HEAD`]);
  const originHead = target !== null && target.startsWith(ORIGIN_HEAD) && target.length > ORIGIN_HEAD.length ? target.slice(ORIGIN_HEAD.length) : null;
  if (originHead && ((await exists(`refs/heads/${originHead}`)) || (await exists(`${ORIGIN_HEAD}${originHead}`)))) {
    return originHead;
  }
  for (const candidate of ['main', 'master']) {
    if (await exists(`refs/heads/${candidate}`)) return candidate;
  }
  return null;
}

module.exports = { resolveMainBranch, resolveMainBranchAsync, pickMainBranch, originHeadBranch, defaultBranch, recordedTargetBranch, targetBranchProblem, comparableRef };
