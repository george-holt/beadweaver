/**
 * Setting the repo's target branch from the UI (bw-rjqy): the setup page's field and the Set Target Branch command both
 * go through `setTargetBranch`, which refuses a branch that does not exist (locally or on origin) before anything is
 * written, so a typo is caught where it is made and not at the next launch. Reading is `recordedTarget` in mainBranch.ts.
 */

import { spawnSync } from 'child_process';
import { projectName, writeProjectTargetBranch } from '../settings/projectSettings';
import { defaultBranchOf, forgetMainRefs } from './mainBranch';

function git(repo: string, args: string[]): string | undefined {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  return r.status === 0 && !r.error ? r.stdout.trim() : undefined;
}

/** The repo's local branches. Local git only, synchronous. (The setup page reads its list through setupGit.ts, bw-whwv.) */
export function localBranches(repo: string): string[] {
  return (git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']) ?? '').split(/\r?\n/).filter((b) => b !== '');
}

/** Local branches, then origin's (without the `origin/` prefix and `HEAD`), each name once: what a target can be. Local git only. */
export function landingBranches(repo: string): string[] {
  const names = (ref: string, strip: string): string[] =>
    (git(repo, ['for-each-ref', '--format=%(refname)', ref]) ?? '')
      .split(/\r?\n/)
      .filter((r) => r.startsWith(strip) && r !== `${strip}HEAD`)
      .map((r) => r.slice(strip.length));
  return [...new Set([...names('refs/heads', 'refs/heads/'), ...names('refs/remotes/origin', 'refs/remotes/origin/')])];
}

export interface TargetResult {
  ok: boolean;
  message: string;
}

/**
 * Records `branch` as the repo's target, or clears the setting when it is blank (beads land on the default branch again).
 * Refuses, writing nothing, a name git rejects or one that exists neither locally nor on origin.
 */
export function setTargetBranch(home: string, repoRoot: string, branch: string | undefined): TargetResult {
  const name = branch?.trim() ?? '';
  const def = defaultBranchOf(repoRoot);
  if (name === '') {
    writeProjectTargetBranch(home, projectName(repoRoot), undefined);
    forgetMainRefs();
    return { ok: true, message: `Beads land on the default branch${def ? ` (${def})` : ''}.` };
  }
  if (git(repoRoot, ['check-ref-format', '--branch', name]) === undefined) {
    return { ok: false, message: `"${name}" is not a valid branch name.` };
  }
  if (!landingBranches(repoRoot).includes(name)) {
    return { ok: false, message: `The branch "${name}" does not exist locally or on origin. Create or fetch it first; nothing was saved.` };
  }
  writeProjectTargetBranch(home, projectName(repoRoot), name);
  forgetMainRefs();
  return { ok: true, message: name === def ? `Beads land on ${name}, the default branch.` : `Beads land on ${name} instead of the default branch${def ? ` (${def})` : ''}.` };
}
