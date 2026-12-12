import * as fs from 'fs';
import * as path from 'path';
import { SCRIPT_PATH } from './permissions';

/**
 * A version-independent home for the handoff and phase scripts (bw-czub). The extension lives in
 * `george-holt.beadweaver-<version>/`, and VS Code deletes the old directory on an update, so a path into it handed to a
 * session at launch is dead by the time a long-lived session reaches its handoff. The scripts are mirrored on activate into
 * `<dest>/`, which keeps the same relative layout they `require` (`scripts/dispatch/`, `kit/hooks/lib/`, `kit/scripts/`), at
 * a path that does not contain the version. `activate` refreshes it (`refreshStagedScripts`, so a Reload Window after an update
 * is enough) and every launch refreshes it again (`resolveHandoffScript`); it is always the newest extension's copy.
 * No `vscode` import.
 */
export const MIRRORED_DIRS = ['scripts/dispatch', 'kit/hooks/lib', 'kit/scripts'] as const;
const HANDOFF = 'scripts/dispatch/handoff.js';

/** Copies one file only when its content differs, so a running session never reads a half-rewritten identical file. */
function copyIfChanged(from: string, to: string): void {
  const next = fs.readFileSync(from);
  try {
    if (fs.readFileSync(to).equals(next)) {
      return;
    }
  } catch {
    // Not there yet.
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const tmp = `${to}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, next);
  fs.renameSync(tmp, to); // atomic replace: a session starting node mid-update gets the old file or the new one, never half
}

/**
 * Mirrors the shipped scripts from `extensionRoot` into `dest` and returns the forward-slashed path of the mirrored
 * `handoff.js`; undefined when the extension ships none, the copy fails, or the result is not shell-inert (`SCRIPT_PATH`).
 * Never throws: the caller falls back to the extension's own path.
 */
export function mirrorDispatchScripts(extensionRoot: string, dest: string): string | undefined {
  try {
    if (!fs.existsSync(path.join(extensionRoot, HANDOFF))) {
      return undefined;
    }
    for (const dir of MIRRORED_DIRS) {
      const src = path.join(extensionRoot, dir);
      if (!fs.existsSync(src)) {
        continue;
      }
      for (const name of fs.readdirSync(src)) {
        if (name.endsWith('.js') && fs.statSync(path.join(src, name)).isFile()) {
          copyIfChanged(path.join(src, name), path.join(dest, dir, name));
        }
      }
    }
    const mirrored = path.join(dest, HANDOFF).split(path.sep).join('/');
    return fs.existsSync(mirrored) && SCRIPT_PATH.test(mirrored) ? mirrored : undefined;
  } catch {
    return undefined;
  }
}

/** The folder under the extension's global storage that holds the staged copy. */
export function stagedScriptsDir(globalStoragePath: string): string {
  return path.join(globalStoragePath, 'dispatch-scripts');
}

/** Called from `activate` (bw-cjus), so a Reload Window after an update refreshes the copy before any session launches. */
export function refreshStagedScripts(extensionRoot: string, globalStoragePath: string): string | undefined {
  return mirrorDispatchScripts(extensionRoot, stagedScriptsDir(globalStoragePath));
}

/** The path a launch passes as $1: the stable mirror when it could be staged, else the extension's own copy if shell-inert. */
export function resolveHandoffScript(extensionRoot: string, dest: string): string | undefined {
  const mirrored = mirrorDispatchScripts(extensionRoot, dest);
  if (mirrored !== undefined) {
    return mirrored;
  }
  const own = path.join(extensionRoot, HANDOFF);
  const forward = own.split(path.sep).join('/');
  return fs.existsSync(own) && SCRIPT_PATH.test(forward) ? forward : undefined;
}

/** What a refused launch tells the human (named, with the recovery), shared by the extension and its tests. */
export const HANDOFF_MISSING_MESSAGE =
  'the handoff script could not be found, so a session launched now could not write its handoff. Reload the window (Developer: Reload Window) so the extension stages it again, or reinstall the extension, then launch again; the bead was not claimed';
