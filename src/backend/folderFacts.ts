import * as fs from 'fs';
import * as path from 'path';
import { runText } from './gitAsync';

/** What the setup page (bw-dmyj) needs to know about the folder before it can be set up. Read once per open; injected in a test. */
export interface FolderFacts {
  /** Whether the folder is itself a git repository (has its own `.git`). */
  hasGit: boolean;
  /** git's `init.defaultBranch`, when set. */
  initDefaultBranch?: string;
  /** The effective `user.name` and `user.email` (any scope), when set. */
  userName?: string;
  userEmail?: string;
}

/** The real facts, from the folder and git's effective config. Local reads only, off the host thread; writes nothing. */
export async function readFolderFacts(repoRoot: string): Promise<FolderFacts> {
  const cwd = fs.existsSync(repoRoot) ? repoRoot : undefined;
  const config = async (key: string): Promise<string | undefined> => {
    try {
      return (await runText('git', ['config', '--get', key], { cwd, timeoutMs: 10_000 })) || undefined;
    } catch {
      return undefined; // git exits 1 when the key is unset: that is an answer, not an error
    }
  };
  const [initDefaultBranch, userName, userEmail] = await Promise.all([config('init.defaultBranch'), config('user.name'), config('user.email')]);
  return { hasGit: fs.existsSync(path.join(repoRoot, '.git')), ...(initDefaultBranch ? { initDefaultBranch } : {}), ...(userName ? { userName } : {}), ...(userEmail ? { userEmail } : {}) };
}
