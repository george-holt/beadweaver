#!/usr/bin/env node
'use strict';

/*
 * Session-aware release: writes a checkpoint (what's done, what remains,
 * verification performed, the blocker/reason for interrupting) AND clears
 * session ownership, in one bd call. Refuses -- before touching bd at all --
 * if any of the four checkpoint fields is missing, so "released" always
 * means "checkpointed," never "tag cleared and state left implicit."
 *
 * This is the only sanctioned way to clear claude_session_id -- a
 * PreToolUse hook (bd-claim-guard.js) rejects a raw
 * `bd ... --unset-metadata claude_session_id`.
 *
 * Usage:
 *   node bd-session-release.js <bead-id> \
 *     --done="what's done" --remaining="what's left" \
 *     --verification="what was run/checked" --blocker="why releasing now"
 *
 * See .claude/kit/POLICY.md, "One Bead per worker, enforced at stop".
 */

const { resolveWorkspace, runBd, ownedIssues, showBead } = require('./lib/bd-common');
const guardCache = require('./lib/guard-cache');
const { HUMAN_LABEL } = require('./lib/dispatch-label');

function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exit(1);
}

function parseFlags(argv) {
  const flags = {};
  for (const arg of argv) {
    const m = /^--(done|remaining|verification|blocker)=([\s\S]*)$/.exec(arg);
    if (m) flags[m[1]] = m[2];
  }
  return flags;
}

function main() {
  const beadId = process.argv[2];
  if (!beadId || beadId.startsWith('-')) {
    fail(
      'Usage: node bd-session-release.js <bead-id> --done="..." --remaining="..." ' +
        '--verification="..." --blocker="..."'
    );
  }

  const flags = parseFlags(process.argv.slice(3));
  const required = ['done', 'remaining', 'verification', 'blocker'];
  const missing = required.filter((k) => !flags[k] || !flags[k].trim());
  if (missing.length > 0) {
    fail(
       `Refusing to release without a real checkpoint -- missing/empty: ${missing.join(', ')}. ` +
        'No bd call was made. All four of --done, --remaining, --verification, --blocker are required. ' +
        'A turn boundary is not a release condition: dispatching a subagent and waiting on it, or ' +
        'replying to report progress, is not "ending the session" -- if the Bead\'s worktree still has ' +
        'uncommitted work, the Stop hook lets the turn end without a release and the session resumes ' +
        'owning the same Bead. Release is for work that is genuinely parked -- blocked, handed off, or ' +
        'truly done for the session -- and --blocker must name that actual reason.'
    );
  }

  const sessionId = process.env.CLAUDE_CODE_SESSION_ID || '';
  if (!sessionId) {
    fail('CLAUDE_CODE_SESSION_ID is not set -- nothing to release.');
  }

  const cwd = process.cwd();
  const resolved = resolveWorkspace(cwd);
  if (resolved.status !== 'workspace') {
    fail(`No Beads workspace found at ${cwd} (bd where: ${resolved.status}) -- nothing to release here.`);
  }

  let owned;
  try {
    owned = ownedIssues(sessionId, cwd);
  } catch (e) {
    fail(`Could not check current ownership before releasing: ${e.message}`);
  }
  if (!owned.some((i) => i.id === beadId)) {
    fail(
      `This session does not currently own ${beadId} (already released, already closed, or never ` +
        'claimed with session tagging). Nothing to release.'
    );
  }

  const timestamp = new Date().toISOString();
  const checkpoint =
    `Checkpoint (session release, ${timestamp}):\n` +
    `Done: ${flags.done}\n` +
    `Remaining: ${flags.remaining}\n` +
    `Verification: ${flags.verification}\n` +
    `Blocker: ${flags.blocker}`;

  try {
    runBd([
      'update',
      beadId,
      '--append-notes',
      checkpoint,
      '--unset-metadata',
      'claude_session_id',
      '--remove-label',
      HUMAN_LABEL, // bw-zywh.4: no-op when the bead does not carry it
      '--status',
      'open',
      '-C',
      cwd,
    ]);
  } catch (e) {
    fail(`bd update failed -- Bead was NOT released (still owned): ${e.message}`);
  }

  // This write just cleared claude_session_id -- bd-claim-guard.js's
  // per-workspace cache (machineTranslate-0pdg.11) must not keep answering
  // as if this session still owns the Bead.
  guardCache.bumpInvalidation(resolved.workspaceDir);

  // Status goes back to `open`, not left at `in_progress`. `bd ready`
  // excludes in_progress, so a released Bead that kept that status was in
  // neither list: not ready, not blocked, invisible to every later scan.
  // That silently stranded finished work (machineTranslate-m37 sat merged
  // but unclosed until a 2026-09-19 audit found it). Released means
  // available, and the status has to say so.
  //
  // Release still never touches git. A
  // Bead's branch/worktree (if it has one) survive untouched for whichever
  // worker claims this Bead next.
  let workspaceMsg = '';
  try {
    const bead = showBead(beadId, cwd);
    if (bead.metadata && bead.metadata.git_worktree_path) {
      workspaceMsg = ` Workspace preserved at ${bead.metadata.git_worktree_path} (branch ${bead.metadata.git_branch}) for the next worker.`;
    }
  } catch {
    // purely informational -- release already succeeded above
  }

  process.stdout.write(`Checkpointed and released ${beadId}. Session ownership cleared.${workspaceMsg}\n`);
}

main();
