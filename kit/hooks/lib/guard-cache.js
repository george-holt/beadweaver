'use strict';

/*
 * Per-session-process cache for bd-claim-guard.js's Edit/Write path
 * (machineTranslate-0pdg.11). checkEditPath() pays three full `bd`
 * invocations on every single Edit/Write -- resolveWorkspace ("bd where"),
 * ownedIssues ("bd list --metadata-field claude_session_id=..."), and
 * issuesWithMetadataKey ("bd list --has-metadata-key git_worktree_path") --
 * even though the answer is invariant between the handful of events per
 * session that can actually change it: claim, release, abandon, or a
 * worktree the guard itself creates on a lazy-claim Bead's first edit.
 *
 * Two independent caches, because they invalidate on different signals:
 *
 * 1. cwd -> workspaceDir. Pure filesystem structure (where is the nearest
 *    .beads directory), not bead ownership -- doesn't change during a
 *    session, so this is cached with a generous TTL and no invalidation
 *    signal at all. Only the 'workspace' outcome is cached; a session that
 *    starts in a non-workspace/broken/unavailable state is assumed to stay
 *    that way rarely enough, and cheaply enough to just re-check, that
 *    caching a negative result isn't worth the risk of masking bd recovering
 *    mid-session.
 *
 * 2. workspaceDir -> { owned[sessionId], worktreeIndex }. This DOES change,
 *    from claim/release/abandon by ANY session sharing this workspace (not
 *    just this one -- see machineTranslate-0pdg.11 acceptance criterion 5).
 *    Invalidated by comparing against a shared stamp file's mtime, bumped by
 *    every write that changes claude_session_id or git_worktree_path
 *    metadata (bd-claim.js, bd-session-release.js, bd-abandon.js, and
 *    bd-claim-guard.js's own lazy-workspace-creation write) -- cross-process
 *    visible for free via the filesystem, no shared counter or lock needed.
 *    A belt-and-braces TTL still caps staleness from a path none of those
 *    wrappers cover (a raw `bd close` bypassing them, e.g.), per the bead's
 *    own "not a way to avoid" framing of the escape hatches.
 *
 * CORRECTNESS: every read here is advisory. A cache miss, a corrupt file, or
 * any exception falls through to a live bd query -- callers in
 * bd-claim-guard.js are unchanged in that regard. This module never decides
 * allow/deny; it only decides whether checkEditPath needs to ask bd again.
 *
 * bw-jyfg: the invalidation stamp and the data cache it guards are keyed by
 * workspaceDir, but the SAME workspaceDir is read and bumped by processes
 * running from several different physical copies of this file -- the main
 * checkout's `.claude/kit/hooks/lib/guard-cache.js` and every bead worktree's
 * own copy of it (each worktree gets its own checkout of `.claude/kit/`).
 * Anchoring their state directory to `__dirname` therefore gave each copy its
 * own, unshared stamp/data files: a release run with cwd inside a worktree
 * bumped that worktree's copy of guard-stamp-*.json, never the main
 * checkout's, so the main checkout's guard kept answering from its own
 * unbumped cache until DATA_TTL_MS expired it. Fixed by deriving the shared
 * state directory from workspaceDir itself instead of __dirname:
 * workspaceDir is bd's own resolved `.beads` directory, physically the same
 * directory on disk no matter which checkout's `bd` resolved it (a bead
 * worktree lives AT `<repoRoot>/.beads/worktrees/<id>`, i.e. nested inside
 * that same `.beads`, per beadWorktreePath in lib/git-workspace.js) -- so
 * `dirname(workspaceDir)` is always the one true repoRoot, and every copy of
 * this file, wherever it runs from, agrees on where the stamp/data files
 * live. The cwd->workspaceDir cache below is unaffected: it is never read by
 * any copy other than the one that wrote it (a process only ever looks up
 * its OWN cwd), so there is nothing to share and it stays __dirname-anchored.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { normalizePath } = require('./git-workspace');

const { stateDir } = require('./kit-location');

const STATE_DIR = stateDir(path.join(__dirname, '..', 'state'));
const CWD_TTL_MS = 30 * 60 * 1000; // structural (directory layout); long-lived
const DATA_TTL_MS = 5 * 60 * 1000; // belt-and-braces cap for ownership/worktree data

/* The directory this file's OWN checkout happens to live under is not safe to
 * share across checkouts -- see the module comment above. The ownership/
 * worktree data cache (stamp + data files) instead lives under the repoRoot
 * recovered from workspaceDir, which is the same physical directory regardless
 * of which checkout's copy of this module is asking. */
