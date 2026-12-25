import { execFile } from 'child_process';
import { resolveMainRefAsync } from './mainBranch';

/**
 * `git diff <the repo's main branch>...<branch>` as text. A branch name that could be read as an option is refused.
 * Lives here, not in views: a view never spawns a process (bw-whek, docs/design/architecture.md Rules).
 */
export function gitBranchDiff(cwd: string): (branch: string) => Promise<string | undefined> {
  return async (branch) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch)) {
      return undefined;
    }
    const main = await resolveMainRefAsync(cwd);
    return new Promise((resolve) => {
      execFile('git', ['diff', `${main}...${branch}`, '--'], { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout) => resolve(err ? undefined : stdout));
    });
  };
}
