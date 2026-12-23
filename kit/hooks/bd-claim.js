#!/usr/bin/env node
'use strict';

/*
 * Session-aware claim: claims a Bead AND stamps session ownership in one bd
 * call; a session may own several Beads at once (bw-exbx);
 * refuses if another session already actively owns
 * this Bead (unless --force); refuses outright for an outcome Bead (human-
 * owned -- see .claude/kit/POLICY.md, "Outcomes and epics").
 *
 * The claim write itself -- set status in_progress, stamp
 * claude_session_id -- is the cheap, unconditional part: a single metadata
 * write. The Git workspace (a dedicated branch + worktree per
 * implementation Bead, see lib/git-workspace.js) is a separate, more
 * expensive step and by default is NOT created here. It is either:
 *   - created lazily and transparently by bd-claim-guard.js, the first time
 *     an Edit/Write lands inside the Bead's repo; or
 *   - created eagerly right now, by passing --with-workspace.
 * Splitting these apart (machineTranslate-0pdg.6) means claiming before
 * checking a Bead's premises -- so the store is honest about who is working
 * what -- no longer costs a worktree teardown on every abandoned claim; only
 * a claim that survives to a real edit pays for one.
 *
 * If a workspace for this Bead already exists on disk (an earlier lazy
 * trigger, an earlier --with-workspace call, or a previous session), claim
 * always reuses it rather than creating a duplicate -- but refuses (unless
 * --force) if that existing worktree has uncommitted changes: an unowned
 * Bead with a dirty worktree means someone is mid-work regardless of what
 * the store says.
 *
 * This is the only sanctioned way to claim tracked work -- a PreToolUse
 * hook (bd-claim-guard.js) rejects a raw `bd ... --claim` that doesn't also
 * set claude_session_id inline.
 *
 * Usage: node bd-claim.js <bead-id> [--force] [--with-workspace]
 */

const { execFileSync } = require('child_process');
const { resolveWorkspace, runBd, showBead, ownerFromEnv } = require('./lib/bd-common');
const guardCache = require('./lib/guard-cache');
const { readKitConfig, acceptanceRequirement, endingFor } = require('./lib/kit-config');
const { RUNNING_LABEL, DISPATCH_SESSION, DISPATCH_STARTED_AT, wantsRunningLabel, readRunningLabelConfig } = require('./lib/dispatch-label');
const { recordSessionEvent } = require('./lib/session-events');
const {
  isImplementationType,
  locateWorkspace,
  createWorkspace,
  retireWorkspaces,
  isWorktreeClean,
  WorkspaceConflictError,
} = require('./lib/git-workspace');

/** @returns {never} */
function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exit(1);
}

