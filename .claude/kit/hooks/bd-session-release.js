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
 *     --verification="what was run/checked" --blocker="why releasing now" \
 *     [--attempt="<command> exit <n>"]
 *
 * A --blocker that claims a capability gap ("cannot run/drive/verify", "needs a human", "real
 * window") is refused unless --attempt is given (bw-phxb.8).
 *
 * See .claude/kit/POLICY.md, "Bead ownership, enforced at stop".
 */

const { resolveWorkspace, runBd, ownedIssues, showBead, ownerFromEnv } = require('./lib/bd-common');
const guardCache = require('./lib/guard-cache');
const { unstampArgs } = require('./lib/dispatch-label');
const { recordSessionEvent } = require('./lib/session-events');

/** @returns {never} */
function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exit(1);
}

function parseFlags(argv) {
  const flags = {};
  for (const arg of argv) {
    const m = /^--(done|remaining|verification|blocker|attempt)=([\s\S]*)$/.exec(arg);
    if (m) flags[m[1]] = m[2];
  }
  return flags;
}

// bw-phxb.8: a blocker that says "I can't" (run / drive / verify) or "needs a human" is a
// capability claim, and a claim without an attempt is how bw-phxb.5 released on "I can't drive the
// VS Code UI" while scripts that drive it existed. Same rule as the dispatched handoff's
// met:false attempt (bw-cemq). Deliberately a phrase list, not a judgment: a miss is cheap, a
// false positive is answered with one --attempt.
const CAPABILITY_CLAIM =
  /\b(can(?:'|’)?t|cannot|can not|unable to|not able to)\s+(run|drive|verify|test|launch|start|execute|open|reach|automate|operate)\b|\bneeds?\s+(?:a\s+human|the\s+user|a\s+user)\b|\breal\s+(vs\s*code\s+)?window\b|\bneeds?\s+(a\s+)?(gui|ui|display|desktop)\b/i;
const ATTEMPT_SHAPE = /\bexit\s+-?\d+\s*$/i;

const VALIDATION_COMMANDS =
  '`npm test` (extension-host suite), `npm run demo:capture`, `npm run demo:verify-graph` ' +
  '(extest drives a real VS Code instance); see .claude/commands/bw-dispatch.md, "Validation you can run from this session"';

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

  const attempt = (flags.attempt || '').trim();
  if (attempt && !ATTEMPT_SHAPE.test(attempt)) {
    fail(
      `Refusing: --attempt must be "<command> exit <n>" (the last command you ran and its exit code), got "${attempt}". ` +
        'No bd call was made.'
    );
  }
  if (!attempt && CAPABILITY_CLAIM.test(flags.blocker)) {
    fail(
      'Refusing: --blocker claims a capability gap ("cannot run/drive/verify", "needs the user", ...) with no ' +
        'attempt behind it. Run the tooling that exists first -- ' +
        VALIDATION_COMMANDS +
        ' -- then release with --attempt="<command> exit <n>". No bd call was made. A blocker that is not a ' +
        'capability claim (e.g. waiting on the user\'s approval) needs no --attempt.'
    );
  }

  const sessionId = ownerFromEnv();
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
    `Blocker: ${flags.blocker}` +
    (attempt ? `\nAttempt: ${attempt}` : '');

  // bw-eptd.6: this session's own claim stamped dispatch-running; a dispatched bead's label is the dispatcher's.
  let unstamp = [];
  try {
    unstamp = unstampArgs(showBead(beadId, cwd), sessionId);
  } catch (e) {
    fail(`Could not read ${beadId} before releasing: ${e.message}`);
  }

  try {
    runBd([
      'update',
      beadId,
      '--append-notes',
      checkpoint,
      '--unset-metadata',
      'claude_session_id',
      ...unstamp,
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

  // bw-sheg: the session's end, in the event log the dispatcher also writes; never fails the release.
  const eventErr = recordSessionEvent(beadId, 'ended', cwd, 'released');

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

  const eventMsg = eventErr ? ` Could not record the session-ended event (the release stands): ${eventErr}` : '';
  process.stdout.write(`Checkpointed and released ${beadId}. Session ownership cleared.${workspaceMsg}${eventMsg}\n`);
}

main();
