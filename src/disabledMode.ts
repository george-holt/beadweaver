/**
 * The VS Code half of "disable Beadweaver in this project" (bw-aztk, docs/design/disable.md): the two commands, and what the
 * extension is while a project is switched off. Nothing here touches the repo, git, or the bead store; the one thing written is the
 * user's own settings file under the Beadweaver home (`writeProjectDisabled`).
 */

import * as vscode from 'vscode';
import { beadweaverHome, projectName, writeProjectDisabled } from './settings/projectSettings';
import { DISABLE_CONFIRMATION, DISABLED_MESSAGE } from './settings/disabledGate';
import { registerLoggedCommand } from './views/verbLog';

export const DISABLE_COMMAND = 'beadweaver.disableProject';
export const ENABLE_COMMAND = 'beadweaver.enableProject';

const RELOAD_NOW = 'Reload now';
const RELOAD_LATER = 'Reload later';

function firstWorkspace(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

async function setDisabled(disabled: boolean): Promise<void> {
  const workspace = firstWorkspace();
  if (!workspace) {
    void vscode.window.showInformationMessage('Open a project folder first: Beadweaver is switched on or off per project.');
    return;
  }
  if (disabled) {
    const choice = await vscode.window.showWarningMessage(DISABLE_CONFIRMATION, { modal: true }, 'Switch off');
    if (choice !== 'Switch off') {
      return;
    }
  }
  writeProjectDisabled(beadweaverHome(), projectName(workspace), disabled);
  const done = disabled ? 'Beadweaver is switched off for this project.' : 'Beadweaver is switched on for this project, with the setup it had before.';
  const reload = await vscode.window.showInformationMessage(`${done} It takes effect when the window reloads.`, RELOAD_NOW, RELOAD_LATER);
  if (reload === RELOAD_NOW) {
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }
}

/** Registered in both states, so the user can always switch Beadweaver off or back on from the command palette. */
export function registerDisableCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    registerLoggedCommand(DISABLE_COMMAND, () => setDisabled(true)),
    registerLoggedCommand(ENABLE_COMMAND, () => setDisabled(false)),
  );
}

/**
 * What the extension is in a project that is switched off: it starts nothing. Every other contributed command answers with the
 * switched-off message (so a keybinding or palette entry is not "command not found"), and the context key `beadweaver.disabled`
 * lets the sidebar show a welcome with the switch-on link instead of empty views.
 */
export function activateDisabled(context: vscode.ExtensionContext): void {
  void vscode.commands.executeCommand('setContext', 'beadweaver.disabled', true);
  const contributed = (context.extension.packageJSON as { contributes?: { commands?: { command: string }[] } }).contributes?.commands ?? [];
  for (const { command } of contributed) {
    if (command === DISABLE_COMMAND || command === ENABLE_COMMAND) {
      continue;
    }
    context.subscriptions.push(
      registerLoggedCommand(command, async () => {
        const on = 'Switch Beadweaver on';
        if ((await vscode.window.showInformationMessage(DISABLED_MESSAGE, on)) === on) {
          await vscode.commands.executeCommand(ENABLE_COMMAND);
        }
      }),
    );
  }
}
