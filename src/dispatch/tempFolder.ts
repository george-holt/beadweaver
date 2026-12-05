/**
 * The one temp folder Beadweaver uses (bw-xwpv, docs/testing.md "Where temp goes"). The setting
 * `beadweaver.tempFolder` is copied into `BW_TEMP_DIR` in the extension host's environment (extension.ts), so the
 * folder reaches the verify and merge code here, and every process the host starts (verify commands, agent sessions,
 * the tests they run: scripts/test-env.js and kit/test/run-all.js read the same variable). Unset: `os.tmpdir()`, as before.
 */
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

export const TEMP_ENV = 'BW_TEMP_DIR';

/** The folder temporary checkouts go in: the named one, else the OS temp folder. Not checked: see `ensureTempRoot`. */
export function tempRoot(env: NodeJS.ProcessEnv = process.env): string {
  const named = env[TEMP_ENV]?.trim();
  return named ? path.resolve(named) : os.tmpdir();
}

/** The folder was named but cannot be used. The message is for the user, in plain words. */
export class TempFolderError extends Error {
  constructor(readonly folder: string, why: string) {
    super(`The temp folder ${folder} ${why}. Fix or clear the "Temp folder" setting (beadweaver.tempFolder); nothing was started.`);
    this.name = 'TempFolderError';
  }
}

/** `tempRoot`, after checking that a named folder exists and can be written. The default folder is not checked. */
export async function ensureTempRoot(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const root = tempRoot(env);
  if (!env[TEMP_ENV]?.trim()) {
    return root;
  }
  let stat;
  try {
    stat = await fs.stat(root);
  } catch {
    throw new TempFolderError(root, 'does not exist');
  }
  if (!stat.isDirectory()) {
    throw new TempFolderError(root, 'is not a folder');
  }
  try {
    const probe = await fs.mkdtemp(path.join(root, 'bw-probe-'));
    await fs.rmdir(probe);
  } catch {
    throw new TempFolderError(root, 'cannot be written to');
  }
  return root;
}
