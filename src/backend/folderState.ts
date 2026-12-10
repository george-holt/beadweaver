import * as fs from 'fs';
import * as path from 'path';

/**
 * What the workspace folder is, for the sidebar's setup welcome (bw-feqw). No `vscode` import.
 *  - `ready`: a `.beads` store is there (git or not): nothing to set up.
 *  - `git-no-store`: a git repo (`.git` folder, or file in a worktree) with no store yet.
 *  - `empty-no-git`: nothing in the folder at all (or it does not exist yet).
 *  - `nonempty-no-git`: files but no git: setting that up is not supported yet (bw-kxcp).
 */
export type FolderState = 'empty-no-git' | 'git-no-store' | 'nonempty-no-git' | 'ready';

/** Classifies `dir` by looking at its top level only; never writes. */
export function classifyFolder(dir: string): FolderState {
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return 'empty-no-git';
  }
  if (entries.includes('.beads') && isDirectory(path.join(dir, '.beads'))) {
    return 'ready';
  }
  if (entries.includes('.git')) {
    return 'git-no-store';
  }
  return entries.length === 0 ? 'empty-no-git' : 'nonempty-no-git';
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
