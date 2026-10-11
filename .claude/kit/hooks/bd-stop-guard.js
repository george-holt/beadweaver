#!/usr/bin/env node
'use strict';

/*
 * Global Stop-hook guard: block a voluntary stop while this session still
 * owns an open Bead.
 *
 * Ownership is tracked with a bd metadata tag, not a second state system:
 * `bd-claim.js` sets claude_session_id on claim; `bd-session-release.js`
 * clears it only after persisting a checkpoint. A raw bd command can't do
 * either half without a PreToolUse hook (bd-claim-guard.js) rejecting it.
 * See .claude/kit/POLICY.md, "One Bead per worker, enforced at stop".
 *
 * Five cases, in order of how much we can trust the answer:
 *   1. no .beads workspace found above cwd        -> allow stop
 *   2. workspace found, query succeeds, 0 owned   -> allow stop
 *   3. workspace found, query succeeds, 1 owned   -> block, UNLESS the owned
 *      Bead's own worktree has uncommitted/untracked changes -> allow (see below)
 *   4. workspace found, query succeeds, 2+ owned  -> block (invariant violation)
 *   5. workspace found, query itself FAILS        -> block (unknown state)
 *
 * Case 5 is deliberately fail-closed: inside a known Beads workspace, "the
 * ownership check errored" is not evidence of "no ownership" -- it's an
 * unknown lifecycle state, which is exactly the situation this hook exists
 * to catch. Claude Code's own Stop-hook block cap (default 8 consecutive
 * blocks without progress; CLAUDE_CODE_STOP_HOOK_BLOCK_CAP to change it) is
 * the backstop against this wedging a session whose bd is persistently
 * broken -- so failing closed here is affordable. Outside a Beads workspace
 * (case 1) there is nothing to protect, so that direction still fails open:
 * this hook must never brick an unrelated repo.
 *
 * The case-3 dirty-worktree exception (machineTranslate-0pdg.8): a turn ends
 * every time Claude Code replies, so blocking every stop pushed sessions to
 * "release" a Bead they were still actively working on (machineTranslate-02ic,
 * 2026-09-24), just to end a turn while waiting on a subagent -- and
 * bd-session-release.js's own usage text sanctioned exactly that. Parked and
 * live work are distinguishable: a bead whose worktree has uncommitted or
 * untracked changes is live work, so the stop is allowed and the session will
 * resume. A clean, untouched worktree gets no such pass -- that is the
 * abandonment case this hook exists to catch, and it is still blocked. A
 * Bead with no recorded worktree (epics, decisions -- see
 * NON_IMPLEMENTATION_TYPES in lib/git-workspace.js) has nothing to be dirty,
 * so it always falls through to the block. If the cleanliness check itself
 * throws (e.g. the recorded worktree path no longer exists on disk), that is
 * unknown state, not confirmed-safe, so it blocks too -- same fail-closed
 * reasoning as case 5.
 */

const { checkWorkspace, ownedIssues, readStdinJson, getSessionId } = require('./lib/bd-common');
const { isWorktreeClean } = require('./lib/git-workspace');

function block(reason) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason }));
  process.exit(0);
}

function allow() {
  process.exit(0);
}

function main() {
  const input = readStdinJson();

  // Claude Code's own block cap (see header comment) is the documented
  // infinite-loop guard. No stop_hook_active short-circuit is added on top
  // of it: as long as the owned Bead stays open, blocking again on every
  // retry is the intended behavior, not a runaway loop.

  const sessionId = getSessionId(input);
  const cwd = input.cwd || process.cwd();

  if (!sessionId) {
    allow(); // nothing to check ownership against
  }

  const ws = checkWorkspace(cwd);
  if (ws === 'not-workspace' || ws === 'unavailable') {
    allow(); // case 1: not a Beads workspace (or no bd tooling here at all)
  }
  if (ws === 'broken') {
    block(
      'Could not even determine whether this is a Beads workspace ("bd where" failed for a reason ' +
        'other than "no project here"). Treating this as unknown lifecycle state rather than assuming ' +
        'it is safe to stop. Investigate/fix bd, or manually confirm with "bd where" / "bd list", ' +
        "before stopping. (Claude Code's Stop-hook block cap prevents this from wedging the session " +
        'indefinitely if bd stays broken.)'
    );
    return;
  }

  let issues;
  try {
    issues = ownedIssues(sessionId, cwd);
  } catch (e) {
    // case 5: fail closed -- ownership state is unknown, not confirmed safe.
    block(
      `Could not determine Bead ownership state inside this Beads workspace ` +
        `(bd query failed: ${e.message}). This is unknown lifecycle state, not confirmed-safe, ` +
        'so the stop is blocked rather than allowed. Investigate/fix bd, or manually confirm ' +
        'ownership with "bd list" / "bd show", before stopping. (Claude Code\'s Stop-hook block ' +
        'cap prevents this from wedging the session indefinitely if bd stays broken.)'
    );
    return;
  }

  if (issues.length === 0) {
    allow(); // case 2: no owned open Bead for this session
  }

  if (issues.length > 1) {
    // case 4: the one-Bead-per-worker invariant has been violated somehow
    // (e.g. two Beads claimed and tagged in the same session). Don't pick
    // one arbitrarily -- surface it.
    const list = issues.map((i) => `${i.id} ("${i.title}", ${i.status})`).join('; ');
    block(
      `Ownership invariant violated: this session owns ${issues.length} open Beads, not one: ` +
        `${list}. Reconcile ownership before stopping -- release (bd-session-release.js) or close ` +
        'the ones that are not the actual current focus, so exactly one (or zero) remains tagged ' +
        'to this session.'
    );
    return;
  }

  // case 3: exactly one owned open Bead. If it has a recorded worktree and
  // that worktree is dirty, this is live work, not abandonment -- allow the
  // stop; the session will resume against the same owned Bead.
  const bead = issues[0];
  const worktreePath = bead.metadata && bead.metadata.git_worktree_path;
  if (worktreePath) {
    try {
      if (!isWorktreeClean(worktreePath)) {
        allow();
        return;
      }
    } catch (e) {
      block(
        `Bead ${bead.id} ("${bead.title}") is owned by this session and has a recorded worktree ` +
          `(${worktreePath}), but its cleanliness could not be checked (${e.message}). This is ` +
          'unknown state, not confirmed-safe, so the stop is blocked rather than allowed. Investigate ' +
          'the worktree, or manually confirm with "git -C <worktree> status", before stopping.'
      );
      return;
    }
  }

  block(
    `Bead ${bead.id} ("${bead.title}") is still open and owned by this session ` +
      `(status: ${bead.status}). Before stopping: reread it and its acceptance ` +
      `criteria (bd show ${bead.id}); complete or verify the remaining work; ` +
      'persist any durable discoveries (project decision/design docs, or bd ' +
      'notes) rather than leaving them only in this conversation; run the ' +
      'relevant tests/verification; then either close the Bead with what was ' +
      `verified (bd close ${bead.id} --reason="...") or, if it is genuinely ` +
      'blocked or the session must end mid-work, checkpoint and release it with ' +
      `bd-session-release.js ${bead.id} --done="..." --remaining="..." ` +
      '--verification="..." --blocker="..." (never clear claude_session_id with a raw ' +
      'bd command). Then attempt to stop again.'
  );
}

main();
