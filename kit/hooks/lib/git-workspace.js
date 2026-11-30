'use strict';

/*
 * Bead-owned Git workspaces: Bead -> branch + worktree, deterministic from
 * the Bead id. See .claude/kit/POLICY.md, "Bead ownership, enforced at
 * stop" and machineTranslate-n3c for the design this implements.
 *
 * The durable model: Bead owns workspace; Claude session temporarily owns
 * Bead. Git (branches, worktrees) and Beads (metadata) are the only sources
 * of truth -- nothing here keeps a parallel state store.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { issuesWithMetadataKey, showBead, runBd } = require('./bd-common');
const { resolveMainBranch } = require('./main-branch');

class WorkspaceConflictError extends Error {}

/* issue_type values that get a dedicated branch/worktree. Epics are
 * containers, not implementation. (The `decision` type is retired, bw-vgab:
 * bd-create-guard.js refuses to create one, so it is no longer special here.) */
const NON_IMPLEMENTATION_TYPES = new Set(['epic']);
function isImplementationType(issueType) {
  return !NON_IMPLEMENTATION_TYPES.has(issueType);
}

function beadBranch(beadId) {
  return `bead/${beadId}`;
}

function beadWorktreePath(repoRoot, beadId) {
  return path.join(repoRoot, '.beads', 'worktrees', beadId).replace(/\\/g, '/');
}

/* Inverse of beadWorktreePath: recover the main repo root from a recorded
 * worktree path + the Bead id that produced it, with no extra git call. */
function repoRootFromWorktreePath(worktreePath, beadId) {
  const suffix = `/.beads/worktrees/${beadId}`;
  const normalized = worktreePath.replace(/\\/g, '/');
  return normalized.endsWith(suffix) ? normalized.slice(0, -suffix.length) : null;
}

function normalizePath(p) {
  return path.resolve(p).replace(/\\/g, '/').toLowerCase();
}

function git(args, opts = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    ...opts,
  });
}

function getRepoRoot(cwd) {
  return git(['-C', cwd, 'rev-parse', '--show-toplevel']).trim();
}

/* Like resolveMainRepoRoot, but null instead of throwing when `p` isn't
 * inside any git repository -- the primitive both the multi-repo confinement
 * guard (machineTranslate-0pdg.19) and the edit-requires-a-repo invariant use
 * to ask "is this arbitrary path inside a repo at all", not just "what repo
 * is my configured cwd in". `p` may be a file or a directory; git resolves
 * either.
 *
 * Deliberately the MAIN root (via --git-common-dir), not getRepoRoot's
 * --show-toplevel: an edit inside a Bead's own worktree must resolve to the
 * same repoRoot that was recorded when that worktree was created from the
 * main checkout, or confinement's lookup would treat "inside my own
 * worktree" as an unrecognized THIRD repo and try to nest another worktree
 * inside it -- reproduced live the first time this guard tried to allow an
 * edit inside a just-created worktree (test-multi-repo-workspace.js
 * scenario 2, before this fix).
 *
 * A path whose directories don't exist yet (a Write creating a new
 * subdirectory) is resolved from its nearest existing ancestor: git can't
 * run in a missing directory, and treating that as "not in a repo" both
 * denied legitimate writes and skipped worktree confinement for them
 * (beadweaver-6wh).
 */
