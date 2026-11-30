#!/usr/bin/env node
'use strict';

/*
 * PreToolUse guard (matcher: Bash|PowerShell): ASKS the user about `bd close <id>` while
 * that Bead's own branch has not reached the repository's integration branch,
 * or while that Bead's worktree has uncommitted changes (bw-kmdx: the user can always
 * override a rule an agent is under, so these two ask rather than refuse, and the ask
 * names the close reason and the work the close leaves behind). An already-closed Bead
 * and an unconfirmed epic are still refused.
 *
 * Why the branch check exists: Bead work happens on a per-Bead branch in a
 * per-Bead worktree, and bd-claim.js cuts every new worktree from the
 * integration branch. So a Bead that is closed while its branch is unmerged
 * leaves its code on a ref nothing else sees -- Beads reads "done", and the
 * next Bead that depends on that code gets a worktree without it. The
 * failure is silent until someone debugs the missing module. It has
 * happened three times in machineTranslate (vsy, 9x1.8, 3gt); see
 * machineTranslate-czm.
 *
 * Why the dirty-worktree check exists (machineTranslate-3cmn.2): the branch
 * check only sees committed history. Uncommitted changes sitting in a
 * Bead's worktree at close time are the same failure one step earlier --
 * they were never on the branch to begin with, so a clean merge check
 * passes while that work is still one `git worktree remove` away from being
 * gone for good. Closing is the chosen gate over a session-Stop gate: Stop
 * already blocks while a Bead stays open and owned (bd-stop-guard.js), and a
 * paused-but-released Bead legitimately keeps uncommitted WIP in its
 * worktree between sessions -- blocking Stop on that would punish the
 * checkpoint-and-release path this project relies on. Blocking close is
 * where it matters: close asserts the work is done, and undone (uncommitted)
 * work at that moment is exactly the silent-loss shape this file already
 * guards against, so it is denied, not merely warned about.
 *
 * Why the already-closed check exists (machineTranslate-3cmn.4): `bd close`
 * on a Bead that is already `closed` is a silent no-op -- bd prints the same
 * "Closed <id>" success message and exits 0, without touching close_reason
 * or closed_at. A session that re-closes a Bead believing its new --reason
 * recorded the write can walk away certain state was persisted when nothing
 * happened. This check reads the Bead's current status and denies the
 * command outright when it is already closed, naming the existing
 * close_reason so the denial itself shows there is nothing left to do.
 *
 * All three checks: deterministic state only, never a judgement about
 * whether the work looks finished. Ownership and the completion test are
 * bd-stop-guard.js's and prose policy's business, not this gate's.
 *
 * Every ambiguity allows rather than denies: no Beads workspace, no git
 * repo, no master/main, a Bead with no branch or worktree (epics,
 * research), a branch or worktree that no longer exists, or a Bead
 * that can't be read at all. A false denial would block legitimate closes
 * with no way around it short of disabling the hook; a false allow only
 * restores today's behaviour.
 *
 * See .claude/kit/POLICY.md, "Bead ownership, enforced at stop".
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const { readStdinJson, checkWorkspace, showBead, getSessionId } = require('./lib/bd-common');
const { getRepoRoot, branchExists, parseWorkspaceEntries, isRecordedMergeCommitOn } = require('./lib/git-workspace');
const { resolveMainBranch } = require('./lib/main-branch');
const { parseCloseIds, parseCloseReason } = require('./lib/bd-close-ids');
const { isEpicCloseConfirmed } = require('./lib/epic-close-state');
const { withRule } = require('./lib/rule-id');
const { isAlreadyClosed, isEntryUnmerged, isEntryDirty, epicNeedsHuman } = require('./lib/close-decision');

const GUARD = 'close-guard';

function allow() {
  process.exit(0);
}

function deny(reason, rule, decision = 'deny') {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: decision,
        permissionDecisionReason: withRule(reason, GUARD, rule),
      },
    })
  );
  process.exit(0);
}

/*
 * The branch a closed Bead's work must have reached: lib/main-branch.js, the
 * one resolver git-workspace.js cuts new worktrees from too -- the guard is
 * only meaningful against the ref those worktrees start at. Unlike
 * resolveBaseRef it does NOT fall back to the current branch: with no
 * identifiable main branch there is no integration branch, and guessing would
 * deny legitimate closes.
 */