function sharedStateDir(workspaceDir) {
  // A materialized kit (bw-axzc.1) has one fixed state directory, whichever copy asks.
  const fixed = stateDir(null);
  if (fixed) return fixed;
  // bw-mpen: the stamp/data file NAMES are keyed by normalizePath (case- and slash-insensitive), so
  // the directory they live in must be too, or `z:\repo` and `Z:/repo` bump one file and read
  // another. realpath.native gives the filesystem's own spelling of the directory (and resolves
  // the spelling differences a case-insensitive filesystem hides); fall back to path.resolve.
  let canonical = path.resolve(workspaceDir);
  try {
    canonical = fs.realpathSync.native(canonical);
  } catch {
    /* workspaceDir not on disk (yet): the resolved spelling is the best available */
  }
  return path.join(path.dirname(canonical), '.claude', 'kit', 'hooks', 'state');
}

function hashKey(s) {
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null; // missing, corrupt, or truncated -- caller falls back to a live query
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file); // never leave a half-written cache file
}

/* --- cwd -> workspaceDir (structural; TTL only) --- */

function cwdCacheFile(cwd) {
  return path.join(STATE_DIR, `guard-cwd-${hashKey(normalizePath(cwd))}.json`);
}

function getCachedWorkspaceResolution(cwd) {
  const cached = readJsonSafe(cwdCacheFile(cwd));
  if (!cached) return null;
  if (Date.now() - cached.cachedAt > CWD_TTL_MS) return null;
  return { status: 'workspace', workspaceDir: cached.workspaceDir };
}

/* Only call for a confirmed 'workspace' resolution -- see module comment. */
function setCachedWorkspaceResolution(cwd, workspaceDir) {
  try {
    writeJsonAtomic(cwdCacheFile(cwd), { workspaceDir, cachedAt: Date.now() });
  } catch {
    /* best effort -- worst case, the next call just re-resolves live */
  }
}

/* --- workspaceDir -> ownership/worktree data, stamp-invalidated --- */

function stampFile(workspaceDir) {
  return path.join(sharedStateDir(workspaceDir), `guard-stamp-${hashKey(normalizePath(workspaceDir))}.json`);
}

function dataCacheFile(workspaceDir) {
  return path.join(sharedStateDir(workspaceDir), `guard-data-${hashKey(normalizePath(workspaceDir))}.json`);
}

/* Current invalidation stamp for workspaceDir, or 0 if none has ever been
 * bumped. A plain mtime read (fs.statSync) -- cross-process visible, no lock
 * needed, and far cheaper than any bd call. */
function currentStamp(workspaceDir) {
  try {
    return fs.statSync(stampFile(workspaceDir)).mtimeMs;
  } catch {
    return 0;
  }
}

/* Call after any write that changes claude_session_id or
 * git_worktree_path/git_branch/git_repo_root metadata for a Bead in this
 * workspace: bd-claim.js, bd-session-release.js, bd-abandon.js, and
 * bd-claim-guard.js's own lazy-workspace-creation branch. Never throws --
 * failing to bump just means the belt-and-braces TTL is the only backstop
 * for this particular change, not that anything is denied or allowed
 * incorrectly (every read here is advisory, see module comment). */
function bumpInvalidation(workspaceDir) {
  try {
    writeJsonAtomic(stampFile(workspaceDir), { bumpedAt: Date.now() });
  } catch {
    /* best effort */
  }
}

/* { owned: { [sessionId]: [...] }, worktreeIndex: [...] } | null. Stale
 * (stamp mismatch or TTL expired) counts as a miss. */
