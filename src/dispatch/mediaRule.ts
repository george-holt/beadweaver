/**
 * The media rule check (bw-vbsy.4, docs/design/public-history.md): verify fails a bead branch that adds an image, audio or
 * video file outside the allowed folders and sends it back to its session, naming each file and the rule. Without it,
 * demo screenshots return to the history one bead at a time. Modelled on the Stealth leak check (stealthLeaks.ts), but
 * it runs in every repo. The list is scripts/media-rule.js, the one `public-history.js` also removes by.
 * No `vscode` import; the git side is `VerifyWorkspace` (verifyWorkspace.ts).
 */

import type { CheckResult, VerifyWorkspace } from './verify';

const rule = require('../../scripts/media-rule.js') as {
  ALLOWED_MEDIA_DIRS: readonly string[];
  misplacedMedia(paths: readonly string[], extraDirs?: readonly string[]): string[];
};

/** The added media files outside the allowed folders (the built-in list plus the project's `mediaFolders`), in diff order. */
export function findMisplacedMedia(files: readonly { path: string; status: 'added' | 'modified' | 'deleted' }[], extraDirs: readonly string[] = []): string[] {
  return rule.misplacedMedia(files.filter((f) => f.status === 'added').map((f) => f.path), extraDirs);
}

/** What to tell the session: the rule, where the evidence goes instead. */
function advice(extraDirs: readonly string[]): string {
  const dirs = [...rule.ALLOWED_MEDIA_DIRS, ...extraDirs].join(', ');
  return `only images a page displays, files a test reads and the film sources are committed (allowed folders: ${dirs}, and fixtures/ folders); remove them from the branch (git rm --cached, then commit) and keep demo output in .beads/bw-media/<bead-id>/ (node scripts/demo/media-dir.js <bead-id>)`;
}

/** The check `checkBead` runs on every bead, after the rebase. `ws.mediaFolders` (the project setting) extends the allowed list. */
export async function checkMedia(ws: VerifyWorkspace): Promise<CheckResult> {
  const extra = ws.mediaFolders?.() ?? [];
  const bad = findMisplacedMedia(await ws.changedFiles(), extra);
  return bad.length === 0
    ? { name: 'media', ok: true, detail: 'no image, audio or video file added outside the allowed folders' }
    : { name: 'media', ok: false, detail: `the media rule: ${bad.length === 1 ? 'this file is' : 'these files are'} added outside the allowed folders: ${bad.join(', ')}; ${advice(extra)}` };
}
