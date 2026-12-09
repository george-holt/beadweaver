#!/usr/bin/env node
'use strict';

/*
 * Global SessionStart hook: after compaction or resume, point the worker
 * back at durable state instead of relying on pre-compaction conversation
 * memory. Deliberately cheap and deterministic -- one bd query, no model
 * call, no generated summary.
 *
 * Ownership uses the same claude_session_id metadata tag as
 * bd-stop-guard.js (see that file and global CLAUDE.md, "Beads and durable
 * state"). If this session doesn't own a tagged Bead (fresh start, a
 * non-beads repo, or the tag was never set), this hook does nothing --
 * bd prime (where configured) already covers general workflow context.
 * Unlike the Stop hook, this one is informational only, so any failure
 * (no workspace, bd error) just means no extra context is injected -- fail
 * open is fine here since nothing is being enforced.
 *
 * Trust-base check (machineTranslate-3cmn.5): the git remote and the Dolt
 * remote are how a workspace survives a lost machine. Failure 4 of
 * machineTranslate-3cmn was both being absent, unnoticed until an
 * independent check happened to ask. This runs whenever cwd is a Beads
 * workspace, independent of bead ownership -- warn, never block, since a
 * fresh clone legitimately starts without a Dolt remote.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { checkWorkspace, ownedIssues, readStdinJson, getSessionId, runBd } = require('./lib/bd-common');
const { getRepoRoot } = require('./lib/git-workspace');
const { resolveMainBranch } = require('./lib/main-branch');
const { stateDir } = require('./lib/kit-location');

const STATE_DIR = stateDir(path.join(__dirname, 'state'));
const {
  classifyStoreError,
  databaseCheck,
  emptyStoreCheck,
  emptyStoreWarning,
  keepServerLog,
  missingDatabaseName,
  missingDatabaseWarning,
  preserveExport,
  RECOVERY,
} = require('./lib/store-health');

const STALE_PUSH_MS = 24 * 60 * 60 * 1000;
const STALE_UNPUSHED_MS = 24 * 60 * 60 * 1000;

/*
 * The Dolt push that keeps the off-machine backup current runs detached
 * (bd-dolt-autopush.js), so its failures are invisible by construction --
 * exactly the silent-failure shape machineTranslate-3cmn exists to remove.
 * This reads only the state file that hook writes: no network call, so a
 * session start stays instant and works offline. Whether the remote ref
 * itself is behind is machineTranslate-qrp6.4's question, not this one.
 */
function checkDoltPushState(cwd) {
  let workspace;
  try {
    const { out } = runBd(['where', '-C', cwd]);
    workspace = (out || '').split(/\r?\n/)[0].trim();
  } catch {
    return null;
  }
  if (!workspace) return null;

  const key = crypto.createHash('sha1').update(workspace.toLowerCase()).digest('hex').slice(0, 16);
  let state;
  try {
    state = JSON.parse(fs.readFileSync(path.join(STATE_DIR, `dolt-push-${key}.json`), 'utf8'));
  } catch {
    return null; // never pushed from here yet, or unreadable -- nothing to claim
  }

  if (state.last_result === 'error' && state.last_failure === 'fsck-timeout') {
    return (
      'Trust-base warning: the last automatic Dolt push FAILED because bd\'s pre-push integrity check (dolt fsck) ' +
      `timed out, so the bead store backup is behind. Error: ${state.last_error || '(not recorded)'}. ` +
      'Repair: follow "The push fails with an integrity-check (fsck) timeout" in docs/runbooks/bead-store-recovery.md ' +
      '(server-side GC, clear DOLT_CLI_PASSWORD, retry; a transfer timeout instead means a bloated remote).'
    );
  }

  if (state.last_result === 'error') {
    return (
      'Trust-base warning: the last automatic Dolt push FAILED, so the bead store backup is ' +
      `behind. Error: ${state.last_error || '(not recorded)'}. Repair: run \`bd dolt push\` and ` +
      'read what it prints.'
    );
  }

  const lastOk = Date.parse(state.last_success_at || '') || 0;
  if (lastOk && Date.now() - lastOk > STALE_PUSH_MS) {
    const hours = Math.floor((Date.now() - lastOk) / (60 * 60 * 1000));
    return (
      `Trust-base warning: the bead store has not been pushed successfully for ${hours}h ` +
      `(last success ${state.last_success_at}). Repair: run \`bd dolt push\`.`
    );
  }

  return null;
}

/*
 * Returns a warning string naming the repair command for whichever of
 * {git remote, Dolt remote} is absent, or null if both are present or the
 * check itself couldn't run cleanly (fail open -- this is advisory only).
 */