function repoRootOrNull(p) {
  let dir = path.resolve(p);
  while (!fs.existsSync(dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  try {
    return resolveMainRepoRoot(dir);
  } catch {
    return null;
  }
}

/*
 * A Bead's workspaces, one per repo it has touched, as
 * [{ repoRoot, worktreePath, branch }, ...]. Reads BOTH the current
 * multi-repo metadata (`git_workspaces`, a JSON array, keyed implicitly by
 * repoRoot) and the older singular keys (`git_repo_root`/`git_worktree_path`/
 * `git_branch`) that every Bead claimed before machineTranslate-0pdg.19 still
 * carries and that bd-claim.js's lazy-claim path still stamps for a fresh
 * claim's own (first, "primary") repo -- see stampWorkspaceEntry. The
 * singular entry is only added if `git_workspaces` doesn't already have one
 * for that repoRoot, so a Bead updated by the new code never reports the same
 * repo twice.
 */
function parseWorkspaceEntries(bead) {
  const meta = (bead && bead.metadata) || {};
  const entries = [];
  if (meta.git_workspaces) {
    try {
      const parsed = JSON.parse(meta.git_workspaces);
      if (Array.isArray(parsed)) entries.push(...parsed);
    } catch {
      // corrupt/hand-edited value -- ignore rather than guess
    }
  }
  // git_repo_root is only ever stamped by bd-claim.js's LAZY path (no
  // --with-workspace) -- an eager `--with-workspace` claim goes straight to
  // git_worktree_path/git_branch and never sets it. So the primary repo's
  // root has to be recoverable from EITHER: git_repo_root directly, or (for
  // an eager claim) derived back out of git_worktree_path, which is always
  // "<repoRoot>/.beads/worktrees/<beadId>".
  const legacyRepoRoot =
    meta.git_repo_root || (meta.git_worktree_path && bead.id ? repoRootFromWorktreePath(meta.git_worktree_path, bead.id) : null);
  if (legacyRepoRoot) {
    const target = normalizePath(legacyRepoRoot);
    const already = entries.some((e) => e.repoRoot && normalizePath(e.repoRoot) === target);
    if (!already) {
      entries.push({
        repoRoot: legacyRepoRoot,
        worktreePath: meta.git_worktree_path || null,
        branch: meta.git_branch || null,
      });
    }
  }
  return entries;
}

/* This Bead's recorded workspace for `repoRoot`, or null if it hasn't
 * touched that repo yet. */
function findWorkspaceEntry(bead, repoRoot) {
  const target = normalizePath(repoRoot);
  return parseWorkspaceEntries(bead).find((e) => e.repoRoot && normalizePath(e.repoRoot) === target) || null;
}

/*
 * The `--set-metadata git_workspaces=<json>` args to record a new/updated
 * entry for `repoRoot`, folding in whatever this Bead already had (including
 * anything only visible via the legacy singular keys, so it's never silently
 * dropped once a second repo shows up). Replaces any existing entry for the
 * same repoRoot rather than duplicating it.
 */
function workspacesMetadataArgs(bead, entry) {
  const target = normalizePath(entry.repoRoot);
  const entries = parseWorkspaceEntries(bead).filter((e) => !e.repoRoot || normalizePath(e.repoRoot) !== target);
  entries.push(entry);
  return ['--set-metadata', `git_workspaces=${JSON.stringify(entries)}`];
}

/*
 * The main repo root, correct even when `cwd` is inside a linked worktree
 * (where --show-toplevel, and so getRepoRoot, returns that worktree's own
 * root instead -- the pre-existing quirk noted in machineTranslate-rs61's
 * "nested worktree" failure mode). --git-common-dir always resolves to the
 * main repo's real .git directory regardless of which worktree you ask
 * from; its parent is the root retirement needs, since bead worktrees and
 * their .beads/worktrees/* paths are only meaningful relative to the main
 * repo, not to whichever worktree happened to invoke the sweep.
 */
function resolveMainRepoRoot(cwd) {
  const commonDir = git(['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
  return path.dirname(commonDir).replace(/\\/g, '/');
}

/* The repo's main branch (lib/main-branch.js: origin/HEAD's target, then local main, then master), else whatever the
 * repo's current branch is. */
function resolveBaseRef(repoRoot) {
  const main = resolveMainBranch(repoRoot);
  if (main !== null) return main;
  return git(['-C', repoRoot, 'rev-parse', '--abbrev-ref', 'HEAD']).trim();
}

/* The merge queue's integration ref (docs/design/main-authority.md 4.1): what has landed, kept outside refs/heads/. */
function landedRefName(base) {
  return `refs/beadweaver/${base}`;
}

/* The commit the integration ref points at, or null when it does not exist. One local git call, never the network. */
function readLandedRef(repoRoot, base) {
  try {
    return git(['-C', repoRoot, 'rev-parse', '--verify', '--quiet', `${landedRefName(base)}^{commit}`]).trim() || null;
  } catch {
    return null;
  }
}

/*
 * bw-mjzh.4 (docs/design/main-authority.md 4.5): where a NEW bead branch is cut from -- the integration ref, as a
 * sha (so a concurrent update cannot move it). Local main lags what the queue has landed whenever its post-push
 * ff of the main checkout is refused, so a branch cut from local main starts behind. One local read, no fetch: the
 * catch-up keeps the ref close to origin. Ref absent (never bootstrapped): the local base, with a `note` saying so
 * when there is an origin local could lag; no origin: local, no note. Mirrors src/dispatch/beadWorkspaces.ts
 * startPoint. Returns { ref, note }.
 */
function resolveStartPoint(repoRoot) {
  const base = resolveBaseRef(repoRoot);
  const local = { ref: base, note: null };
  const landed = landedRefName(base);
  const tip = readLandedRef(repoRoot, base);
  if (tip === null) {
    try {
      git(['-C', repoRoot, 'remote', 'get-url', 'origin']);
    } catch {
      return local; // no origin: nothing local could lag
    }
    return { ref: base, note: `${landed} does not exist yet; cut from local ${base}, which may lag origin` };
  }
  let localTip;
  try {
    localTip = git(['-C', repoRoot, 'rev-parse', '--verify', '--quiet', `refs/heads/${base}^{commit}`]).trim();
  } catch {
    localTip = null; // the base is the current branch name, not a branch (an empty repo): the ref still stands
  }
  if (tip === localTip) return local;
  if (localTip !== null) {
    // bw-fegj: local base strictly ahead of a lagging ref (merges made outside the queue) -- the ref is the stale one.
    try {
      git(['-C', repoRoot, 'merge-base', '--is-ancestor', tip, localTip]);
      return local;
    } catch {
      // not a descendant: diverged, keep the ref
    }
  }
  return { ref: tip, note: `cut from ${landed} (${tip.slice(0, 8)}); local ${base} differs` };
}

function branchExists(repoRoot, branch) {
  try {
    git(['-C', repoRoot, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

/* Parses `git worktree list --porcelain` into [{ path, branch }], branch
 * null for a detached worktree. */
function listWorktrees(repoRoot) {
  const out = git(['-C', repoRoot, 'worktree', 'list', '--porcelain']);
  const blocks = out.split(/\r?\n\r?\n/).filter((b) => b.trim());
  return blocks.map((block) => {
    const lines = block.split(/\r?\n/);
    const pathLine = lines.find((l) => l.startsWith('worktree '));
    const branchLine = lines.find((l) => l.startsWith('branch '));
    return {
      path: pathLine ? pathLine.slice('worktree '.length).trim() : null,
      branch: branchLine ? branchLine.slice('branch refs/heads/'.length).trim() : null,
    };
  });
}

/*
 * Any OTHER open Bead already claiming this exact deterministic path or
 * branch? Structurally near-impossible (paths are id-derived), but cheap to
 * check and directly guards against hand-edited/corrupted metadata causing
 * two Beads to be mapped to the same workspace.
 *
 * `bdCwd` is deliberately a separate parameter from the target repo (which
 * may have no Beads project of its own at all, e.g. a second repo a Bead is
 * touching for the first time -- machineTranslate-0pdg.19): this is a `bd`
 * query, so it must run against a directory bd can actually resolve to this
 * Bead's own store, not against the git repo the workspace is being created
 * in.
 */
function findConflictingBead(beadId, worktreePath, branch, bdCwd) {
  const candidates = issuesWithMetadataKey('git_worktree_path', bdCwd);
  return candidates.find(
    (b) =>
      b.id !== beadId &&
      b.metadata &&
      (b.metadata.git_worktree_path === worktreePath || b.metadata.git_branch === branch)
  );
}

/*
 * Look up (never mutate) the deterministic workspace for beadId: its branch,
 * its worktree path, whether a worktree already exists there, and whether a
 * same-named branch is sitting unattached (orphaned by a prior worktree
 * removal). Throws WorkspaceConflictError if what's on disk already
 * disagrees with itself or with another Bead's recorded workspace.
 *
 * This is reconcileWorkspace's read-only half, split out
 * (machineTranslate-0pdg.6) so a caller that only needs to know "does this
 * already exist, and is it dirty" -- bd-claim.js's default lazy claim path --
 * can get that answer without paying for a `git worktree add`.
 *
 * The MAIN repo root, not --show-toplevel: a claim run with cwd inside
 * another Bead's worktree (the /bead -> /clear -> /bead loop) must not nest
 * the new workspace inside that worktree (beadweaver-6b0).
 *
 * `bdCwd` (default: `cwd`) is where the Bead's own `bd` queries are run from
 * -- distinct from `cwd` when the workspace being located is for a SECOND
 * repo the Bead is only now touching (bd-claim-guard.js's lazy multi-repo
 * trigger), which has no Beads project of its own to query.
 */
function locateWorkspace(beadId, cwd, bdCwd = cwd) {
  const repoRoot = resolveMainRepoRoot(cwd);
  const branch = beadBranch(beadId);
  const worktreePath = beadWorktreePath(repoRoot, beadId);

  const conflict = findConflictingBead(beadId, worktreePath, branch, bdCwd);
  if (conflict) {
    throw new WorkspaceConflictError(
      `Bead ${conflict.id} ("${conflict.title}") already owns this workspace (path or branch match). ` +
        'Two active implementation Beads may not share a worktree -- this points at corrupted or ' +
        'hand-edited Bead metadata; reconcile manually before claiming.'
    );
  }

  const worktrees = listWorktrees(repoRoot);
  const target = normalizePath(worktreePath);
  const existingAtPath = worktrees.find((w) => w.path && normalizePath(w.path) === target);

  if (existingAtPath) {
    if (existingAtPath.branch === branch) {
      return { repoRoot, worktreePath, branch, exists: true, orphanedBranch: false };
    }
    throw new WorkspaceConflictError(
      `Worktree at ${worktreePath} is registered under branch "${existingAtPath.branch}", not the ` +
        `expected "${branch}". Refusing to touch it -- this means the workspace metadata is stale or ` +
        'was hand-edited; reconcile manually (bd show / git worktree list).'
    );
  }

  if (branchExists(repoRoot, branch)) {
    const elsewhere = worktrees.find((w) => w.branch === branch);
    if (elsewhere) {
      // bw-axzc.3: the human has the bead branch checked out in the main checkout.
      if (elsewhere.path && normalizePath(elsewhere.path) === normalizePath(repoRoot)) {
        throw new WorkspaceConflictError(
          `${branch} is checked out in ${elsewhere.path.replace(/\\/g, '/')}; switch it to another branch, or use Open bead worktree`
        );
      }
      throw new WorkspaceConflictError(
        `Branch "${branch}" is already checked out at ${elsewhere.path}, not the expected ` +
          `${worktreePath}. Refusing -- reconcile manually.`
      );
    }
    return { repoRoot, worktreePath, branch, exists: false, orphanedBranch: true };
  }

  return { repoRoot, worktreePath, branch, exists: false, orphanedBranch: false };
}

/*
 * bw-efzs: bead worktrees live at <repo>/.beads/worktrees/<id>; without an
 * ignore rule every repo using the claim hook lists that directory as
 * untracked. Append it to the repo's .git/info/exclude -- per-clone and
 * untracked, so it covers any project without editing a tracked file -- unless
 * it is already ignored (a tracked .gitignore, a prior call). Idempotent;
 * existing exclude content is preserved. Uses the COMMON git dir so a call
 * from inside a linked worktree still writes the main repo's exclude file.
 */
const WORKTREES_EXCLUDE = '.beads/worktrees/';
function ensureWorktreesIgnored(repoDir) {
  try {
    git(['-C', repoDir, 'check-ignore', '-q', '.beads/worktrees/.probe/f']);
    return false;
  } catch (e) {
    if (e.status !== 1) throw e;
  }
  const common = git(['-C', repoDir, 'rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
  const file = path.join(common, 'info', 'exclude');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const sep = current === '' || current.endsWith('\n') ? '' : '\n';
  fs.appendFileSync(file, sep + WORKTREES_EXCLUDE + '\n');
  return true;
}

/*
 * Create (or reattach) the workspace `loc` (from locateWorkspace) describes.
 * A no-op, returned as action 'reused', if loc.exists is already true --
 * never a second `git worktree add` for the same Bead.
 */
function createWorkspace(loc) {
  if (loc.exists) {
    pinWorktreeStore(loc);
    return { ...loc, action: 'reused' };
  }
  ensureWorktreesIgnored(loc.repoRoot);
  if (loc.orphanedBranch) {
    // Branch survived a prior session/worktree removal -- reattach it. No
    // data loss: branch commits are independent of worktree directories.
    git(['-C', loc.repoRoot, 'worktree', 'add', loc.worktreePath, loc.branch]);
    pinWorktreeStore(loc);
    return { ...loc, exists: true, action: 'reattached' };
  }
  const start = resolveStartPoint(loc.repoRoot);
  git(['-C', loc.repoRoot, 'worktree', 'add', '-b', loc.branch, loc.worktreePath, start.ref]);
  pinWorktreeStore(loc);
  return { ...loc, exists: true, action: 'created', startNote: start.note };
}

/*
 * bw-nakg: the worktree carries its own tracked .beads/metadata.json + config.yaml, so a `bd` there that cannot ask
 * git for the main checkout falls back to them and auto-starts a Dolt server of its own with no database. An absolute
 * .beads/redirect (gitignored by bd's .beads/.gitignore) pins bd to the main store without git. Same rule as
 * src/dispatch/beadWorkspaces.ts pinWorktreeStore, which the dispatcher uses. A repo with no bd store is skipped.
 */
function pinWorktreeStore(loc) {
  const store = path.join(loc.repoRoot, '.beads');
  if (!fs.existsSync(path.join(store, 'metadata.json'))) return;
  const dir = path.join(loc.worktreePath, '.beads');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'redirect');
  const want = store.replace(/\\/g, '/') + '\n';
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== want) fs.writeFileSync(file, want);
}

/*
 * Ensure beadId has an intact workspace, creating or reattaching as needed.
 * Idempotent: safe to call again after a partial prior failure. Equivalent
 * to locateWorkspace followed by createWorkspace, kept as one call for
 * callers that always want the workspace to exist afterward and have no use
 * for inspecting its state first (bd-claim.js's --with-workspace path,
 * bd-claim-guard.js's lazy on-first-edit trigger).
 *
 * See locateWorkspace for `bdCwd`.
 */
function reconcileWorkspace(beadId, cwd, bdCwd = cwd) {
  return createWorkspace(locateWorkspace(beadId, cwd, bdCwd));
}

/* The repo's main branch (lib/main-branch.js), else null. Unlike resolveBaseRef this
 * never falls back to the current branch: retirement is destructive, and
 * with no identifiable main branch there is no integration branch to check
 * ancestry against -- guessing one would be acting on ambiguity, not
 * resolving it. The one resolver every kit hook and the merge gate share. */
function resolveIntegrationBranch(repoRoot) {
  return resolveMainBranch(repoRoot);
}

/* True/false is a real answer. Anything else (bad ref, git missing, corrupt
 * repo) is unreadable state, and retirement must not guess -- so it throws
 * instead of picking a default, unlike bd-close-guard.js's permissive
 * version (which defaults to "allow the close" on the same ambiguity). */
function isAncestorStrict(repoRoot, branch, baseRef) {
  try {
    git(['-C', repoRoot, 'merge-base', '--is-ancestor', branch, baseRef]);
    return true;
  } catch (e) {
    if (e.status === 1) return false;
    throw new Error(`merge-base --is-ancestor ${branch} ${baseRef} was inconclusive: ${e.message}`);
  }
}

/* A squash merge never makes the branch tip an ancestor of the integration
 * branch, so a merge commit recorded under the generic `merged_commit` bead
 * metadata key (a full or abbreviated hex sha; not project-specific) also
 * counts as merged -- but only when that commit really is an ancestor of (or
 * equal to) baseRef. Unlike isAncestorStrict this never throws: an absent
 * key, a malformed value, an unknown object or any git failure is simply
 * "not proven merged" (false), so a bogus value can never make a branch
 * look safe to delete or close over. */
function isRecordedMergeCommitOn(repoRoot, bead, baseRef) {
  const sha = bead && bead.metadata && bead.metadata.merged_commit;
  if (typeof sha !== 'string' || !/^[0-9a-f]{7,64}$/i.test(sha.trim())) return false;
  try {
    git(['-C', repoRoot, 'merge-base', '--is-ancestor', `${sha.trim()}^{commit}`, baseRef]);
    return true;
  } catch {
    return false;
  }
}

/*
 * Tracked tool-config paths a local agent/tool (e.g. the Codex CLI) rewrites in place on every
 * run without ever committing the change (bw-ftbk: every worktree's .codex/config.toml carries
 * the same uncommitted diff, stamping a shell_environment_policy block). That makes
 * `isWorktreeClean` report every such worktree as dirty forever, which left closed, fully-merged
 * worktrees un-retired. A worktree showing ONLY a plain modification (not an add, delete, rename
 * or untracked file -- porcelain status exactly ` M`) to one of these exact, repo-relative paths
 * is not unowned work-in-progress; discarding that one file's local edit on retirement is safe
 * and expected (the tool rewrites it again next run).
 */
const ALLOWED_DIRTY_PATHS = new Set(['.codex/config.toml']);

function isAllowedDirtyLine(line) {
  return line.slice(0, 2) === ' M' && ALLOWED_DIRTY_PATHS.has(line.slice(3).replace(/\\/g, '/'));
}

function isWorktreeClean(worktreePath) {
  const status = git(['-C', worktreePath, 'status', '--porcelain']);
  return status
    .split(/\r?\n/)
    .filter((line) => line !== '')
    .every(isAllowedDirtyLine);
}

function isPathInside(outer, inner) {
  const o = normalizePath(outer);
  const i = normalizePath(inner);
  return i === o || i.startsWith(o + '/');
}

/*
 * Unlink every symlink and directory junction under `dir` (without
 * following any), skipping .git. `git worktree remove` follows Windows
 * junctions and deletes the target's contents (bw-ncrj: a worker's
 * node_modules/.vscode-test junction into the main checkout was emptied when
 * the bead's worktree was swept), so links must be gone before it runs.
 * Returns the unlinked paths.
 */
function unlinkLinksUnder(dir) {
  const unlinked = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git') continue;
    const p = path.join(dir, ent.name);
    if (fs.lstatSync(p).isSymbolicLink()) {
      try {
        fs.unlinkSync(p);
      } catch (_) {
        fs.rmdirSync(p); // a junction can need rmdir; both remove only the link
      }
      unlinked.push(p);
    } else if (ent.isDirectory()) {
      unlinked.push(...unlinkLinksUnder(p));
    }
  }
  return unlinked;
}

const WORKSPACE_METADATA_KEYS = ['git_repo_root', 'git_worktree_path', 'git_branch', 'git_workspaces'];

/*
 * Drop a retired bead's workspace record (bw-wcph): once the worktree and
 * branch are gone, git_* metadata only makes views count a ghost. Only when
 * every recorded workspace belongs to `repoRoot` -- a bead that also touched
 * another repo keeps its record until that repo's own sweep retires it.
 * Returns true if anything was cleared.
 */
function clearWorkspaceMetadata(bead, repoRoot, cwd) {
  const entries = parseWorkspaceEntries(bead);
  const target = normalizePath(repoRoot);
  if (entries.some((e) => e.repoRoot && normalizePath(e.repoRoot) !== target)) return false;
  const meta = bead.metadata || {};
  const keys = WORKSPACE_METADATA_KEYS.filter((k) => meta[k] !== undefined);
  if (keys.length === 0) return false;
  runBd(['update', bead.id, ...keys.flatMap((k) => ['--unset-metadata', k]), '-C', cwd]);
  return true;
}

/*
 * `git worktree remove`, after unlinking links so removal cannot delete
 * through them. `git worktree remove` can unregister the worktree while a
 * Windows-locked file (AV scan, a lingering handle) keeps one of its files
 * on disk, leaving a folder behind with no `.git` link inside it -- the same
 * failure class src/dispatch/mergeGit.ts's gitQueueGit.removeWorktree fixed
 * for the dispatcher's own merges (bw-ezvg). If anything is still there
 * afterward, finish the job with a retrying fs.rmSync rather than leaving a
 * caller (bd-abandon.js, the retirement sweep) to report removal as failed.
 *
 * `--force`: a caller only reaches this after its own isWorktreeClean() check passed, which now
 * tolerates a plain, uncommitted edit to an allow-listed tool-config path (bw-ftbk) -- `git
 * worktree remove` itself has no such allowance and refuses a worktree with ANY uncommitted
 * change, so without `--force` that tolerated edit would make removal fail here instead.
 * Discarding it is exactly what isWorktreeClean()'s allow-list already decided is safe.
 */
function removeWorktree(repoRoot, worktreePath) {
  if (fs.existsSync(worktreePath)) unlinkLinksUnder(worktreePath);
  git(['-C', repoRoot, 'worktree', 'remove', '--force', worktreePath]);
  if (fs.existsSync(worktreePath)) {
    fs.rmSync(worktreePath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    git(['-C', repoRoot, 'worktree', 'prune']);
  }
}

/*
 * Retirement counterpart to reconcileWorkspace: bead-owned worktrees (paths
 * under .beads/worktrees, branches under bead/*) eligible to have their
 * worktree and branch removed. Eligible means ALL of: the bead is closed;
 * its branch is an ancestor of the integration branch (checked and reported
 * per branch below, never aggregated -- see isAncestorStrict); the worktree
 * has no uncommitted or untracked changes; and it is not the caller's own
 * worktree.
 *
 * The bead's claude_session_id is not consulted (bw-mkhm, reversing the
 * earlier "a different session's tag is skipped" rule): a closed bead's tag
 * is stale more often than not -- beads closed before bd-close-cleanup.js
 * cleared it kept theirs forever, and that rule skipped them forever. With
 * the branch merged and the worktree clean nothing can be lost; the residual
 * risk is a session still standing in a closed bead's folder losing its cwd.
 * Same reasoning as sweepLitter's (bw-wcph decision 3).
 *
 * A bead id bd reports as not existing (a renamed prefix, a purged bead) is
 * retired on ancestry and cleanliness alone (bw-mkhm). Any other lookup
 * failure is still a skip: a bd that could not answer is not a missing bead.
 *
 * Every skip reason is returned, never just a count, so a caller (or a
 * human reading the sweep's output) can see exactly why a given workspace
 * was left alone. Never touches git unless `execute` is true -- dry-run is
 * the default for any direct/manual call. bd-claim.js is the one caller
 * that opts into execute:true, because claim time is a known-safe moment
 * (it can never be standing inside the workspace it is about to hand out)
 * and the safety predicate above is what actually bounds the risk, not the
 * dry-run flag.
 */
function retireWorkspaces(cwd, { execute = false } = {}) {
  const repoRoot = resolveMainRepoRoot(cwd);
  const baseRef = resolveIntegrationBranch(repoRoot);
  const retired = [];
  const skipped = [];

  if (!baseRef) {
    return { repoRoot, baseRef: null, retired, skipped, executed: execute };
  }

  const worktreesDir = path.join(repoRoot, '.beads', 'worktrees').replace(/\\/g, '/');
  const candidates = listWorktrees(repoRoot).filter(
    (w) => w.path && w.branch && w.branch.startsWith('bead/') && isPathInside(worktreesDir, w.path)
  );

  for (const wt of candidates) {
    const beadId = /** @type {string} */ (wt.branch).slice('bead/'.length);
    const entry = { beadId, path: wt.path, branch: wt.branch, kind: 'worktree' };

    if (isPathInside(wt.path, cwd)) {
      skipped.push({ ...entry, reason: 'this is the current worktree' });
      continue;
    }

    // null: the bead id does not exist (bw-mkhm) -- retired on ancestry and cleanliness alone.
    let bead;
    try {
      bead = showBead(beadId, cwd);
    } catch (e) {
      if (!isBeadNotFound(e)) {
        skipped.push({ ...entry, reason: `could not look up bead ${beadId}: ${e.message}` });
        continue;
      }
      bead = null;
    }

    if (bead && bead.status !== 'closed') {
      skipped.push({ ...entry, reason: `bead ${beadId} is not closed (status: ${bead.status})` });
      continue;
    }

    let ancestor;
    try {
      ancestor = isAncestorStrict(repoRoot, wt.branch, baseRef);
    } catch (e) {
      skipped.push({ ...entry, reason: e.message });
      continue;
    }
    if (!ancestor && bead && isRecordedMergeCommitOn(repoRoot, bead, baseRef)) ancestor = true;
    if (!ancestor) {
      skipped.push({ ...entry, reason: `branch ${wt.branch} is not an ancestor of ${baseRef}` });
      continue;
    }

    let clean;
    try {
      clean = isWorktreeClean(wt.path);
    } catch (e) {
      skipped.push({ ...entry, reason: `could not read worktree status: ${e.message}` });
      continue;
    }
    if (!clean) {
      skipped.push({ ...entry, reason: 'worktree has uncommitted or untracked changes' });
      continue;
    }

    if (!execute) {
      retired.push({ ...entry, ancestorOf: baseRef, action: 'would-retire' });
      continue;
    }

    try {
      removeWorktree(repoRoot, wt.path);
      git(['-C', repoRoot, 'branch', '-D', wt.branch]);
      retired.push({ ...entry, ancestorOf: baseRef, action: 'retired' });
      try {
        if (bead) clearWorkspaceMetadata(bead, repoRoot, cwd);
      } catch (e) {
        skipped.push({ ...entry, reason: `retired, but clearing git_* metadata failed: ${e.message}` });
      }
    } catch (e) {
      skipped.push({ ...entry, failed: true, reason: `retirement failed: ${e.message}` });
    }
  }

  sweepLitter({ cwd, repoRoot, baseRef, worktreesDir, execute, retired, skipped });

  return { repoRoot, baseRef, retired, skipped, executed: execute };
}

/*
 * True only when bd answered that the id does not exist -- never for a bd
 * that failed to answer (lock, crash, no workspace), which must stay a skip.
 */
function isBeadNotFound(e) {
  const text = `${e.message || ''}\n${e.stdout || ''}`;
  return /\b(Issue|Bead) \S+ not found\b|no issues found matching/.test(text);
}

function lookUpBead(beadId, cwd) {
  try {
    return { bead: showBead(beadId, cwd) };
  } catch (e) {
    return { error: `could not look up bead ${beadId}: ${e.message}` };
  }
}

/* Is `branch` safely merged into baseRef -- an ancestor, or its bead's recorded merged_commit is? */
function isBranchMerged(repoRoot, branch, bead, baseRef) {
  return isAncestorStrict(repoRoot, branch, baseRef) || isRecordedMergeCommitOn(repoRoot, bead, baseRef);
}

/*
 * Closed beads with any key of WORKSPACE_METADATA_KEYS set. One unfiltered
 * list filtered here, not one --has-metadata-key list per key (bw-eptx): bd's
 * flag takes one key and is not indexed, so each filtered call cost about as
 * much as the whole list (measured 4 calls 1194ms vs 1 call 322ms against 575
 * closed beads; 2099ms vs 514ms in a kit test sandbox). The output is several
 * MB on a real store (5.1MB at 575 closed), past execFileSync's 1MB default.
 */
const CLOSED_LIST_MAX_BUFFER = 512 * 1024 * 1024;
function closedBeadsWithWorkspaceRecord(cwd) {
  const { out } = runBd(
    ['list', '--status', 'closed', '-n', '0', '--flat', '--brief', '--skip-labels', '--json', '-C', cwd],
    { maxBuffer: CLOSED_LIST_MAX_BUFFER }
  );
  const parsed = JSON.parse(out || '[]');
  const beads = Array.isArray(parsed) ? parsed : parsed.issues || [];
  return beads.filter((b) => b.metadata && WORKSPACE_METADATA_KEYS.some((k) => Object.hasOwn(b.metadata, k)));
}

/*
 * What retiring the registered worktrees leaves behind (bw-wcph), each step
 * reported in the same retired/skipped lists with a `kind`:
 *   directory -- a directory under .beads/worktrees git no longer registers (a
 *                removal that died half way, e.g. on a locked Windows file);
 *                empty ones always go, others only for a closed bead whose
 *                branch, if it still exists, is merged. Links are unlinked
 *                first, never followed (bw-ncrj).
 *   branch    -- a bead/* branch checked out nowhere, of a closed bead, merged.
 *   metadata  -- a closed bead's git_* record of a workspace that no longer
 *                exists, cleared so views stop counting a ghost.
 * Unlike the registered pass this does not look at claude_session_id: an
 * unregistered directory or an unattached branch has no live session standing
 * in it, and a closed bead's stale tag would otherwise keep litter forever.
 * Each pass is a retry of the previous sweep's failures, since the sweep runs
 * on every claim.
 */
function sweepLitter({ cwd, repoRoot, baseRef, worktreesDir, execute, retired, skipped }) {
  const done = (entry, extra) => retired.push({ ...entry, ancestorOf: baseRef, action: execute ? 'retired' : 'would-retire', ...extra });
  const skip = (entry, reason, failed) => skipped.push({ ...entry, reason, ...(failed ? { failed: true } : {}) });
  const registered = new Set(listWorktrees(repoRoot).map((w) => w.path && normalizePath(w.path)));

  let names = [];
  try {
    names = fs.readdirSync(worktreesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    // no worktrees directory: nothing to find
  }
  for (const beadId of names) {
    const dir = path.join(worktreesDir, beadId).replace(/\\/g, '/');
    if (registered.has(normalizePath(dir))) continue;
    const branch = beadBranch(beadId);
    const entry = { beadId, path: dir, branch, kind: 'directory' };
    if (isPathInside(dir, cwd)) {
      skip(entry, 'this is the current worktree');
      continue;
    }
    const empty = fs.readdirSync(dir).length === 0;
    const hasBranch = branchExists(repoRoot, branch);
    if (!empty) {
      const { bead, error } = lookUpBead(beadId, cwd);
      if (error) {
        skip(entry, error);
        continue;
      }
      if (bead.status !== 'closed') {
        skip(entry, `unregistered directory of bead ${beadId}, which is not closed (status: ${bead.status})`);
        continue;
      }
      if (hasBranch) {
        let merged;
        try {
          merged = isBranchMerged(repoRoot, branch, bead, baseRef);
        } catch (e) {
          skip(entry, e.message);
          continue;
        }
        if (!merged) {
          skip(entry, `branch ${branch} is not an ancestor of ${baseRef}`);
          continue;
        }
      }
    }
    if (!execute) {
      done(entry);
      continue;
    }
    try {
      unlinkLinksUnder(dir);
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      git(['-C', repoRoot, 'worktree', 'prune']);
      done(entry);
    } catch (e) {
      skip(entry, `removing the unregistered directory failed: ${e.message}`, true);
    }
  }

  let branches = [];
  try {
    branches = git(['-C', repoRoot, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/bead/'])
      .split(/\r?\n/)
      .filter(Boolean);
  } catch (e) {
    skip({ beadId: null, branch: null, kind: 'branch' }, `could not list bead branches: ${e.message}`, true);
  }
  const attached = new Set(listWorktrees(repoRoot).map((w) => w.branch));
  for (const branch of branches) {
    if (attached.has(branch)) continue;
    const beadId = branch.slice('bead/'.length);
    const entry = { beadId, path: null, branch, kind: 'branch' };
    const { bead, error } = lookUpBead(beadId, cwd);
    if (error) {
      skip(entry, error);
      continue;
    }
    if (bead.status !== 'closed') {
      skip(entry, `bead ${beadId} is not closed (status: ${bead.status})`);
      continue;
    }
    let merged;
    try {
      merged = isBranchMerged(repoRoot, branch, bead, baseRef);
    } catch (e) {
      skip(entry, e.message);
      continue;
    }
    if (!merged) {
      skip(entry, `branch ${branch} is not an ancestor of ${baseRef}`);
      continue;
    }
    if (!execute) {
      done(entry);
      continue;
    }
    try {
      git(['-C', repoRoot, 'branch', '-D', branch]);
      done(entry);
    } catch (e) {
      skip(entry, `deleting the branch failed: ${e.message}`, true);
    }
  }

  const live = new Set(listWorktrees(repoRoot).map((w) => w.path && normalizePath(w.path)));
  let closed = [];
  try {
    closed = closedBeadsWithWorkspaceRecord(cwd);
  } catch (e) {
    skip({ beadId: null, path: null, branch: null, kind: 'metadata' }, `could not list closed beads: ${e.message}`, true);
  }
  for (const bead of closed) {
    const mine = findWorkspaceEntry(bead, repoRoot);
    if (!mine) continue;
    const gone =
      !(mine.worktreePath && (fs.existsSync(mine.worktreePath) || live.has(normalizePath(mine.worktreePath)))) &&
      !(mine.branch && branchExists(repoRoot, mine.branch));
    if (!gone) continue;
    const entry = { beadId: bead.id, path: mine.worktreePath, branch: mine.branch, kind: 'metadata' };
    try {
      if (!execute) {
        if (parseWorkspaceEntries(bead).every((e) => !e.repoRoot || normalizePath(e.repoRoot) === normalizePath(repoRoot))) done(entry);
      } else if (clearWorkspaceMetadata(bead, repoRoot, cwd)) {
        done(entry);
      }
    } catch (e) {
      skip(entry, `clearing git_* metadata failed: ${e.message}`, true);
    }
  }
}

module.exports = {
  WorkspaceConflictError,
  isImplementationType,
  beadBranch,
  beadWorktreePath,
  repoRootFromWorktreePath,
  normalizePath,
  getRepoRoot,
  repoRootOrNull,
  parseWorkspaceEntries,
  findWorkspaceEntry,
  workspacesMetadataArgs,
  resolveMainRepoRoot,
  resolveBaseRef,
  resolveStartPoint,
  landedRefName,
  readLandedRef,
  resolveIntegrationBranch,
  branchExists,
  listWorktrees,
  findConflictingBead,
  locateWorkspace,
  createWorkspace,
  ensureWorktreesIgnored,
  reconcileWorkspace,
  isAncestorStrict,
  isRecordedMergeCommitOn,
  isWorktreeClean,
  isPathInside,
  retireWorkspaces,
  clearWorkspaceMetadata,
  removeWorktree,
  unlinkLinksUnder,
};
