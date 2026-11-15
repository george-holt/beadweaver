#!/usr/bin/env node
'use strict';

/*
 * PostToolUse hook (matcher: Bash|PowerShell): once a `bd close <id>`
 * command has actually run, clears that Bead's claude_session_id metadata
 * if the close really landed (status is now 'closed') and it still carries
 * a tag.
 *
 * Why this exists (machineTranslate-0pdg.24): `bd close` itself never
 * clears claude_session_id -- only bd-session-release.js does. So
 * retireWorkspaces's safety precondition ("no session's metadata on the
 * bead, or it's this session's own") was only ever satisfied by the
 * release path, the escape hatch for INTERRUPTED work. The normal
 * successful path -- claim, work, merge, close -- left the tag set
 * forever, so the sweep skipped every normally-closed bead forever
 * ("bead X still carries a different session's metadata"), and
 * bd-claim-guard.js's confinement check (which reads the same tag via
 * ownedIssues()) could keep answering "this session owns X" out of its own
 * cache for up to guard-cache.js's 5-minute belt-and-braces TTL, since nothing
 * bumped its invalidation stamp on a raw `bd close` either.
 *
 * This hook is the smallest fix matching that diagnosis: make "closed" mean
 * "unowned" at the moment a close actually happens, mirroring how
 * bd-session-release.js already clears the tag on release. It runs AFTER
 * the tool call (PostToolUse), so unlike bd-close-guard.js it can safely
 * assume the close attempt already executed -- it re-reads the Bead's own
 * status to confirm the close really took effect (a denied or failed close
 * leaves status unchanged) before touching metadata, rather than trusting
 * that the command succeeded.
 *
 * Since bw-mkhm retireWorkspaces no longer reads the tag at all (a closed,
 * merged, clean worktree is retired whoever's tag it carries); clearing it
 * here still matters for bd-claim-guard.js's ownership check.
 *
 * Deliberately does NOT replace retireWorkspaces's own ancestor/clean
 * checks: this only clears the tag so those independent, per-worktree
 * checks in lib/git-workspace.js get a chance to run at all. A tag left by
 * a raw `bd close` typed outside Claude Code, or one this hook fails to
 * clear for any reason, is still safe -- retireWorkspaces simply keeps
 * skipping it, exactly as before this fix.
 *
 * See .claude/kit/POLICY.md, "Bead ownership, enforced at stop", and
 * bd-close-guard.js's own docstring for the close-time checks this hook
 * runs alongside.
 */

const { readStdinJson, runBd, showBead, resolveWorkspace } = require('./lib/bd-common');
const { parseCloseIds } = require('./lib/bd-close-ids');
const guardCache = require('./lib/guard-cache');

const { LABEL_CLEANUP_PENDING, DISPATCH_LABEL_PREFIX } = require('./lib/dispatch-labels');

const CLEANUP_PENDING_LABEL = LABEL_CLEANUP_PENDING;

function main() {
  const input = readStdinJson();
  if (input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') return;

  const command = input.tool_input && input.tool_input.command;
  const ids = parseCloseIds(command);
  if (ids.length === 0) return;

  const cwd = input.cwd || process.cwd();
  const resolved = resolveWorkspace(cwd);
  if (resolved.status !== 'workspace') return;

  let cleared = false;
  for (const id of ids) {
    let bead;
    try {
      bead = showBead(id, cwd);
    } catch {
      continue; // unknown/unreadable Bead -- the close didn't land, or isn't ours to touch
    }
    if (bead.status !== 'closed') continue; // close was denied/failed -- tag must survive

    // bw-wcph: a closed bead holds no dispatch state, so label- and
    // metadata-keyed views must stop counting it. dispatch-cleanup-pending is
    // the one exception (merged, workspace not yet removed -- it means
    // something about the closed bead). Best effort, like the tag below.
    const stale = (bead.labels || []).filter((l) => l.startsWith(DISPATCH_LABEL_PREFIX) && l !== CLEANUP_PENDING_LABEL);
    if (stale.length > 0) {
      try {
        runBd(['update', id, ...stale.flatMap((l) => ['--remove-label', l]), '-C', cwd]);
      } catch {
        // the sweep's ghost pass is the backstop
      }
    }

    if (!bead.metadata || !bead.metadata.claude_session_id) continue; // already clear

    try {
      runBd(['update', id, '--unset-metadata', 'claude_session_id', '-C', cwd]);
      cleared = true;
    } catch {
      // Best effort: retireWorkspaces's own skip-with-reason is the backstop
      // for a bead this hook could not update.
    }
  }

  // Mirrors bd-session-release.js: a write just changed claude_session_id,
  // so bd-claim-guard.js's per-workspace cache must not keep answering as if
  // this session (or whichever session closed it) still owns the Bead.
  if (cleared) guardCache.bumpInvalidation(resolved.workspaceDir);
}

main();
