import * as path from 'path';
import { projectName } from '../settings/projectSettings';

/**
 * The directory bd runs in for `beadweaver.repository.path` (docs/design/architecture.md). The setting
 * names a `.beads` folder, absolute or relative to the workspace folder; bd is run in the directory that
 * holds it. Unset or blank is the workspace folder itself; a path that is not a `.beads` folder is taken
 * to be the project directory, so pointing at either works.
 */
/**
 * Where a Stealth repo's bead store lives when the user chose the home folder (bw-dfsv.2): the `.beads` folder under
 * `<home>/stores/<project>/`. bd 1.3.1 opens it when `BEADS_DIR` names it (verified, docs/design/stealth.md), from the
 * checkout, from a bead worktree or from anywhere else. `<project>` is the main checkout's project key
 * (`<folder name>-<code>`, bw-egej.5), the same key the project settings folder uses, so two clones in folders of the
 * same name keep separate stores.
 */
export function outsideBeadsDir(home: string, repoRoot: string): string {
  return path.join(home, 'stores', projectName(repoRoot), '.beads');
}

export function resolveBeadsRoot(configured: string | undefined, workspaceFolder: string): string {
  const value = configured?.trim();
  if (!value) {
    return workspaceFolder;
  }
  const resolved = path.resolve(workspaceFolder, value);
  return path.basename(resolved) === '.beads' ? path.dirname(resolved) : resolved;
}
