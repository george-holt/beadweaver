/**
 * Install the shipped slash commands (`.claude/commands/<name>.md` inside the extension) into a
 * workspace, so a workspace that lacks them can run a launch (docs/design/command-names.md#installing-the-commands).
 * A differing existing file is the user's edit: it is only replaced when the caller names it in
 * `overwrite`. No `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';

export interface InstallPlan {
  missing: string[];
  same: string[];
  differs: string[];
}

export interface InstallResult {
  written: string[];
  skipped: string[];
}

const file = (dir: string, name: string) => path.join(dir, `${name}.md`);
const commandsDir = (root: string) => path.join(root, '.claude', 'commands');

/** Where each command stands in `workspace` relative to the shipped copy under `source` (the directory holding the `<name>.md` files). */
export function planInstall(source: string, workspace: string, names: string[]): InstallPlan {
  const plan: InstallPlan = { missing: [], same: [], differs: [] };
  for (const name of names) {
    const dest = file(commandsDir(workspace), name);
    if (!fs.existsSync(dest)) {
      plan.missing.push(name);
    } else if (fs.readFileSync(dest, 'utf8') === fs.readFileSync(file(source, name), 'utf8')) {
      plan.same.push(name);
    } else {
      plan.differs.push(name);
    }
  }
  return plan;
}

/** Copy missing commands, plus differing ones named in `overwrite`; other differing files are reported as skipped. */
export function installCommands(source: string, workspace: string, names: string[], overwrite: ReadonlySet<string>): InstallResult {
  const plan = planInstall(source, workspace, names);
  const result: InstallResult = { written: [], skipped: [] };
  fs.mkdirSync(commandsDir(workspace), { recursive: true });
  for (const name of [...plan.missing, ...plan.differs]) {
    if (plan.differs.includes(name) && !overwrite.has(name)) {
      result.skipped.push(name);
      continue;
    }
    fs.copyFileSync(file(source, name), file(commandsDir(workspace), name));
    result.written.push(name);
  }
  return result;
}
