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

/** Runs `git <args>` for the folder and resolves its trimmed output; rejects on a non-zero exit. A test passes its own. */
export type GitRun = (args: string[]) => Promise<string>;

/** The real facts, from the folder and git's effective config. Local reads only, off the host thread; writes nothing. */
export async function readFolderFacts(repoRoot: string, run?: GitRun): Promise<FolderFacts> {
  const cwd = fs.existsSync(repoRoot) ? repoRoot : undefined;
  const git: GitRun = run ?? ((args) => runText('git', args, { cwd, timeoutMs: 10_000 }));
  const config = async (key: string): Promise<string | undefined> => {
    try {
      return (await git(['config', '--get', key])) || undefined;
    } catch {
      return undefined; // git exits 1 when the key is unset: that is an answer, not an error
    }
  };
  const [initDefaultBranch, userName, userEmail] = await Promise.all([config('init.defaultBranch'), config('user.name'), config('user.email')]);
  return { hasGit: fs.existsSync(path.join(repoRoot, '.git')), ...(initDefaultBranch ? { initDefaultBranch } : {}), ...(userName ? { userName } : {}), ...(userEmail ? { userEmail } : {}) };
}