function checkRemotes(cwd) {
  let noGitRemote;
  try {
    const out = execFileSync('git', ['-C', cwd, 'remote'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    noGitRemote = out.trim() === '';
  } catch {
    return null; // not a git repo, or git unavailable -- ambiguous, fail open
  }

  let noDoltRemote;
  try {
    const { out } = runBd(['dolt', 'remote', 'list', '--json'], { cwd });
    const remotes = JSON.parse(out || '[]');
    noDoltRemote = Array.isArray(remotes) && remotes.length === 0;
  } catch {
    return null; // bd/dolt unavailable -- fail open
  }

  if (!noGitRemote && !noDoltRemote) return null;

  const missing = [];
  if (noGitRemote) missing.push('no git remote (repair: `git remote add origin <url>`)');
  if (noDoltRemote) missing.push('no Dolt remote (repair: `bd dolt remote add <name> <url>`)');

  return (
    `Trust-base warning: this workspace has ${missing.join(' and ')}. ` +
    'A fresh clone legitimately starts without a Dolt remote; if this is not that, configure it now.'
  );
}

/*
 * bw-tcdq: the database bd will open must exist on disk. In embedded mode bd
 * reads a removed database back as an empty store with exit 0, so without
 * this the first sign is an empty `bd ready`; in server mode every call fails
 * "not found" and sessions read that as an ordinary bd error. Reads only `bd
 * where` and metadata.json -- no server start, no network.
 */
function checkDatabasePresent(cwd) {
  let whereOut;
  try {
    whereOut = runBd(['where', '-C', cwd]).out;
  } catch {
    return null; // bd where itself failed -- not this check's question
  }
  const check = databaseCheck(whereOut);
  if (check && check.missing) return missingDatabaseWarning(check);
  if (!check) return null; // a remote store, or unknown: nothing on disk to compare

  // Present on disk, but possibly re-created empty by an earlier bd call (embedded mode does).
  const beadsDir = whereOut.split(/\r?\n/)[0].trim();
  let empty;
  try {
    empty = emptyStoreCheck(beadsDir, runBd(['count', '--json', '--readonly', '-C', cwd]).out);
  } catch {
    return null; // a failing count is the ownership query's to classify below
  }
  if (!empty) return null;
  const key = crypto.createHash('sha1').update(beadsDir.toLowerCase()).digest('hex').slice(0, 16);
  return emptyStoreWarning(empty, preserveExport(beadsDir, path.join(STATE_DIR, `dolt-logs-${key}`)));
}

/*
 * bw-tcdq: archive the Dolt server log before this hook's own bd calls can
 * auto-start (and so possibly truncate) it -- the same archive the Stop hook
 * (bd-dolt-autopush.js) appends to, under state/dolt-logs-<key>/.
 */
function keepWorkspaceServerLog(cwd) {
  try {
    const workspace = runBd(['where', '-C', cwd]).out.split(/\r?\n/)[0].trim();
    if (!workspace) return;
    const key = crypto.createHash('sha1').update(workspace.toLowerCase()).digest('hex').slice(0, 16);
    keepServerLog(path.join(workspace, 'dolt-server.log'), path.join(STATE_DIR, `dolt-logs-${key}`));
  } catch {
    /* best effort: archiving never blocks a session start */
  }
}

/* The repo's main branch, else null -- lib/main-branch.js, the one resolver every hook shares, since that is the
 * ref new bead worktrees are cut from. */
function resolveIntegrationBranch(repoRoot) {
  return resolveMainBranch(repoRoot);
}

/*
 * checkRemotes() above only asks whether a git remote is *configured* --
 * machineTranslate-qrp6.4 found that a configured-but-stale remote reads as
 * healthy and is nearly as lossy as no remote at all (a real fresh clone of
 * this repo was missing a commit that had never been pushed). This asks
 * whether the integration branch has actually reached it.
 *
 * Deliberately a local-only proxy: compares local master/main against
 * refs/remotes/origin/<branch>, the remote-tracking ref cached from the last
 * fetch or push made from this machine, instead of calling `git ls-remote`
 * (which was the alternative considered in qrp6.4's bead notes). Cost: zero
 * network round trips, so session start stays instant and works offline --
 * same as checkRemotes(). Tradeoff: the tracking ref is only as fresh as the
 * last fetch/push here, so a push made from a different machine or clone
 * won't be reflected until something here fetches. That staleness is
 * accepted, not fixed, per qrp6.4's note that a local-only proxy is an
 * acceptable alternative to the network round trip.
 *
 * Warn only once the *oldest* unpushed commit is older than
 * STALE_UNPUSHED_MS (same grace window as checkDoltPushState's
 * STALE_PUSH_MS above) so that ordinary mid-session unpushed commits don't
 * fire a warning before there has been any real chance to push them.
 */
function checkUnpushedIntegrationBranch(cwd) {
  let repoRoot;
  try {
    repoRoot = getRepoRoot(cwd);
  } catch {
    return null; // not a git repo -- ambiguous, fail open
  }

  const branch = resolveIntegrationBranch(repoRoot);
  if (!branch) return null; // no master or main -- nothing to check against

  const tracking = `refs/remotes/origin/${branch}`;
  try {
    execFileSync('git', ['-C', repoRoot, 'rev-parse', '--verify', '--quiet', tracking], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch {
    return null; // no cached tracking ref (e.g. no origin, or never fetched) -- fail open
  }

  let aheadOut;
  try {
    aheadOut = execFileSync('git', ['-C', repoRoot, 'rev-list', '--count', `${tracking}..${branch}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch {
    return null;
  }
  const aheadCount = parseInt(aheadOut.trim(), 10);
  if (!aheadCount) return null; // 0, or unparseable -- nothing unpushed, or fail open

  let logOut;
  try {
    logOut = execFileSync('git', ['-C', repoRoot, 'log', `${tracking}..${branch}`, '--format=%ct'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch {
    return null;
  }
  const times = logOut
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map(Number);
  if (times.length === 0) return null;
  const oldestEpochMs = Math.min(...times) * 1000;

  const ageMs = Date.now() - oldestEpochMs;
  if (ageMs <= STALE_UNPUSHED_MS) return null;

  const hours = Math.floor(ageMs / (60 * 60 * 1000));
  return (
    `Trust-base warning: local ${branch} is ${aheadCount} commit(s) ahead of ${tracking} ` +
    `(checked against the cached remote-tracking ref, not a live fetch), oldest unpushed for ` +
    `${hours}h. A disk failure now loses that work. Repair: \`git push origin ${branch}\`.`
  );
}

function main() {
  const input = readStdinJson();
  const sessionId = getSessionId(input);
  const cwd = input.cwd || process.cwd();

  if (checkWorkspace(cwd) !== 'workspace') {
    process.exit(0); // informational only -- any non-clean case just means no extra context
  }

  const contexts = [];

  keepWorkspaceServerLog(cwd);

  const missingWarning = checkDatabasePresent(cwd);
  if (missingWarning) contexts.push(missingWarning);

  const remoteWarning = checkRemotes(cwd);
  if (remoteWarning) contexts.push(remoteWarning);

  const unpushedWarning = checkUnpushedIntegrationBranch(cwd);
  if (unpushedWarning) contexts.push(unpushedWarning);

  const pushWarning = checkDoltPushState(cwd);
  if (pushWarning) contexts.push(pushWarning);

  if (sessionId) {
    let issues = [];
    try {
      issues = ownedIssues(sessionId, cwd);
    } catch (e) {
      issues = [];
      // A store bd cannot open is named here, distinctly, rather than read as "owns nothing".
      const text = `${e.stderr || ''} ${e.message || ''}`;
      const kind = classifyStoreError(text);
      if (kind === 'database-missing' && !missingWarning) {
        contexts.push(
          `Bead store warning: bd reports this project's Dolt database "${missingDatabaseName(text)}" not found on the server it connected to ` +
            '(the server is up but serving a store without it). This is not "server down". ' +
            `${RECOVERY} First run \`bd dolt status\` to see which data directory the server is serving.`
        );
      } else if (kind === 'unreachable') {
        contexts.push(
          'Bead store warning: the Dolt server is unreachable (server down, not a missing database). ' +
            'Repair: `bd dolt start`, then `bd dolt status`.'
        );
      }
    }

    if (issues.length > 0) {
      const bead = issues[0];
      const extra =
        issues.length > 1
          ? `\n\nNote: this session owns ${issues.length} open Beads (` +
            issues.map((i) => i.id).join(', ') +
            '); the details above are for the first -- run "bd show <id>" for each of the others.'
          : '';

      contexts.push(
        `You own Bead ${bead.id} (status: ${bead.status}): "${bead.title}"\n\n` +
          `Acceptance criteria:\n${bead.acceptance_criteria || '(none recorded)'}\n\n` +
          `Notes (most recent checkpoint, if any):\n${bead.notes || '(none)'}\n\n` +
          'Reconstruct current state from durable sources, not pre-compaction memory: ' +
          `run "bd show ${bead.id}" for the full record, "git status" and "git diff" ` +
          'for uncommitted implementation state, and re-read the relevant project ' +
          'design/decision docs. Continue this Bead to a verified close (bd close), or ' +
          'checkpoint and release it with bd-session-release.js if it is genuinely blocked ' +
          '-- never clear claude_session_id with a raw bd command.' +
          extra
      );
    }
  }

  if (contexts.length === 0) {
    process.exit(0);
  }

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: contexts.join('\n\n---\n\n'),
      },
    })
  );
  process.exit(0);
}

main();
