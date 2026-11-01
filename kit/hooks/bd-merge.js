#!/usr/bin/env node
'use strict';

/*
 * Sanctioned merge wrapper (machineTranslate-0pdg.23): rebases a Bead's own
 * branch onto its repo's integration branch, then fast-forwards that branch
 * into the repo's main checkout -- the step CLAUDE.md's "Merging a bead
 * branch" documents as two raw git commands run with cwd in the main
 * checkout. That shape is exactly what bd-claim-guard.js's confinement check
 * denies while the Bead is still claimed (checkBashCwd, cwd outside the
 * Bead's own worktree): every one of this repo's prior merges only worked
 * because the session chained `cd <main checkout> &&` into the same tool
 * call, which the guard's own "Known limitation" comment already names as an
 * accident of how input.cwd is captured, not a designed path.
 *
 * Every git operation here is path-explicit (`git -C <repo>`), so this
 * script's OWN cwd never matters -- it can be invoked from the Bead's
 * worktree, the main checkout, or anywhere else confinement would otherwise
 * apply to. bd-claim-guard.js exempts invocations of exactly this script for
 * exactly the Bead the invoking session owns (see mergeWrapperBeadId there);
 * the two files are a matched pair -- changing one without the other either
 * reopens the confinement gap this closes, or leaves the exemption pointing
 * at a script that no longer enforces ownership itself.
 *
 * Handles every repo the Bead has a recorded workspace in
 * (machineTranslate-0pdg.19), not just its first ("primary") one -- a Bead
 * spanning two repos needs both merged, the same requirement
 * bd-close-guard.js already applies before allowing `bd close`.
 *
 * Usage: node bd-merge.js <bead-id>
 */

const { execFileSync } = require('child_process');
const { showBead, ownerFromEnv } = require('./lib/bd-common');
const { parseWorkspaceEntries, resolveIntegrationBranch, getRepoRoot, isAncestorStrict } = require('./lib/git-workspace');

/** @returns {never} */
function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exit(1);
}

function git(args, opts = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    ...opts,
  });
}

function isClean(dir) {
  return git(['-C', dir, 'status', '--porcelain']).trim() === '';
}

/*
 * Tracked-changes-only cleanliness, for the REPO ROOT check before switching
 * it to the integration branch. Bead worktrees live nested under the repo
 * (.beads/worktrees/<id>) and, in repos claimed before bw-efzs (which now
 * ignores them via .git/info/exclude on worktree creation), may not be
 * gitignored, so a plain `git status`
 * at the repo root always reports them as untracked the moment ANY Bead has
 * an on-disk worktree there -- nothing to do with actual uncommitted work.
 * `git checkout` itself only cares about tracked changes (and untracked
 * files it would have to overwrite, which it will refuse on its own if that
 * ever happens); this mirrors that rather than one wrongly flagged as dirty.
 * The Bead's OWN worktree, by contrast, uses the full isClean() above --
 * untracked files there are real uncommitted implementation work, the same
 * standard bd-close-guard.js's dirty-worktree check already applies.
 */
function isCleanOfTrackedChanges(dir) {
  return git(['-C', dir, 'status', '--porcelain', '--untracked-files=no']).trim() === '';
}

/*
 * machineTranslate-ajt8: docs/decisions/process.md's qrp6.6 decision kept
 * .beads/interactions.jsonl tracked (unlike issues.jsonl) and chose
 * "discipline, not automation" for the merge-blocking risk that creates --
 * commit it by hand in the main checkout right before merging -- while
 * naming its own revisit trigger: "if that forgetting recurs, it is
 * evidence for a future bead." It recurred (reported live: a session
 * blocked on exactly this, unable to self-commit because confinement
 * denies a write in the main checkout outside its own worktree). This is
 * that bead.
 *
 * Deliberately narrow: fires ONLY when interactions.jsonl is the entire
 * dirty set for repoRoot, so it can never launder an unrelated uncommitted
 * change into the merge commit. Any other tracked change -- alone or
 * alongside an interactions.jsonl diff -- still fails exactly as before.
 */
