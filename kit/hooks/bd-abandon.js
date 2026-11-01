#!/usr/bin/env node
'use strict';

/*
 * Cheap abandon: give back a Bead whose premise was found contradicted
 * before real work started, without bd-session-release.js's four-field
 * checkpoint. Takes ONE reason argument -- the caller writes the
 * contradicted premise and the path:line (or command output) that
 * contradicted it into that single string; this script does not parse
 * structure out of it, it just requires it be non-empty and records it.
 *
 * Removes the Bead's worktree and branch ONLY when both hold:
 *   - the worktree is clean (no uncommitted/untracked changes)
 *   - the branch holds no commits beyond the current integration branch
 * (the same predicate lib/git-workspace.js's retireWorkspaces applies via
 * isWorktreeClean + isAncestorStrict). A worktree holding commits, or with
 * local changes, is left in place -- this never destroys work, and always
 * says why it left the workspace alone rather than failing silently.
 *
 * This is a distinct path from bd-session-release.js, which remains the way
 * to hand back a Bead that HAS produced something -- use that one instead
 * if there is real --done work to checkpoint. release-with-checkpoint's
 * four-field requirement is unchanged by this script's existence.
 *
 * This is the only sanctioned way to abandon a claimed Bead for a
 * contradicted premise -- a raw `bd ... --unset-metadata claude_session_id`
 * is rejected by bd-claim-guard.js the same way it rejects one from
 * bd-session-release.js's callers.
 *
 * Usage:
 *   node bd-abandon.js <bead-id> --reason="Premise: ... -- Contradicted by: path:line, \"...\""
 *
 * See machineTranslate-0pdg.7 and .claude/kit/POLICY.md, "Bead ownership,
 * enforced at stop".
 */

const { execFileSync } = require('child_process');
const { resolveWorkspace, runBd, ownedIssues, showBead, ownerFromEnv } = require('./lib/bd-common');
const guardCache = require('./lib/guard-cache');
const { unstampArgs } = require('./lib/dispatch-label');
const {
  resolveMainRepoRoot,
  resolveIntegrationBranch,
  isAncestorStrict,
  isWorktreeClean,
  isPathInside,
  removeWorktree,
} = require('./lib/git-workspace');

/** @returns {never} */
function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exit(1);
}

