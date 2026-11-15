import { execFile } from 'child_process';
import { resolveMainRef } from './mainBranch';

/**
 * `git diff <the repo's main branch>...<branch>` as text. A branch name that could be read as an option is refused.
 * Lives here, not in views: a view never spawns a process (bw-whek, docs/design/architecture.md Rules).
 */
export function gitBranchDiff(cwd: string): (branch: string) => Promise<string | undefined> {
  return (branch) =>
    new Promise((resolve) => {
      if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch)) {
        return resolve(undefined);
      }
      execFile('git', ['diff', `${resolveMainRef(cwd)}...${branch}`, '--'], { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout) => resolve(err ? undefined : stdout));
    });
}
