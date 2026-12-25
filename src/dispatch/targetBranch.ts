/**
 * Setting the repo's target branch from the UI (bw-rjqy): the setup page's field and the Set Target Branch command both
 * go through `setTargetBranch`, which refuses a branch that does not exist (locally or on origin) before anything is
 * written, so a typo is caught where it is made and not at the next launch. Reading is `recordedTarget` in mainBranch.ts.
 * Every git call is async (bw-ntkg): both run in the extension host.
 */

import { gitText } from '../backend/gitAsync';
import { projectName, writeProjectTargetBranch } from '../settings/projectSettings';
import { defaultBranchOfAsync, forgetMainRefs } from './mainBranch';

async function git(repo: string, args: string[]): Promise<string | undefined> {
  return gitText(repo, args).catch(() => undefined);
}

/** The repo's local branches. Local git only. (The setup page reads its list through setupGit.ts, bw-whwv.) */
export async function localBranches(repo: string): Promise<string[]> {
  return ((await git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])) ?? '').split(/\r?\n/).filter((b) => b !== '');
}

/** Local branches, then origin's (without the `origin/` prefix and `HEAD`), each name once: what a target can be. Local git only. */
export async function landingBranches(repo: string): Promise<string[]> {
  const names = async (ref: string, strip: string): Promise<string[]> =>
    ((await git(repo, ['for-each-ref', '--format=%(refname)', ref])) ?? '')
      .split(/\r?\n/)
      .filter((r) => r.startsWith(strip) && r !== `${strip}HEAD`)
      .map((r) => r.slice(strip.length));
  const [local, remote] = await Promise.all([names('refs/heads', 'refs/heads/'), names('refs/remotes/origin', 'refs/remotes/origin/')]);
  return [...new Set([...local, ...remote])];
}

export interface TargetResult {
  ok: boolean;
  message: string;
}

/**
 * Records `branch` as the repo's target, or clears the setting when it is blank (beads land on the default branch again).
 * Refuses, writing nothing, a name git rejects or one that exists neither locally nor on origin.
 */
export async function setTargetBranch(home: string, repoRoot: string, branch: string | undefined): Promise<TargetResult> {
  const name = branch?.trim() ?? '';
  const def = await defaultBranchOfAsync(repoRoot);
  if (name === '') {
    writeProjectTargetBranch(home, projectName(repoRoot), undefined);
    forgetMainRefs();
    return { ok: true, message: `Beads land on the default branch${def ? ` (${def})` : ''}.` };
  }
  if ((await git(repoRoot, ['check-ref-format', '--branch', name])) === undefined) {
    return { ok: false, message: `"${name}" is not a valid branch name.` };
  }
  if (!(await landingBranches(repoRoot)).includes(name)) {
    return { ok: false, message: `The branch "${name}" does not exist locally or on origin. Create or fetch it first; nothing was saved.` };
  }
  writeProjectTargetBranch(home, projectName(repoRoot), name);
  forgetMainRefs();
  return { ok: true, message: name === def ? `Beads land on ${name}, the default branch.` : `Beads land on ${name} instead of the default branch${def ? ` (${def})` : ''}.` };
}
