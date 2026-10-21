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
 * See .claude/kit/POLICY.md, "Bead ownership, enforced at stop".
 *
 * Four cases, in order of how much we can trust the answer:
 *   1. no .beads workspace found above cwd        -> allow stop
 *   2. workspace found, query succeeds, 0 owned   -> allow stop
 *   3. workspace found, query succeeds, 1+ owned  -> block on each owned Bead that is not live
 *      work; a Bead whose own worktree has uncommitted/untracked changes is live (see below).
 *      All owned Beads live -> allow. (A session may own many Beads, bw-exbx; the count is no
 *      violation.)
 *   4. workspace found, query itself FAILS        -> block (unknown state), except:
 *   4a. ...because the store cannot be opened at all (bd: database "x" not found, or the Dolt
 *       server unreachable)                      -> allow, with a systemMessage naming the repair
 *
 * Case 4a (bw-tcdq): in the 2026-10-19 incident the database vanished and this
 * guard blocked every turn of every session until the block cap, while nothing
 * a session could do from inside its turn would bring the store back. A store
 * that is down for everyone is not this session's unknown lifecycle state; the
 * message (shown to the human) says so and names the recovery. Any other
 * query failure still fails closed.
 *
 * Case 4 is deliberately fail-closed: inside a known Beads workspace, "the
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
 * reasoning as case 4.
 */

const { checkWorkspace, ownedIssues, readStdinJson, getSessionId } = require('./lib/bd-common');
const { isWorktreeClean } = require('./lib/git-workspace');
const { withRule } = require('./lib/rule-id');
const { classifyStoreError, missingDatabaseName, RECOVERY } = require('./lib/store-health');

const GUARD = 'stop-guard';

function block(reason, rule) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason: withRule(reason, GUARD, rule) }));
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
        'indefinitely if bd stays broken.)',
      'workspace-broken'
    );
    return;
  }

  let issues;
  try {
    issues = ownedIssues(sessionId, cwd);
  } catch (e) {
    // bw-tcdq: a store bd cannot open at all (database missing, server down) is not this session's
    // lifecycle to resolve, and blocking re-fired on every turn of every session for the whole
    // 2026-10-19 outage. Allow the stop, loudly, with the repair -- not a silent pass.
    const text = `${e.stderr || ''} ${e.message || ''}`;
    const kind = classifyStoreError(text);
    if (kind) {
      const repair =
        kind === 'database-missing'
          ? `bd reports this project's Dolt database "${missingDatabaseName(text)}" not found. ${RECOVERY}`
          : 'The Dolt server is unreachable (server down). Repair: `bd dolt start`, then `bd dolt status`.';
      process.stdout.write(
        JSON.stringify({
          systemMessage:
            `Bead store unavailable, so bead ownership could not be checked; the stop is allowed rather than ` +
            `blocked on every turn. ${repair} Once bd works again, reread your owned beads (bd list ` +
            `--metadata-field claude_session_id=<session>) and finish or release them.`,
        })
      );
      process.exit(0);
    }
    // case 4: fail closed -- ownership state is unknown, not confirmed safe.
    block(
      `Could not determine Bead ownership state inside this Beads workspace ` +
        `(bd query failed: ${e.message}). This is unknown lifecycle state, not confirmed-safe, ` +
        'so the stop is blocked rather than allowed. Investigate/fix bd, or manually confirm ' +
        'ownership with "bd list" / "bd show", before stopping. (Claude Code\'s Stop-hook block ' +
        'cap prevents this from wedging the session indefinitely if bd stays broken.)',
      'ownership-query-failed'
    );
    return;
  }

  if (issues.length === 0) {
    allow(); // case 2: no owned open Bead for this session
  }

  // bw-exbx: a session may own any number of open Beads. Each owned Bead is either live work (its
  // recorded worktree has uncommitted/untracked changes -- the session will resume) or parked (no
  // recorded worktree, a clean one, or one whose cleanliness cannot be checked). The stop is allowed
  // only when every owned Bead is live work; otherwise it names each parked Bead.
  const parked = [];
  for (const bead of issues) {
    const worktreePath = bead.metadata && bead.metadata.git_worktree_path;
    if (worktreePath) {
      try {
        if (!isWorktreeClean(worktreePath)) continue; // live work
      } catch (e) {
        parked.push({
          bead,
          text:
            `Bead ${bead.id} ("${bead.title}") is owned by this session and has a recorded worktree ` +
            `(${worktreePath}), but its cleanliness could not be checked (${e.message}). This is ` +
            'unknown state, not confirmed-safe, so the stop is blocked rather than allowed. Investigate ' +
            'the worktree, or manually confirm with "git -C <worktree> status", before stopping.',
        });
        continue;
      }
    }
    parked.push({ bead, text: null });
  }

  if (parked.length === 0) {
    allow(); // every owned Bead is live work
  }

  if (parked.length === 1 && parked[0].text) {
    block(parked[0].text, 'worktree-cleanliness-unknown');
    return;
  }

  const list = parked.map((p) => `${p.bead.id} ("${p.bead.title}", ${p.bead.status})`).join('; ');
  const first = parked[0].bead.id;
  block(
    `${parked.length === 1 ? 'Bead' : 'Beads'} ${list} ${parked.length === 1 ? 'is' : 'are'} still open and owned by ` +
      'this session. Before stopping, for each: reread it and its acceptance criteria (bd show <id>); ' +
      'complete or verify the remaining work; persist any durable discoveries (project decision/design ' +
      'docs, or bd notes) rather than leaving them only in this conversation; run the relevant ' +
      'tests/verification; then either close it with what was verified (bd close <id> --reason="...") ' +
      'or, if it is genuinely blocked or the session must end mid-work, checkpoint and release it with ' +
      `bd-session-release.js ${first} --done="..." --remaining="..." --verification="..." ` +
      '--blocker="..." (never clear claude_session_id with a raw bd command). Then attempt to stop again.',
    'open-beads'
  );
}

main();