function resolveIntegrationBranch(repoRoot) {
  return resolveMainBranch(repoRoot);
}

function isAncestor(repoRoot, branch, baseRef) {
  try {
    execFileSync('git', ['-C', repoRoot, 'merge-base', '--is-ancestor', branch, baseRef], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    return true;
  } catch (e) {
    // Exit 1 is the real answer "not an ancestor". Anything else (bad ref,
    // git missing, corrupt repo) is an unreadable state, not a verdict.
    if (e.status === 1) return false;
    return true;
  }
}

/* Short `git log` lines (`<sha> <subject>`) of the commits on `branch` that `baseRef` does not have; [] when unreadable. */
function unmergedCommits(repoRoot, baseRef, branch) {
  try {
    const out = execFileSync('git', ['-C', repoRoot, 'log', '--format=%h %s', `${baseRef}..${branch}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    return out.split(/\r?\n/).filter((l) => l.trim() !== '');
  } catch {
    return [];
  }
}

/*
 * bw-kcwr: a branch is merged when its tip is an ancestor of the local integration branch OR of what has landed
 * beyond it: `origin/<base>` (the remote-tracking copy) or the merge queue's `refs/beadweaver/<base>`. Local main lags
 * origin whenever the queue lands from a temporary folder (bw-aury), so a branch already on origin/main was reported
 * unmerged, with advice (merge it into main) that the queue-only profile forbids. Local refs only, never the network;
 * a ref that does not exist is skipped, and an unreadable state still allows (isAncestor).
 */
function isMergedInto(repoRoot, branch, baseRef) {
  if (isAncestor(repoRoot, branch, baseRef)) return true;
  for (const extra of [`refs/remotes/origin/${baseRef}`, `refs/beadweaver/${baseRef}`]) {
    try {
      execFileSync('git', ['-C', repoRoot, 'rev-parse', '--verify', '--quiet', `${extra}^{commit}`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch {
      continue; // no such ref
    }
    if (isAncestor(repoRoot, branch, extra)) return true;
  }
  return false;
}

/** `a; b; c; ... N more` for the first five items. */
function briefList(items) {
  return items.slice(0, 5).join('; ') + (items.length > 5 ? `; ... ${items.length - 5} more` : '');
}

/* Returns the unmerged entries (each with the commits it would leave behind); asks nothing itself (bw-kmdx). */
function findUnmerged(command, cwd) {
  const ids = parseCloseIds(command);
  if (ids.length === 0) return [];

  if (checkWorkspace(cwd) !== 'workspace') return [];

  // Every repo this Bead has a recorded workspace in (machineTranslate-0pdg.19:
  // a Bead's work may span more than the one repo `bd close` happens to be run
  // from), each checked against ITS OWN integration branch -- a Bead that
  // touched both jastudy and ~/.claude must have both branches merged before
  // it may close, not just whichever repo cwd is in.
  const unmerged = [];
  for (const id of ids) {
    let bead;
    try {
      bead = showBead(id, cwd);
    } catch {
      continue; // unknown/unreadable Bead -- don't guess
    }
    for (const entry of parseWorkspaceEntries(bead)) {
      if (!entry.repoRoot || !entry.branch) continue;
      let repoRoot;
      try {
        repoRoot = getRepoRoot(entry.repoRoot);
      } catch {
        continue; // recorded repo no longer a git repo -- nothing to be unmerged into
      }
      const baseRef = resolveIntegrationBranch(repoRoot);
      // The decision is close-decision.js's (bw-jztx.7); facts are read lazily, as before.
      // A missing branch is "already cleaned up". Squash merges never make the tip an ancestor:
      // a recorded merge commit (generic `merged_commit` metadata) on baseRef counts as merged.
      const exists = !!baseRef && branchExists(repoRoot, entry.branch);
      const ancestor = exists && isMergedInto(repoRoot, entry.branch, baseRef);
      const recordedMerge = exists && !ancestor && isRecordedMergeCommitOn(repoRoot, bead, baseRef);
      if (!isEntryUnmerged({ integrationBranch: !!baseRef, branchExists: exists, ancestor, recordedMerge })) continue;
      unmerged.push({ id, branch: entry.branch, repoRoot, baseRef, commits: unmergedCommits(repoRoot, baseRef, entry.branch) });
    }
  }

  return unmerged;
}

/*
 * Uncommitted changes (tracked or untracked, respecting .gitignore -- same
 * as `git status --porcelain`) in a to-be-closed Bead's own worktree. Unlike
 * checkCloseCommand this needs no repo/integration-branch context: a dirty
 * worktree is dirty regardless of where its branch sits relative to master.
 */
function findDirty(command, cwd) {
  const ids = parseCloseIds(command);
  if (ids.length === 0) return [];

  if (checkWorkspace(cwd) !== 'workspace') return [];

  const dirty = [];
  for (const id of ids) {
    let bead;
    try {
      bead = showBead(id, cwd);
    } catch {
      continue; // unknown/unreadable Bead -- don't guess
    }
    for (const entry of parseWorkspaceEntries(bead)) {
      const worktreePath = entry.worktreePath;
      if (!worktreePath) continue; // epic, or any Bead with no workspace
      if (!fs.existsSync(worktreePath)) continue; // already cleaned up

      let status;
      try {
        status = execFileSync('git', ['-C', worktreePath, 'status', '--porcelain'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
      } catch {
        continue; // not a readable git worktree -- don't guess
      }
      if (isEntryDirty({ worktreeExists: true, status })) {
        const files = status.split(/\r?\n/).filter((l) => l.trim() !== '').map((l) => l.slice(3));
        dirty.push({ id, worktreePath, files });
      }
    }
  }

  return dirty;
}

/*
 * bw-kmdx: the user must always be able to override a rule an agent is under, so a close that would leave work
 * behind asks (Claude Code shows its permission prompt) instead of refusing. The session recommends the close and
 * its reason, the user says yes in chat, the session runs `bd close`, and this ask carries what the close leaves
 * behind: the bead, the close reason the session gave, the commits not on the integration branch and the
 * uncommitted files. Declined, the session is told and the bead stays open. The command is never rewritten.
 */
function askAboutLeftBehind(command, cwd) {
  const unmerged = findUnmerged(command, cwd);
  const dirty = findDirty(command, cwd);
  if (unmerged.length === 0 && dirty.length === 0) return;

  const reason = parseCloseReason(command);
  const lines = [`Close request: ${reason !== null ? `reason "${reason}"` : 'no --reason given'}.`];
  for (const { id, branch, repoRoot, baseRef, commits } of unmerged) {
    lines.push(
      `  ${id}: branch ${branch} in ${repoRoot} is not merged into ${baseRef}` +
        (commits.length > 0 ? `; closing leaves ${commits.length} commit${commits.length === 1 ? '' : 's'} on that branch only (${briefList(commits)})` : '')
    );
  }
  for (const { id, worktreePath, files } of dirty) {
    lines.push(`  ${id}: worktree ${worktreePath} has uncommitted changes; closing leaves ${files.length} file${files.length === 1 ? '' : 's'} uncommitted (${briefList(files)})`);
  }
  deny(
    'Closing a Bead that leaves work behind: unmerged commits sit on a ref nothing else sees (new Bead worktrees are ' +
      'cut from the integration branch) and uncommitted changes are lost when the worktree is cleaned up. ' +
      'Approve only if the user told the session to close it anyway.\n\n' +
      lines.join('\n'),
    unmerged.length > 0 ? 'unmerged-branch' : 'dirty-worktree',
    'ask'
  );
}

/*
 * A `bd close` on a Bead whose status is already `closed` is a silent no-op
 * (bd reports success but does not update close_reason or closed_at). Deny
 * it and name the existing close reason so the denial itself carries the
 * state the no-op would have hidden.
 */
function checkAlreadyClosed(command, cwd) {
  const ids = parseCloseIds(command);
  if (ids.length === 0) return;

  if (checkWorkspace(cwd) !== 'workspace') return;

  const alreadyClosed = [];
  for (const id of ids) {
    let bead;
    try {
      bead = showBead(id, cwd);
    } catch {
      continue; // unknown/unreadable Bead -- don't guess
    }
    if (isAlreadyClosed(bead)) alreadyClosed.push(bead);
  }

  if (alreadyClosed.length === 0) return;

  const detail = alreadyClosed
    .map(
      ({ id, close_reason: closeReason, closed_at: closedAt }) =>
        `  ${id}: already closed${closedAt ? ` at ${closedAt}` : ''}` +
        `${closeReason ? ` -- ${closeReason}` : ' (no close reason recorded)'}`
    )
    .join('\n');

  deny(
    'Blocked: this Bead is already closed. Closing it again is a silent no-op -- bd reports success ' +
      'without changing close_reason or closed_at, so a new --reason here would not actually be ' +
      'recorded.\n\n' +
      `${detail}\n\n` +
      'If this close should have said something different, update the existing record instead ' +
      '(bd update <id> --notes=... or reopen and re-close).',
    'already-closed'
  );
}

/*
 * An epic closes only on the human's explicit yes (CLAUDE.md, "Epics": "Agents close beads
 * freely. An epic closes only on an explicit human yes."; docs/decisions.md, "No outcome layer;
 * epics end in a demo and close on a human yes", bw-c5g). That rule was prose only -- nothing
 * stopped an agent from closing an epic on its own belief that the work looks done, exactly the
 * failure mode it exists to prevent. The human confirms by typing, as a chat message on its own,
 * "confirm epic <id>" (bd-confirm-prompt.js, bw-gcch's mechanism); confirmation is scoped to that
 * epic and the current session only.
 */
function checkEpicClose(command, cwd, sessionId) {
  const ids = parseCloseIds(command);
  if (ids.length === 0) return;

  if (checkWorkspace(cwd) !== 'workspace') return;

  for (const id of ids) {
    let bead;
    try {
      bead = showBead(id, cwd);
    } catch {
      continue; // unknown/unreadable Bead -- don't guess
    }
    if (!epicNeedsHuman({ issueType: bead.issue_type, confirmed: isEpicCloseConfirmed(sessionId, id) })) continue;

    deny(
      `Blocked: ${id} is an epic. An epic closes only on an explicit user yes (CLAUDE.md, "Epics"), ` +
        'never on an agent\'s own belief that the work looks done. Show the user each child\'s close ' +
        "reason and the demo, then ask. If they say yes, they confirm by typing this as a chat " +
        `message on its own: confirm epic ${id}\n\nThen retry the close.`,
      'epic-close-needs-human'
    );
  }
}

function main() {
  const input = readStdinJson();

  if (input.tool_name === 'Bash' || input.tool_name === 'PowerShell') {
    const command = input.tool_input && input.tool_input.command;
    const cwd = input.cwd || process.cwd();
    const sessionId = getSessionId(input);
    checkAlreadyClosed(command, cwd);
    askAboutLeftBehind(command, cwd);
    checkEpicClose(command, cwd, sessionId);
  }

  allow();
}

main();