function git(repoRoot, args) {
  return execFileSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

function parseReason(argv) {
  const m = /^--reason=([\s\S]*)$/;
  for (const arg of argv) {
    const match = m.exec(arg);
    if (match) return match[1];
  }
  return null;
}

/*
 * Decide what to do with a recorded worktree/branch, without mutating
 * anything. Returns { action: 'remove' | 'keep', message } -- 'remove'
 * means the caller should actually delete the worktree and branch;
 * 'keep' always carries a human-readable reason.
 */
function planWorkspaceDisposition(worktreePath, branch, cwd) {
  if (isPathInside(worktreePath, cwd)) {
    return {
      action: 'keep',
      message: `Workspace at ${worktreePath} (branch ${branch}) NOT removed -- this is the current worktree.`,
    };
  }

  let repoRoot;
  try {
    repoRoot = resolveMainRepoRoot(cwd);
  } catch (e) {
    return {
      action: 'keep',
      message: `Workspace at ${worktreePath} NOT removed -- could not resolve the main repo root: ${e.message}`,
    };
  }

  const baseRef = resolveIntegrationBranch(repoRoot);
  if (!baseRef) {
    return {
      action: 'keep',
      message: `Workspace at ${worktreePath} NOT removed -- no master/main integration branch found to check ancestry against.`,
    };
  }

  let clean;
  try {
    clean = isWorktreeClean(worktreePath);
  } catch (e) {
    return {
      action: 'keep',
      message: `Workspace at ${worktreePath} NOT removed -- could not read worktree status: ${e.message}`,
    };
  }
  if (!clean) {
    return {
      action: 'keep',
      message: `Workspace at ${worktreePath} NOT removed -- it has uncommitted or untracked changes.`,
    };
  }

  let ancestor;
  try {
    ancestor = isAncestorStrict(repoRoot, branch, baseRef);
  } catch (e) {
    return { action: 'keep', message: `Workspace at ${worktreePath} NOT removed -- ${e.message}` };
  }
  if (!ancestor) {
    return {
      action: 'keep',
      message: `Workspace at ${worktreePath} NOT removed -- branch ${branch} holds commits beyond ${baseRef}.`,
    };
  }

  return { action: 'remove', repoRoot, baseRef };
}

function main() {
  const beadId = process.argv[2];
  if (!beadId || beadId.startsWith('-')) {
    fail('Usage: node bd-abandon.js <bead-id> --reason="Premise: ... -- Contradicted by: path:line, ..."');
  }

  const reason = parseReason(process.argv.slice(3));
  if (!reason || !reason.trim()) {
    fail(
      'Refusing to abandon without a reason -- pass --reason="..." naming the contradicted premise ' +
        'and the path:line (or command output) that contradicted it. No bd call was made.'
    );
  }

  const sessionId = ownerFromEnv();
  if (!sessionId) {
    fail('CLAUDE_CODE_SESSION_ID is not set -- nothing to abandon.');
  }

  const cwd = process.cwd();
  const resolved = resolveWorkspace(cwd);
  if (resolved.status !== 'workspace') {
    fail(`No Beads workspace found at ${cwd} (bd where: ${resolved.status}) -- nothing to abandon here.`);
  }

  let owned;
  try {
    owned = ownedIssues(sessionId, cwd);
  } catch (e) {
    fail(`Could not check current ownership before abandoning: ${e.message}`);
  }
  if (!owned.some((i) => i.id === beadId)) {
    fail(
      `This session does not currently own ${beadId} (already released, already closed, or never ` +
        'claimed with session tagging). Nothing to abandon.'
    );
  }

  let bead;
  try {
    bead = showBead(beadId, cwd);
  } catch (e) {
    fail(`Could not look up ${beadId}: ${e.message}`);
  }

  const worktreePath = bead.metadata && bead.metadata.git_worktree_path;
  const branch = bead.metadata && bead.metadata.git_branch;

  let workspaceMsg = '';
  const metadataUnsets = [];

  if (worktreePath && branch) {
    const plan = planWorkspaceDisposition(worktreePath, branch, cwd);
    if (plan.action === 'keep') {
      workspaceMsg = ` ${plan.message}`;
    } else {
      try {
        removeWorktree(plan.repoRoot, worktreePath);
        git(plan.repoRoot, ['branch', '-D', branch]);
        workspaceMsg = ` Removed workspace ${worktreePath} and branch ${branch} (clean, no commits beyond ${plan.baseRef}).`;
        metadataUnsets.push('git_worktree_path', 'git_branch');
      } catch (e) {
        workspaceMsg = ` Workspace at ${worktreePath} NOT removed -- removal failed: ${e.message}`;
      }
    }
  }

  const timestamp = new Date().toISOString();
  const note = `Abandoned (${timestamp}): ${reason}`;

  const updateArgs = [
    'update',
    beadId,
    '--append-notes',
    note,
    '--unset-metadata',
    'claude_session_id',
    ...unstampArgs(bead, sessionId), // bw-eptd.6: only this session's own claim stamp, never a dispatched bead's
    '--status',
    'open',
  ];
  for (const key of metadataUnsets) {
    updateArgs.push('--unset-metadata', key);
  }
  updateArgs.push('-C', cwd);

  try {
    runBd(updateArgs);
  } catch (e) {
    fail(`bd update failed -- Bead was NOT abandoned (still owned): ${e.message}`);
  }

  // This write just cleared claude_session_id (and possibly
  // git_worktree_path/git_branch) -- bd-claim-guard.js's per-workspace cache
  // (machineTranslate-0pdg.11) must not keep answering from before.
  guardCache.bumpInvalidation(resolved.workspaceDir);

  process.stdout.write(`Abandoned ${beadId}. Session ownership cleared, bead reopened.${workspaceMsg}\n`);
}

main();
