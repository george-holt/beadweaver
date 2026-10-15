/**
 * The extension-shipped Claude Code plugin (bw-jhhv.1, docs/design/clean-install.md "Plugin-dir
 * delivery"): `plugin/` is built from `kit/` at compile time (`scripts/kit/build-plugin.js`) and
 * carved into the VSIX like `scripts/dispatch/handoff.js`. No `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';

/**
 * `plugin/` next to `extensionRoot` (the running extension's own install directory, `context.extensionUri.fsPath`),
 * forward-slashed for a command line; undefined if not packaged (a dev checkout that has not run the plugin build).
 * Takes only the extension's own root -- never a workspace or bead-worktree path -- so an edit to a bead's own
 * worktree's `kit/` can never change what a dispatched session loads: that session's `--plugin-dir` always names
 * this fixed, pinned directory, not anything under the repo being worked on.
 */
export function shippedPluginDir(extensionRoot: string): string | undefined {
  const p = path.join(extensionRoot, 'plugin');
  return fs.existsSync(p) ? p.split(path.sep).join('/') : undefined;
}
