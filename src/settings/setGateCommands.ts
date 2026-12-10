/**
 * The one writer behind "Set up verification" (bw-thax.3, docs/design/launch-prerequisites.md): the setup session agrees the
 * project's build and test commands with the user, then writes them here, and nowhere else. No `vscode` import: the shipped
 * script `scripts/set-gate-commands.js` runs it under plain node.
 */

import { INERT } from '../dispatch/permissions';
import { beadweaverHome, projectName, projectSettingsPath, readProjectSettings, writeProjectGateCommands } from './projectSettings';

export type SetGateCommandsResult = { ok: true; commands: string[]; file: string } | { ok: false; error: string };

/**
 * Writes `commands` as the project's `gateCommands` in `home`, then reads them back through `readProjectSettings`. An empty list is
 * refused (an empty list is the very state this repairs), and so is any command the permission layer's inert filter would refuse:
 * such a command could never run unasked in a session, so it must not be agreed as a gate.
 */
export function setGateCommands(home: string, name: string, commands: readonly string[]): SetGateCommandsResult {
  const list = commands.map((c) => c.trim());
  if (list.length === 0 || list.some((c) => c === '')) {
    return { ok: false, error: 'give at least one command, none of them blank' };
  }
  const refused = list.filter((c) => !INERT.test(c) || c.startsWith('-'));
  if (refused.length > 0) {
    return { ok: false, error: `refused (only letters, digits, spaces and . _ : / = @ + - are allowed, and no leading -): ${refused.join(' | ')}` };
  }
  writeProjectGateCommands(home, name, list);
  const back = readProjectSettings(home, name).gateCommands;
  if (back.length !== list.length || back.some((c, i) => c !== list[i])) {
    return { ok: false, error: `wrote ${projectSettingsPath(home, name)} but read back ${JSON.stringify(back)}` };
  }
  return { ok: true, commands: back, file: projectSettingsPath(home, name) };
}

/**
 * `set-gate-commands [<repo>] -- <cmd>...`: the repo is the main checkout, by default the current directory, which is where the setup
 * session runs (its project key names the file under `BEADWEAVER_HOME`, else `~/.beadweaver`); each command after `--` is one
 * argument, quoted by the caller as one string.
 */
export function runSetGateCommands(argv: readonly string[], home: string = beadweaverHome(), cwd: string = process.cwd()): { exitCode: number; stdout: string } {
  const sep = argv.indexOf('--');
  if (sep < 0 || sep > 1) {
    return { exitCode: 2, stdout: 'usage: set-gate-commands [<repo>] -- <command>...  (one argument per command, e.g. "npm test")\n' };
  }
  const repo = sep === 1 ? argv[0] : cwd;
  const r = setGateCommands(home, projectName(repo), argv.slice(sep + 1));
  return r.ok ? { exitCode: 0, stdout: `gateCommands in ${r.file}, read back:\n${r.commands.map((c) => `  ${c}`).join('\n')}\n` } : { exitCode: 1, stdout: `not written: ${r.error}\n` };
}
