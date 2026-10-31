/**
 * Demo evidence for `[review]` acceptance criteria (docs/design/conventions.md#handoff-metadata):
 * a user-facing bead's own session leaves `docs/demos/<id>/` on its branch (a recording or
 * screenshots, built with the existing recorder under scripts/demo/). This finds that media so a
 * viewer (the decision screen, bw-jmqz.5) never has to wait on the recorder to show something.
 * No `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';

const MEDIA_EXTENSIONS = new Set(['.mp4', '.png', '.gif']);

/** Whether `name` is a media file a demo folder is searched for (bw-axzc.2: the main-ref reader filters with it too). */
export function isDemoMedia(name: string): boolean {
  return MEDIA_EXTENSIONS.has(path.extname(name).toLowerCase());
}

/**
 * Media files (mp4, png, gif) under `docs/demos/<id>/` in `worktree`, found recursively (a demo
 * commonly nests its screenshots under a `screenshots/` or `frames/` subdirectory) and returned as
 * paths relative to that directory, forward-slashed and sorted. Empty when the directory does not
 * exist -- a bead with no demo evidence, not an error.
 */
export function demoMediaOf(worktree: string, id: string): string[] {
  const dir = path.join(worktree, 'docs', 'demos', id);
  const found: string[] = [];
  collectMedia(dir, '', found);
  return found.sort();
}

function collectMedia(dir: string, relPrefix: string, found: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // no such directory: no demo evidence
  }
  for (const entry of entries) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      collectMedia(path.join(dir, entry.name), rel, found);
    } else if (entry.isFile() && MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      found.push(rel);
    }
  }
}
