/**
 * Beadweaver: Open Project Settings (bw-unfy.4): opens this project's `~/.beadweaver/projects/<name>.json`,
 * creating it (an empty object, so the schema in schemas/ offers every key) when it does not exist yet.
 * Pure of `vscode`: the caller passes the opener.
 */

import * as fs from 'fs';
import * as path from 'path';
import { projectName, projectSettingsPath, writeSettingsFile } from './projectSettings';

export interface OpenProjectSettingsDeps {
  /** `beadweaverHome()`, or a fixture directory. */
  home: string;
  /** The open workspace folder's path; none means there is no project to open settings for. */
  workspace: string | undefined;
  open(file: string): PromiseLike<unknown>;
}

/** Creates (if absent) and opens the project's settings file; returns its path, or undefined with no workspace. */
export async function openProjectSettings(deps: OpenProjectSettingsDeps): Promise<string | undefined> {
  if (!deps.workspace) {
    return undefined;
  }
  const file = projectSettingsPath(deps.home, projectName(deps.workspace));
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeSettingsFile(file, '{}\n', 'wx');
  }
  await deps.open(file);
  return file;
}
