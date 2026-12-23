/** Launch flags that keep a dispatched session off the user's own Claude config (docs/design/clean-install.md section 4). No `vscode` import. */

import type { BoundarySettings } from './boundary';

/**
 * The generated `--settings` file: exclude the user's `~/.claude/CLAUDE.md`, which `--setting-sources project,local`
 * alone still loads (V5). Only the absolute forward-slash form matched; `~/...` and backslashes did not.
 * `userSettingsText` is the user's own `<config dir>/settings.json`: its `tui` (the renderer, e.g. `fullscreen`) is
 * carried over, since `--setting-sources project,local` drops it and it changes only how the session draws (bw-rxvd).
 * Nothing else from that file is read; an unreadable file or an odd value carries nothing.
 */
export function isolationSettingsJson(homedir: string, userSettingsText?: string, boundary?: BoundarySettings): string {
  const home = homedir.replace(/\\/g, '/').replace(/\/+$/, '');
  const tui = userTui(userSettingsText);
  return JSON.stringify({ claudeMdExcludes: [`${home}/.claude/CLAUDE.md`], ...(tui === undefined ? {} : { tui }), ...boundary }, null, 2);
}

function userTui(text: string | undefined): string | undefined {
  try {
    const tui = (JSON.parse(text ?? '') as { tui?: unknown } | null)?.tui;
    return typeof tui === 'string' && /^[a-z][a-z-]*$/.test(tui) ? tui : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `--setting-sources project,local` drops user hooks, commands, agents and allow rules (V2, V6); `--settings` adds the
 * generated exclude file. Both are non-variadic, so they also end the variadic `--disallowedTools` list before the prompt.
 */
export function isolationFlags(settingsFile: string): string {
  if (/["\s=]/.test(settingsFile)) {
    throw new Error(`The isolation settings path is not usable on a command line: ${settingsFile}`);
  }
  return `--setting-sources "project,local" --settings "${settingsFile}"`;
}
