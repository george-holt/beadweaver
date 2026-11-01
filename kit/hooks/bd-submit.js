#!/usr/bin/env node
'use strict';

/*
 * Submit (bw-rdcs.20; bw-eptd.6): a manual /bead session hands its finished bead to the system. The "finished"
 * counterpart of bd-session-release.js, and the session's LAST command, run from the bead's worktree:
 *
 *   node .claude/kit/hooks/bd-submit.js <bead-id> <handoff.json | ->
 *
 * Validates the handoff with exactly the rules scripts/dispatch/handoff.js uses (lib/handoff.js is the one
 * implementation), accepts only outcome done, and refuses -- writing nothing -- unless this session owns the
 * bead, the cwd is the bead's worktree, the worktree is clean and the branch has commits beyond the
 * integration branch. Then it writes the handoff keys and handoff_at, clears claude_session_id and moves the bead to
 * dispatch-verifying, in one write (bw-xncg.1, the same label change scripts/dispatch/handoff.js makes: lib/handoff.js
 * labelChange; a held bead or one the queues own keeps its labels). The trigger stays the fresh handoff (bw-eptd.6):
 * the extension verifies any bead whose handoff_at postdates its last verify record. It refuses a bead that carries no
 * dispatch-* label at all (a claim made with dispatchHumanLabel off), since nothing would verify its handoff.
 * All of it is read back. A blocked session releases instead; needs-input goes to the human, who is present. A
 * bead with no branch commits closes directly.
 *
 * Opt-in per repo through .claude/kit/config.json `submit: true` (lib/kit-config.js; /bead shows the ending
 * the key selects). The script itself does not read the key: it is only run when /bead says to.
 * See .claude/kit/POLICY.md, "Submit".
 */

const fs = require('fs');
const path = require('path');
const { resolveWorkspace, runBd, showBead, ownerFromEnv } = require('./lib/bd-common');
const guardCache = require('./lib/guard-cache');
const { recordSessionEvent } = require('./lib/session-events');
const { resolveIntegrationBranch } = require('./lib/git-workspace');
const { KEYS, HANDOFF_AT, branchErrors, inspectBranch, metadataArgs, validateHandoff, labelChange, labelArgs, labelErrors } = require('./lib/handoff');

const SESSION_KEY = 'claude_session_id';

/** @returns {never} */
function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exit(1);
}

function rejected(id, errs) {
  fail(`Rejected, nothing written to ${id}:\n${errs.map((e) => `  - ${e}`).join('\n')}`);
}

const samePath = (a, b) => fs.realpathSync(a).toLowerCase() === fs.realpathSync(b).toLowerCase();

function main() {
  const [id, src] = process.argv.slice(2);
  if (!id || id.startsWith('-') || !src) {
    fail('Usage: node bd-submit.js <bead-id> <handoff.json | ->');
  }
  const sessionId = ownerFromEnv();
  if (!sessionId) fail('CLAUDE_CODE_SESSION_ID is not set -- cannot establish who owns the bead.');

  const cwd = process.cwd();
  const resolved = resolveWorkspace(cwd);
  if (resolved.status !== 'workspace') {
    fail(`No Beads workspace found at ${cwd} (bd where: ${resolved.status}) -- nothing to submit here.`);
  }

  let bead;
  try {
    bead = showBead(id, cwd);
  } catch (e) {
    fail(`Cannot read ${id}: ${e.message}`);
  }
  const meta = bead.metadata || {};
  if (meta[SESSION_KEY] !== sessionId) {
    rejected(id, [`this session does not own ${id}; only the session that claimed it can submit it`]);
  }
  if (!(bead.labels || []).some((l) => l.startsWith('dispatch-'))) {
    rejected(id, [
      `${id} carries no dispatch-* label, so nothing would verify its handoff: claim it with dispatchHumanLabel on (.claude/kit/config.json), which makes it dispatch-running`,
    ]);
  }

  let handoff;
  try {
    handoff = JSON.parse(fs.readFileSync(src === '-' ? 0 : src, 'utf8'));
  } catch (e) {
    rejected(id, [`cannot read handoff JSON: ${e.message}`]);
  }
  if (handoff && handoff.outcome !== 'done') {
    rejected(id, [
      `Submit accepts only outcome done (got ${JSON.stringify(handoff.outcome)}). A blocked session releases the bead with bd-session-release.js; needs-input goes to the human.`,
    ]);
  }
  const errs = validateHandoff(handoff, bead.acceptance_criteria);
  if (errs.length > 0) rejected(id, errs);

  // The branch checks run in the bead's own worktree, so a submit from anywhere else would judge the wrong tree.
  const worktree = meta.git_worktree_path;
  if (!worktree || !fs.existsSync(worktree)) {
    rejected(id, [`${id} has no recorded worktree to submit from (git_worktree_path); a bead with no branch work closes directly`]);
  }
  let here = cwd;
  try {
    here = require('child_process').execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  } catch {
    /* fall through to the comparison with cwd */
  }
  if (!samePath(here, worktree)) {
    rejected(id, [`run Submit from the bead's worktree, ${worktree} (cwd is ${cwd})`]);
  }
  const base = resolveIntegrationBranch(meta.git_repo_root || worktree);
  if (!base) rejected(id, ['the repository has no master or main branch to measure the bead\'s commits against']);
  let berrs;
  try {
    berrs = branchErrors('done', inspectBranch(worktree, base, src === '-' ? undefined : src));
  } catch (e) {
    berrs = [`cannot inspect the branch: ${e.message}`];
  }
  if (berrs.length > 0) rejected(id, berrs);

  // One write: the handoff, the end of this session's ownership and the move to dispatch-verifying (bw-xncg.1).
  const change = labelChange(bead.labels);
  try {
    runBd(['update', id, ...metadataArgs(handoff), ...labelArgs(bead.labels), '--unset-metadata', SESSION_KEY, '-C', cwd]);
  } catch (e) {
    guardCache.bumpInvalidation(resolved.workspaceDir);
    fail(`bd update failed; re-read ${id} (bd show ${id}) and retry the submit: ${e.message}`);
  }
  guardCache.bumpInvalidation(resolved.workspaceDir);

  const after = showBead(id, cwd);
  const written = after.metadata || {};
  const problems = [
    ...[...KEYS.filter((k) => handoff[k] !== undefined), HANDOFF_AT].filter((k) => written[k] === undefined).map((k) => `metadata ${k} missing`),
    ...(written[SESSION_KEY] ? [`${SESSION_KEY} still set`] : []),
    ...labelErrors(change, after.labels),
  ];
  if (problems.length > 0) fail(`Wrote ${id} but the read-back disagrees: ${problems.join('; ')}`);

  // bw-sheg: the session's end, in the event log the dispatcher also writes; never fails the submit.
  const eventErr = recordSessionEvent(id, 'ended', cwd, 'submitted');

  process.stdout.write(
    `Submitted ${id}: handoff written and read back, session ownership cleared. ` +
      `The system verifies it next; the worktree ${path.basename(worktree)} and branch ${meta.git_branch || ''} are kept.\n` +
      (eventErr ? `Could not record the session-ended event (the submit stands): ${eventErr}\n` : '')
  );
}

main();