const INTERACTIONS_EXPORT_PATH = '.beads/interactions.jsonl';

function trackedChangedPaths(dir) {
  // NOTE: do not .trim() the raw output before splitting -- porcelain status
  // lines start with a status-code column that is itself a literal space for
  // an unmodified side (e.g. " M path"), and trimming the whole string first
  // eats that leading space, shifting slice(3) off by one and truncating the
  // path's first character.
  const out = git(['-C', dir, 'status', '--porcelain', '--untracked-files=no']);
  return out
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => line.slice(3).trim());
}

function autoCommitLoneInteractionsExport(repoRoot, beadId) {
  const changed = trackedChangedPaths(repoRoot);
  if (changed.length !== 1 || changed[0] !== INTERACTIONS_EXPORT_PATH) return false;
  git(['-C', repoRoot, 'add', '--', INTERACTIONS_EXPORT_PATH]);
  git(['-C', repoRoot, 'commit', '-m', `Sync beads export: automated pre-merge sync for ${beadId}`]);
  return true;
}

/*
 * bw-vdcy: the ref to rebase onto. Local baseRef alone can be stale -- other
 * sessions push to origin meanwhile -- and rebasing onto it then fast-forwarding
 * local baseRef manufactures commits origin never had (content-identical
 * duplicates under new hashes), which the next push sees as divergence and the
 * next run of this script compounds. So with an origin, fetch it and rebase onto
 * whichever of origin/<baseRef> and local <baseRef> contains the other: origin's
 * when local is merely behind, local's when it only carries unpushed commits on
 * top. Neither containing the other is real divergence a human must resolve --
 * refused here rather than guessed at (the bead's original recovery needed a
 * carefully verified reset). Same origin convention as the merge queue
 * (src/dispatch/mergeGit.ts hasOrigin/fetch): no origin means local baseRef, an
 * origin that cannot be fetched fails loudly.
 */
function resolveRebaseTarget(repoRoot, baseRef) {
  try {
    git(['-C', repoRoot, 'remote', 'get-url', 'origin']);
  } catch {
    return baseRef;
  }
  try {
    git(['-C', repoRoot, 'fetch', 'origin', baseRef]);
  } catch (e) {
    fail(
      `fetch of origin ${baseRef} failed in ${repoRoot} -- refusing to merge onto a possibly stale local ` +
        `${baseRef}. Fix origin's reachability and retry.\n\n${e.stderr || e.message}`
    );
  }
  const remoteRef = `origin/${baseRef}`;
  if (isAncestorStrict(repoRoot, baseRef, remoteRef)) return remoteRef;
  if (isAncestorStrict(repoRoot, remoteRef, baseRef)) return baseRef;
  fail(
    `Local ${baseRef} and ${remoteRef} have diverged in ${repoRoot} -- each has commits the other lacks ` +
      `(git -C ${repoRoot} log ${baseRef}...${remoteRef}). Reconcile ${baseRef} with ${remoteRef} first; ` +
      'nothing was merged.'
  );
}

