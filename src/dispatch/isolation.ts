/** Launch flags that keep a dispatched session off the user's own Claude config (docs/design/clean-install.md section 4). No `vscode` import. */

/**
 * The generated `--settings` file: exclude the user's `~/.claude/CLAUDE.md`, which `--setting-sources project,local`
 * alone still loads (V5). Only the absolute forward-slash form matched; `~/...` and backslashes did not.
 */
export function isolationSettingsJson(homedir: string): string {
  const home = homedir.replace(/\\/g, '/').replace(/\/+$/, '');
  return JSON.stringify({ claudeMdExcludes: [`${home}/.claude/CLAUDE.md`] }, null, 2);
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