function dirtyStatus(worktreePath) {
  try {
    return execFileSync('git', ['-C', worktreePath, 'status', '--porcelain'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (e) {
    return `(could not read status: ${e.message})`;
  }
}

function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const withWorkspace = args.includes('--with-workspace');
  const beadId = args.find((a) => !a.startsWith('-'));
  if (!beadId) {
    fail('Usage: node bd-claim.js <bead-id> [--force] [--with-workspace]');
  }

  const sessionId = ownerFromEnv();
  if (!sessionId) {
    fail(
      'CLAUDE_CODE_SESSION_ID is not set -- cannot establish session ownership. ' +
        'This should only happen outside a Claude Code session.'
    );
  }

  const cwd = process.cwd();
  const resolved = resolveWorkspace(cwd);
  if (resolved.status !== 'workspace') {
    fail(`No Beads workspace found at ${cwd} (bd where: ${resolved.status}) -- nothing to claim here.`);
  }

  // Retire already-closed-and-merged bead workspaces before creating a new
  // one -- the only automatic trigger for this (see
  // lib/git-workspace.js's retireWorkspaces and machineTranslate-evkv).
  // Never fatal: a sweep failure must not block claiming the bead the user
  // actually asked for.
  let sweepMsg = '';
  try {
    const sweep = retireWorkspaces(cwd, { execute: true });
    if (sweep.retired.length > 0) {
      const list = sweep.retired.map((r) => `${r.beadId} (${r.branch})`).join(', ');
      sweepMsg = `\nRetired ${sweep.retired.length} finished workspace(s): ${list}.`;
    }
    // Routine skips (open bead, current worktree) stay quiet; a removal git or
    // the OS refused is the thing a human must hear about (bw-wcph).
    for (const f of sweep.skipped.filter((s) => s.failed)) {
      sweepMsg += `\nSweep FAILED for ${f.beadId} (${f.kind}): ${f.reason}`;
    }
  } catch (e) {
    sweepMsg = `\nWorkspace retirement sweep failed non-fatally: ${e.message}`;
  }

  let bead;
  try {
    bead = showBead(beadId, cwd);
  } catch (e) {
    fail(`Could not look up ${beadId}: ${e.message}`);
  }

  if (bead.status === 'closed') {
    fail(`Bead ${beadId} is closed -- nothing to claim.`);
  }

  if (bead.issue_type === 'outcome') {
    fail(
      `Bead ${beadId} is an outcome -- outcomes are user-owned (.claude/kit/POLICY.md, "Outcomes and ` +
        'epics") and agents must never claim, edit, or close one. If this id was meant to name an ' +
        'epic or implementation Bead, check it; if the agent actually needs to change this outcome, that ' +
        'goes through /outcome, run by the user.'
    );
  }

  // bw-ruga: a bead made by hand skips the create guard; refuse it here, before any work is done on it.
  // Containers (epics) are never claimed as work, so they are exempt.
  if (
    isImplementationType(bead.issue_type) &&
    acceptanceRequirement(readKitConfig(cwd))(bead.issue_type) &&
    !String(bead.acceptance_criteria || '').trim()
  ) {
    const heading = /^\s{0,3}(?:#{1,6}\s*)?\**acceptance criteria\b/im.test(String(bead.description || ''));
    fail(
      `Bead ${beadId} has no acceptance criteria -- this repo requires them before work starts (kit config requireAcceptance). ` +
        (heading
          ? `Its description has an "Acceptance criteria" section: copy that text into the field with \`bd update ${beadId} --acceptance "<criteria>"\`, then claim again.`
          : `Put them in the field with \`bd update ${beadId} --acceptance "<criteria>"\` (not in the description), then claim again.`)
    );
  }

  const existingSession = bead.metadata && bead.metadata.claude_session_id;
  if (existingSession && existingSession !== sessionId && !force) {
    fail(
      `Bead ${beadId} is already claimed by another active session (${existingSession}). ` +
        'If that session is dead, pass --force to take it over, or have it release properly ' +
        '(bd-session-release.js) first.'
    );
  }

  const metadataArgs = ['--set-metadata', `claude_session_id=${sessionId}`];
  let workspaceMsg = '';
  let ownWorktree;

  if (isImplementationType(bead.issue_type)) {
    let loc;
    try {
      loc = locateWorkspace(bead.id, cwd);
    } catch (e) {
      if (e instanceof WorkspaceConflictError) {
        fail(`Workspace conflict for ${bead.id}: ${e.message}`);
      }
      fail(`Could not check for an existing Git workspace for ${bead.id}: ${e.message}`);
    }
    ownWorktree = loc.worktreePath;

    if (loc.exists) {
      // A workspace already exists (earlier lazy trigger, an earlier
      // --with-workspace call, or a previous session) -- always reuse it,
      // never create a second one, but refuse if it's carrying unowned WIP.
      let clean;
      try {
        clean = isWorktreeClean(loc.worktreePath);
      } catch (e) {
        fail(`Could not check whether ${loc.worktreePath} is clean: ${e.message}`);
      }
      if (!clean && !force) {
        fail(
          `Bead ${bead.id}'s worktree already exists at ${loc.worktreePath} and has uncommitted ` +
            'changes -- refusing to claim over unowned work-in-progress. If you know this WIP is ' +
            'yours or safe to take over, pass --force.\n\n' +
            dirtyStatus(loc.worktreePath)
        );
      }
      metadataArgs.push(
        '--set-metadata',
        `git_worktree_path=${loc.worktreePath}`,
        '--set-metadata',
        `git_branch=${loc.branch}`
      );
      workspaceMsg = `\nWorkspace (already existed, reused): ${loc.worktreePath} (branch ${loc.branch}).`;
    } else if (withWorkspace) {
      let created;
      try {
        created = createWorkspace(loc);
      } catch (e) {
        fail(`Could not set up a Git workspace for ${bead.id}: ${e.message}`);
      }
      metadataArgs.push(
        '--set-metadata',
        `git_worktree_path=${created.worktreePath}`,
        '--set-metadata',
        `git_branch=${created.branch}`
      );
      workspaceMsg =
        `\nWorkspace (${created.action}): ${created.worktreePath} (branch ${created.branch}). ` +
        'Do all implementation work there, not in the main checkout.' +
        (created.startNote ? `\nBase: ${created.startNote}.` : '');
    } else {
      // Lazy default: no worktree/branch yet. Record the repo root so
      // bd-claim-guard.js can create the workspace transparently the moment
      // an edit lands inside it, without needing to look anything up itself.
      metadataArgs.push('--set-metadata', `git_repo_root=${loc.repoRoot}`);
      workspaceMsg =
        `\nWorkspace not created yet -- it will be created automatically (at ${loc.worktreePath}, ` +
        `branch ${loc.branch}) the first time you edit a file inside ${loc.repoRoot}, or run ` +
        `\`node .claude/kit/hooks/bd-claim.js ${bead.id} --with-workspace\` to create it immediately.`;
    }
  }

  // A manual claim joins the one lifecycle (bw-eptd.6): Running, with this session as its session, the way a
  // sling stamps a dispatched bead; see lib/dispatch-label.js.
  const labelArgs = wantsRunningLabel(bead, readRunningLabelConfig(cwd))
    ? [
        '--add-label',
        RUNNING_LABEL,
        '--set-metadata',
        `${DISPATCH_SESSION}=${sessionId}`,
        '--set-metadata',
        `${DISPATCH_STARTED_AT}=${new Date().toISOString()}`,
      ]
    : [];

  try {
    runBd(['update', beadId, '--claim', ...metadataArgs, ...labelArgs, '-C', cwd]);
  } catch (e) {
    fail(
      `bd update --claim failed after workspace setup: ${e.message}\n` +
        'The workspace (if one was created) was left in place -- rerun this command to retry; ' +
        'it will reconcile rather than duplicate it.'
    );
  }

  // This write just changed claude_session_id and/or git_worktree_path --
  // bd-claim-guard.js's per-workspace cache (machineTranslate-0pdg.11) must
  // not keep answering from data computed before this claim.
  guardCache.bumpInvalidation(resolved.workspaceDir);

  // bw-dhns.1: what is outside the worktree now, for verify to compare after Submit; never fails the claim.
  let baselineMsg = '';
  if (ownWorktree && endingFor(cwd) === 'submit') {
    const r = require('node:child_process').spawnSync(process.execPath, [require.resolve('./lib/outside-changes.js'), 'record', beadId, ownWorktree, sessionId], { encoding: 'utf8', timeout: 60000 });
    if (r.status !== 0) baselineMsg = `\nChanges outside the worktree will not be checked for this bead: ${(r.stderr || String(r.error)).trim()}`;
  }

  // bw-sheg: the session's start, in the event log the dispatcher also writes; never fails the claim.
  const eventErr = recordSessionEvent(beadId, 'started', cwd);
  const eventMsg = eventErr ? `\nCould not record the session-started event (the claim stands): ${eventErr}` : '';

  // bw-kakc: a removal/replacement bead is told which tests mention what it names; never fails the claim.
  let removalMsg = '';
  try {
    const { removalWarning, TEST_FILE } = require('./lib/test-integrity.js');
    const tracked = require('node:child_process').spawnSync('git', ['-C', cwd, 'ls-files'], { encoding: 'utf8', maxBuffer: 1 << 26 });
    const files = String(tracked.stdout || '').split(/\r?\n/).filter((p) => TEST_FILE.test(p)).slice(0, 1500)
      .map((p) => ({ path: p, text: require('node:fs').readFileSync(require('node:path').join(cwd, p), 'utf8') }));
    const w = removalWarning(bead, files);
    removalMsg = w ? `\nWarning: ${w}` : '';
  } catch {
    // advisory only
  }

  process.stdout.write(
    `Claimed ${beadId} and stamped session ownership (claude_session_id=${sessionId}).${workspaceMsg}${sweepMsg}${eventMsg}${baselineMsg}${removalMsg}\n`
  );
}

main();
