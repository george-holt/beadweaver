'use strict';

/*
 * The one resolver for a repo's main (integration) branch name (bw-ktag). Beadweaver used to assume `main` in some
 * places and probe `master`-then-`main` in others, so a repo whose default branch is `master` hit failures (a fetch
 * of `origin main` that does not exist) and a repo with both branches picked differently in the hooks than in the
 * extension. Every caller -- the extension (src/dispatch/mainBranch.ts), the kit's hooks, the dispatch and promote
 * scripts -- resolves through here, in this order:
 *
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
  return pickMainBranch(originHeadBranch(repoRoot), (ref) => refExists(repoRoot, ref));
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

module.exports = { resolveMainBranch, resolveMainBranchAsync, pickMainBranch, originHeadBranch };