function main() {
  const beadId = process.argv[2];
  if (!beadId) fail('Usage: node bd-merge.js <bead-id>');

  const sessionId = ownerFromEnv();
  if (!sessionId) {
    fail('CLAUDE_CODE_SESSION_ID is not set -- cannot verify ownership. This should only happen outside a Claude Code session.');
  }

  // `bd show -C <cwd>` silently resolves against whatever database is
  // nearest cwd -- a repo with no Beads project of its own (e.g. ~/.claude,
  // when a Bead's work spans it and jastudy) falls back to a default,
  // unrelated database instead of erroring, so this must be invoked with cwd
  // inside the actual Beads-tracked repo, not inside a secondary git-only
  // one this Bead also touches.
  const cwd = process.cwd();
  let bead;
  try {
    bead = showBead(beadId, cwd);
  } catch (e) {
    fail(
      `Could not look up ${beadId}: ${e.message}\nIf ${cwd} isn't inside a Beads-tracked repo, ` +
        're-run this from wherever bd queries normally work in this session (e.g. the Bead\'s own ' +
        'primary-repo worktree) -- a repo with no Beads project of its own silently queries the ' +
        'wrong database instead of erroring here.'
    );
  }

  const owner = bead.metadata && bead.metadata.claude_session_id;
  if (owner !== sessionId) {
    fail(
      `This session does not own ${beadId} (claude_session_id=${owner || '(none)'}). Merging must be done ` +
        `by the owning session -- re-claim with node .claude/kit/hooks/bd-claim.js ${beadId} first if that ` +
        'is what you intend.'
    );
  }

  const entries = parseWorkspaceEntries(bead).filter((e) => e.repoRoot && e.worktreePath && e.branch);
  if (entries.length === 0) {
    fail(`${beadId} has no recorded implementation workspace (repo + worktree + branch) -- nothing to merge.`);
  }

  const merged = [];
  for (const entry of entries) {
    let repoRoot;
    try {
      repoRoot = getRepoRoot(entry.repoRoot);
    } catch (e) {
      fail(`${entry.repoRoot} is not a git repo (${e.message}) -- cannot merge ${beadId}'s work there.`);
    }

    const baseRef = resolveIntegrationBranch(repoRoot);
    if (!baseRef) {
      fail(`${repoRoot} has neither a master nor a main branch -- cannot determine its integration branch.`);
    }

    if (!isClean(entry.worktreePath)) {
      fail(`${beadId}'s worktree ${entry.worktreePath} has uncommitted changes -- commit or discard them before merging.`);
    }

    // bw-fxl: this sync commit advances baseRef, so it must land BEFORE the
    // rebase -- done after, the rebased branch no longer contains the new
    // commit and the --ff-only below fails with "main has diverged".
    if (!isCleanOfTrackedChanges(repoRoot)) {
      const synced = autoCommitLoneInteractionsExport(repoRoot, beadId);
      if (synced) {
        process.stdout.write(`Auto-committed a lone ${INTERACTIONS_EXPORT_PATH} diff in ${repoRoot} before merging.\n`);
      }
    }

    if (!isCleanOfTrackedChanges(repoRoot)) {
      fail(
        `${repoRoot}'s working tree has uncommitted changes (${trackedChangedPaths(repoRoot).join(', ')}) -- ` +
          `cannot switch it to ${baseRef} to merge ${beadId}'s work. Commit, stash, or discard them first.`
      );
    }

    const rebaseTarget = resolveRebaseTarget(repoRoot, baseRef);

    try {
      git(['-C', entry.worktreePath, 'rebase', rebaseTarget]);
    } catch (e) {
      try {
        git(['-C', entry.worktreePath, 'rebase', '--abort']);
      } catch {
        // best effort -- the failure below is what matters
      }
      fail(
        `Rebase of ${entry.branch} onto ${rebaseTarget} failed in ${entry.worktreePath} -- the rebase was aborted, ` +
          `leaving the worktree as it was. Resolve the conflict there directly ` +
          `(git -C ${entry.worktreePath} rebase ${rebaseTarget}), then retry.\n\n${e.stderr || e.message}`
      );
    }

    try {
      git(['-C', repoRoot, 'checkout', baseRef]);
      git(['-C', repoRoot, 'merge', '--ff-only', entry.branch]);
    } catch (e) {
      fail(
        `Fast-forward merge of ${entry.branch} into ${baseRef} failed in ${repoRoot} -- ${baseRef} has ` +
          `diverged since the rebase above; investigate before retrying.\n\n${e.stderr || e.message}`
      );
    }

    merged.push(`  ${entry.branch} -> ${baseRef} in ${repoRoot}`);
  }

  process.stdout.write(
    `Merged ${beadId}'s branch(es):\n${merged.join('\n')}\n\n` +
      "The worktree/branch will be retired automatically the next time bd-claim.js runs its sweep in each " +
      `repo. You may now \`bd close ${beadId}\`.\n`
  );
}

main();
