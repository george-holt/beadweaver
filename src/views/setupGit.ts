/**
 * What the setup page reads from git, off the host thread (bw-whwv). The page opens at once with what needs no git and these
 * arrive afterwards, so Choose Setup... never waits on a process. Every read goes through gitAsync (`runText`, `beadsTrackedAsync`,
 * `readFolderFacts`); setupGit.test.ts and noSyncProcess.test.ts keep a synchronous call out. No `vscode` import.
 */

import { beadsTrackedAsync } from '../backend/stealth';
import { gitText } from '../backend/gitAsync';
import { readFolderFacts, type FolderFacts } from '../backend/folderFacts';
import { pickMainBranch } from '../backend/mainBranch';

/** The git-derived parts of the setup model: tracked beads, the default branch, the local branches, and what the folder has. */
export interface SetupGitDetails {
  tracked: boolean;
  defaultBranch?: string;
  branches: string[];
  folder: FolderFacts;
}

const HEADS = 'refs/heads/';
const ORIGIN = 'refs/remotes/origin/';

/**
 * Reads the details with a handful of async git calls: `ls-files` for tracked beads, one `for-each-ref` over refs/heads and
 * refs/remotes/origin for the branch list and the ref check, one `symbolic-ref` for origin/HEAD, and the `config` reads of
 * {@link readFolderFacts}. The default branch is the pure {@link pickMainBranch} over those refs, so no resolver runs git again.
 * Never rejects: a failed read is an answer (not tracked, no branches, no origin/HEAD).
 */
export async function readSetupGitDetails(repoRoot: string): Promise<SetupGitDetails> {
  const [tracked, refs, originHead, folder] = await Promise.all([
    beadsTrackedAsync(repoRoot),
    gitText(repoRoot, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin']).catch(() => ''),
    gitText(repoRoot, ['symbolic-ref', '--quiet', `${ORIGIN}HEAD`]).catch(() => ''),
    readFolderFacts(repoRoot),
  ]);
  const all = refs.split(/\r?\n/).filter((r) => r !== '');
  const has = new Set(all);
  const branches = all.filter((r) => r.startsWith(HEADS)).map((r) => r.slice(HEADS.length));
  const head = originHead.startsWith(ORIGIN) && originHead.length > ORIGIN.length ? originHead.slice(ORIGIN.length) : null;
  const defaultBranch = pickMainBranch(head, (ref) => has.has(ref));
  return { tracked, ...(defaultBranch ? { defaultBranch } : {}), branches, folder };
}
