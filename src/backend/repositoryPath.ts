import * as path from 'path';

/**
 * The directory bd runs in for `beadweaver.repository.path` (docs/design/architecture.md). The setting
 * names a `.beads` folder, absolute or relative to the workspace folder; bd is run in the directory that
 * holds it. Unset or blank is the workspace folder itself; a path that is not a `.beads` folder is taken
 * to be the project directory, so pointing at either works.
 */
export function resolveBeadsRoot(configured: string | undefined, workspaceFolder: string): string {
  const value = configured?.trim();
  if (!value) {
    return workspaceFolder;
  }
  const resolved = path.resolve(workspaceFolder, value);
  return path.basename(resolved) === '.beads' ? path.dirname(resolved) : resolved;
}
