/**
 * The extension-shipped Claude Code plugin (bw-jhhv.1, docs/design/clean-install.md "Plugin-dir
 * delivery"): `plugin/` is built from `kit/` at compile time (`scripts/kit/build-plugin.js`) and
 * carved into the VSIX like `scripts/dispatch/handoff.js`. No `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';

export const PLUGIN_MISSING_MESSAGE =
  "the extension's plugin folder could not be found (this window still runs a version of Beadweaver whose install folder was removed by an update), so a session launched now would not know its command. Reload the window (Developer: Reload Window), then launch again; the bead was not claimed";

/**
 * Why a launch must be refused for want of the plugin (bw-jqva): in Stealth the session command exists only in the
 * plugin (`beadweaver-kit:bw-dispatch-stealth`; nothing is installed into the repo), so without `--plugin-dir` Claude
 * Code starts with "Unknown command". Elsewhere (a dev checkout has no `plugin/`) the launch is left alone.
 */
export function pluginMissingBlocker(stealth: boolean, pluginDir: string | undefined): string | undefined {
  return stealth && pluginDir === undefined ? PLUGIN_MISSING_MESSAGE : undefined;
}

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
