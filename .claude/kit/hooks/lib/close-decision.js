'use strict';

/*
 * The pure half of bd-close-guard.js (bw-jztx.7): given facts already read from git and the bead
 * store, which rule (if any) denies `bd close <id>`. bd-close-guard.js gathers the facts and calls
 * these predicates; kit/test/test-close-guard-invariants.js enumerates every combination of facts
 * through closeVerdict() and asserts the documented rules. No git, no bd, no filesystem here.
 *
 * Rules, in the order bd-close-guard.js's main() applies them (first match wins for one bead):
 *   already-closed          bd-close-guard.js header "Why the already-closed check exists"
 *   unmerged-branch         header "Why the branch check exists": close only once merged
 *   dirty-worktree          header "Why the dirty-worktree check exists": close only when clean
 *   epic-close-needs-human  CLAUDE.md "Epics": an epic closes only on an explicit human yes
 */

/** True when `bd close` would be a silent no-op because the bead is already closed. */
function isAlreadyClosed(bead) {
  return !!bead && bead.status === 'closed';
}

/**
 * True when one recorded workspace entry's branch has not reached its integration branch.
 * Facts: `integrationBranch` (master/main exists), `branchExists`, `ancestor` (tip is an ancestor of the
 * integration branch; the guard treats an unreadable git state as true), `recordedMerge` (a squash's
 * merged_commit is on the integration branch). Every ambiguity allows: no integration branch or no
 * branch left means nothing is unmerged.
 */
function isEntryUnmerged({ integrationBranch, branchExists, ancestor, recordedMerge }) {
  if (!integrationBranch) return false;
  if (!branchExists) return false;
  if (ancestor) return false;
  if (recordedMerge) return false;
  return true;
}

/** True when one recorded workspace entry's worktree exists on disk and has uncommitted changes. */
function isEntryDirty({ worktreeExists, status }) {
  if (!worktreeExists) return false;
  if (typeof status !== 'string') return false; // unreadable git state: do not guess
  return status.trim() !== '';
}

/** True when closing this bead needs the human's explicit yes and it has not been given. */
function epicNeedsHuman({ issueType, confirmed }) {
  return issueType === 'epic' && !confirmed;
}

/**
 * The verdict for closing ONE bead: `{allow: true}` or `{allow: false, rule, decision}`, where `decision` is
 * `ask` (the user is asked and may say yes: work would be left behind) or `deny` (refused: a silent no-op, or an
 * epic that needs the user's typed confirmation first). bw-kmdx: the user can always override a rule an agent
 * is under, so a close that leaves work behind asks instead of refusing.
 * `facts`: `{status, issueType, confirmed, entries: [{integrationBranch, branchExists, ancestor,
 * recordedMerge, worktreeExists, status}]}`; `status` of an entry is `git status --porcelain` output
 * (null when unreadable).
 */
function closeVerdict(facts) {
  if (isAlreadyClosed({ status: facts.status })) return { allow: false, rule: 'already-closed', decision: 'deny' };
  const entries = facts.entries || [];
  if (entries.some(isEntryUnmerged)) return { allow: false, rule: 'unmerged-branch', decision: 'ask' };
  if (entries.some(isEntryDirty)) return { allow: false, rule: 'dirty-worktree', decision: 'ask' };
  if (epicNeedsHuman({ issueType: facts.issueType, confirmed: facts.confirmed })) return { allow: false, rule: 'epic-close-needs-human', decision: 'deny' };
  return { allow: true };
}

module.exports = { isAlreadyClosed, isEntryUnmerged, isEntryDirty, epicNeedsHuman, closeVerdict };
