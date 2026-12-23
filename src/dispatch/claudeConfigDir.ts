/**
 * Claude Code's config directory (docs/design/clean-install.md): `CLAUDE_CONFIG_DIR` when set, else `~/.claude`.
 * The one resolver every reader of Claude Code's own files uses (session files, transcripts, the command-shadow
 * check), so a user who moved it keeps liveness and shadow detection (bw-ddda). No `vscode` import.
 */

import * as os from 'os';
import * as path from 'path';

export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const set = env.CLAUDE_CONFIG_DIR;
  return set && set !== '' ? set : path.join(home, '.claude');
}

let confined: string | undefined;

/** The config folder confined sessions use beside the user's own (bw-dhns.6, Windows); set once by the extension. */
export function useConfinedConfigDir(dir: string | undefined): void {
  confined = dir;
}

/** Where else to look when `configDir` is the user's own; undefined for any other folder, or with no confined one. */
export function confinedBeside(configDir: string): string | undefined {
  return confined !== undefined && configDir === claudeConfigDir() ? confined : undefined;
}

/** `<config dir>/sessions`, one `<pid>.json` per running session (docs/design/dispatch-views.md §4.6). */
export function claudeSessionsDir(configDir: string = claudeConfigDir()): string {
  return path.join(configDir, 'sessions');
}
