import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { isStealth } from '../backend/stealth';
import { projectName, writeProjectValue } from '../settings/projectSettings';

/** What choosing a repository touches, so the choice is testable without a host. */
export interface RepositoryPorts {
  /** The first workspace folder: where the setting is saved. */
  workspaceFolder: string | undefined;
  /** Ask for a folder; undefined when cancelled. */
  pickFolder(defaultPath: string | undefined): Promise<string | undefined>;
  exists(candidate: string): boolean;
  /** Save the `.beads` folder to `beadweaver.repository.path` for the workspace folder. */
  save(value: string): Promise<void>;
  warn(message: string): void;
}

/** Ask for a `.beads` folder (or a project directory holding one) and save it; returns what was saved. */
export async function chooseRepository(ports: RepositoryPorts): Promise<string | undefined> {
  if (!ports.workspaceFolder) {
    ports.warn('Open a folder first: the repository is saved for the workspace folder.');
    return undefined;
  }
  const picked = await ports.pickFolder(ports.workspaceFolder);
  if (!picked) {
    return undefined;
  }
  const beads = path.basename(picked) === '.beads' ? picked : path.join(picked, '.beads');
  if (!ports.exists(beads)) {
    ports.warn(`No .beads folder in ${picked}. Pick a project directory that holds one, or the .beads folder itself.`);
    return undefined;
  }
  await ports.save(beads);
  return beads;
}

/** `beadweaver.selectRepository`, against the real window and settings. */
export async function selectRepository(
  window: typeof vscode.window,
  workspace: typeof vscode.workspace,
  /** Stealth (bw-dfsv.3): the choice is kept under `home`, never in the repo's `.vscode/settings.json`; `onSaved` rebinds, since no setting changes. */
  stealth?: { home: string; onSaved: () => void },
): Promise<string | undefined> {
  const folder = workspace.workspaceFolders?.[0];
  const inStealth = stealth !== undefined && folder !== undefined && isStealth(stealth.home, folder.uri.fsPath);
  return chooseRepository({
    workspaceFolder: folder?.uri.fsPath,
    pickFolder: async (defaultPath) => {
      const uris = await window.showOpenDialog({
        canSelectFolders: true,
        canSelectFiles: false,
        canSelectMany: false,
        openLabel: 'Use this Beads repository',
        title: 'Select the project directory (or .beads folder) Beadweaver should read',
        defaultUri: defaultPath ? vscode.Uri.file(defaultPath) : undefined,
      });
      return uris?.[0]?.fsPath;
    },
    exists: (candidate) => fs.existsSync(candidate),
    save: async (value) => {
      if (inStealth) {
        writeProjectValue(stealth.home, projectName(folder!.uri.fsPath), 'repositoryPath', value);
        stealth.onSaved();
        return;
      }
      await workspace.getConfiguration('beadweaver', folder!.uri).update('repository.path', value, vscode.ConfigurationTarget.WorkspaceFolder);
    },
    warn: (m) => void window.showWarningMessage(m),
  });
}
