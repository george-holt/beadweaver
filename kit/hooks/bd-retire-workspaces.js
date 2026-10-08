#!/usr/bin/env node
'use strict';

/*
 * Manual entry point for the worktree/branch retirement sweep that
 * bd-claim.js also runs automatically before creating a new workspace (see
 * lib/git-workspace.js's retireWorkspaces and machineTranslate-evkv). Useful
 * for inspecting what the sweep would do, or running it, without claiming a
 * bead.
 *
 * Usage: node bd-retire-workspaces.js [--execute]
 * Dry-run by default; --execute actually removes eligible worktrees/branches.
 */

const { checkWorkspace } = require('./lib/bd-common');
const { retireWorkspaces } = require('./lib/git-workspace');

function main() {
  const execute = process.argv.includes('--execute');
  const cwd = process.cwd();
  const ws = checkWorkspace(cwd);
  if (ws !== 'workspace') {
    process.stderr.write(`No Beads workspace found at ${cwd} (bd where: ${ws}).\n`);
    process.exit(1);
  }

  const result = retireWorkspaces(cwd, { execute });

  if (!result.baseRef) {
    process.stdout.write('No master/main branch found -- nothing to retire against.\n');
    return;
  }

  for (const r of result.retired) {
    process.stdout.write(
      `${execute ? 'RETIRED' : 'WOULD RETIRE'}: ${r.beadId} (${r.branch}) -- ` +
        `ancestor of ${result.baseRef} (git -C ${result.repoRoot} merge-base --is-ancestor ${r.branch} ` +
        `${result.baseRef}), worktree clean, not the current worktree.\n`
    );
  }
  for (const s of result.skipped) {
    process.stdout.write(`SKIPPED: ${s.beadId} (${s.branch}) -- ${s.reason}\n`);
  }
  process.stdout.write(
    `\n${result.retired.length} ${execute ? 'retired' : 'eligible'}, ${result.skipped.length} skipped.\n`
  );
  if (!execute && result.retired.length > 0) {
    process.stdout.write('Dry run -- rerun with --execute to actually remove.\n');
  }
}

main();