function getCachedData(workspaceDir) {
  const cached = readJsonSafe(dataCacheFile(workspaceDir));
  if (!cached) return null;
  if (Date.now() - cached.cachedAt > DATA_TTL_MS) return null;
  if (cached.stamp !== currentStamp(workspaceDir)) return null;
  return cached;
}

/*
 * `stamp` must be the value currentStamp(workspaceDir) returned BEFORE the
 * live bd query this call is caching the result of -- not re-read here. If
 * another process bumps the stamp while that query was running, the write
 * below still carries the pre-query value, so the very next getCachedData()
 * call (which reads the stamp fresh) correctly sees a mismatch and treats
 * this entry as stale, instead of a race making stale data look fresh.
 */
function setCachedData(workspaceDir, data, stamp) {
  try {
    writeJsonAtomic(dataCacheFile(workspaceDir), { ...data, stamp, cachedAt: data.cachedAt || Date.now() }); // bw-mpen: an extended generation keeps its birth time, so denials cannot keep re-arming the TTL
  } catch {
    /* best effort */
  }
}

/*
 * bw-uhqx: whether `beadId`'s worktreeIndex entry has already been live-reconciled against
 * `dispatch_session` THIS cache generation. The dispatcher (src/dispatch/launcher.ts) stamps
 * `dispatch_session` with a direct `bd update --set-metadata` call -- not through bd-claim.js, so
 * nothing bumps the invalidation stamp for it, and a worktreeIndex entry cached just before that
 * write can keep failing the dispatcher-session exemption in findForeignWorktreeOwner
 * (bd-claim-guard.js) for up to DATA_TTL_MS. The fix is a live single-Bead re-check paid only on
 * that specific deny path -- but a live `bd` call costs far more than a cache hit (observed ~700ms
 * on this machine, well over the <200ms warm-call budget machineTranslate-0pdg.11 AC1 holds the
 * common foreign-worktree deny path to), so it must never repeat for the same Bead within one cache
 * generation: a repeated deny against the same foreign worktree re-uses the first call's
 * live-confirmed, now-patched-accurate cached record instead of re-querying `bd` every time.
 * Best-effort, like every other read in this module: a missing or unreadable cache file counts as
 * "not yet verified" (the caller does the live check and records it via recordDispatchVerification).
 */
function isDispatchVerified(workspaceDir, beadId) {
  const cached = readJsonSafe(dataCacheFile(workspaceDir));
  return !!(cached && cached.dispatchVerified && cached.dispatchVerified[beadId]);
}

/*
 * Patches ONE worktreeIndex entry to `freshBead` (the result of the live dispatch_session re-check
 * above) and marks it verified for this cache generation -- a correction within the same
 * generation, not a new one, so `stamp`/`cachedAt` are left untouched. Best-effort: a cache miss, or
 * one whose stamp has already moved on, is left alone, since the next read falls through to a live
 * query regardless.
 */
function recordDispatchVerification(workspaceDir, beadId, freshBead) {
  try {
    const file = dataCacheFile(workspaceDir);
    const cached = readJsonSafe(file);
    if (!cached || !Array.isArray(cached.worktreeIndex)) return;
    const worktreeIndex = cached.worktreeIndex.map((b) => (b.id === beadId ? freshBead : b));
    const dispatchVerified = { ...(cached.dispatchVerified || {}), [beadId]: true };
    writeJsonAtomic(file, { ...cached, worktreeIndex, dispatchVerified });
  } catch {
    /* best effort */
  }
}

module.exports = {
  getCachedWorkspaceResolution,
  setCachedWorkspaceResolution,
  currentStamp,
  bumpInvalidation,
  getCachedData,
  setCachedData,
  isDispatchVerified,
  recordDispatchVerification,
  // Exposed for tests only, so a sandbox's own cache/stamp files can be
  // targeted directly (corrupted, inspected, cleaned up) without
  // reimplementing the hashing scheme.
  cwdCacheFile,
  stampFile,
  dataCacheFile,
};
