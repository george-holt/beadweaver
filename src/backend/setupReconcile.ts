/**
 * The setup page's reconcile step (bw-mmxu): what the repo's real state lacks for the mode the user chose, each as a
 * {@link Mismatch} the page lists before anything is changed, and the fix for each once the user approves.
 *
 * Both modes keep one kind of bead store (bw-egej.7): on this machine, hidden by `.git/info/exclude`, never tracked, with
 * no Dolt remote. So the checks do not depend on the mode; only where the store lives does (Stealth on may keep it under
 * the home folder). Reads are synchronous like the page model's own; the fixes are async and throw on failure.
 *
 * No `vscode` import: the unit tier and the extension-host tests drive it against temp repos.
 */

import * as fs from 'fs';
import * as path from 'path';
import { gitText } from './gitAsync';
import { initGitRepo } from './folderInit';
import { spawnBdProcess } from './bdProcess';
import { outsideBeadsDir } from './repositoryPath';
import { beadsTrackedAsync,CLEAR_SYNC_REMOTE_COMMAND, initializeBeadStore, missingExcludes, excludeBeads, readSyncRemote, type RepoMode, type StoreLocation } from './stealth';

export type MismatchId = 'noGit' | 'trackedBeads' |'noExclude' | 'storeInCheckout' | 'noStore' | 'syncRemote';

/** One difference between the chosen mode and the repo, with the change that would fix it. */
export interface Mismatch {
  id: MismatchId;
  title: string;
  /** The exact change that will be made. */
  change: string;
  /** What it touches. */
  touches: string;
  /** Whether a teammate will see the change (in the repo, on the remote or in history). */
  teammatesSee: boolean;
  /** Why, in a sentence. */
  teammates: string;
}

export interface ReconcileTarget {
  home: string;
  repoRoot: string;
  mode: RepoMode;
  /** Where Stealth on keeps the store; Stealth off always keeps it in the checkout. */
  storeLocation: StoreLocation;
  /** The id prefix `bd init` is given when no store exists yet. */
  idPrefix?: string;
  /** Whether the folder is a git repository; reconcile reads and fixes nothing without one (a later step creates it). */
  hasGit?: boolean;
  /** For the `noGit` fix (bw-pwys): the first branch, and the repo-local identity when git has none. */
  initBranch?: string;
  gitName?: string;
  gitEmail?: string;
  /** Overrides the git check for tracked `.beads/` (a unit test passes it). */
  tracked?: boolean;
  /** The user chose to keep syncing to this remote (bw-uang): not a mismatch. */
  syncKept?: (remote: string) => boolean;
  env?: NodeJS.ProcessEnv;
}

/** Where the store for the chosen mode lives. */
export function chosenStoreDir(t: Pick<ReconcileTarget, 'home' | 'repoRoot' | 'mode' | 'storeLocation'>): string {
  return t.mode === 'stealthOn' && t.storeLocation === 'home' ? outsideBeadsDir(t.home, t.repoRoot) : path.join(t.repoRoot, '.beads');
}

const STORE_MARKERS = ['metadata.json', 'config.yaml', 'dolt', 'embeddeddolt'];

/** Whether `dir` holds an initialised bead store. */
export function storeInitialised(dir: string): boolean {
  return STORE_MARKERS.some((m) => fs.existsSync(path.join(dir, m)));
}

function syncRemoteIn(dir: string): string | undefined {
  try {
    return readSyncRemote(fs.readFileSync(path.join(dir, 'config.yaml'), 'utf8'));
  } catch {
    return undefined;
  }
}

/** The store that exists now: the chosen place, else the checkout's own (a store about to be moved). */
function existingStoreDir(t: ReconcileTarget): string | undefined {
  return [chosenStoreDir(t), path.join(t.repoRoot, '.beads')].find(storeInitialised);
}

/** Every mismatch between the chosen mode and the repo, in the order the fixes must run. Empty without a git repository. */
export async function reconcile(t: ReconcileTarget): Promise<Mismatch[]> {
  if (t.hasGit === false) {
    // Nothing else can be read without a repository: once this fix has run the caller reconciles again for the rest.
    const branch = t.initBranch?.trim() || 'main';
    const who = [t.gitName?.trim() ? `user.name "${t.gitName.trim()}"` : '', t.gitEmail?.trim() ? `user.email "${t.gitEmail.trim()}"` : ''].filter(Boolean);
    return [
      {
        id: 'noGit',
        title: 'This folder is not a git repository',
        change: `Run git init -b ${branch}${who.length > 0 ? `, set ${who.join(' and ')} for this repository only (never your global git config)` : ''}, then make one empty commit "Initial commit".`,
        touches: 'A new .git folder in this folder, and one commit with no files.',
        teammatesSee: false,
        teammates: 'The repository is new and local; nothing is pushed anywhere.',
      },
    ];
  }
  const out: Mismatch[] = [];
  if (t.tracked ?? (await beadsTrackedAsync(t.repoRoot, t.env))) {
    out.push({
      id: 'trackedBeads',
      title: '.beads/ is committed to this repository',
      change: 'Stop tracking .beads/ with git rm -r --cached, then commit that removal on the current branch ("Stop tracking .beads/"). The files stay on disk.',
      touches: 'The git index and one new commit on the current branch.',
      teammatesSee: true,
      teammates: 'The commit removes .beads/ from the tree; teammates see it once the branch is pushed, and the folder is gone from their checkout when they pull.',
    });
  }
  const ex = missingExcludes(t.repoRoot, t.env);
  if (ex.missing.length > 0) {
    out.push({
      id: 'noExclude',
      title: `.git/info/exclude does not hide ${ex.missing.join(' and ')}`,
      change: `Add ${ex.missing.join(' and ')} to .git/info/exclude.`,
      touches: '.git/info/exclude, a file inside .git that is not part of any commit.',
      teammatesSee: false,
      teammates: 'It is local to this clone; nothing is committed or pushed.',
    });
  }
  const dir = chosenStoreDir(t);
  const checkoutDir = path.join(t.repoRoot, '.beads');
  if (!storeInitialised(dir) && dir !== checkoutDir && storeInitialised(checkoutDir)) {
    out.push({
      id: 'storeInCheckout',
      title: 'The bead store is still in this checkout, not in the home folder',
      change: `Move ${checkoutDir} to ${dir}.`,
      touches: 'The bead store folder, from the working tree to the home folder.',
      teammatesSee: false,
      teammates: 'The folder is untracked and hidden by .git/info/exclude, so nothing in the repository changes.',
    });
  } else if (!storeInitialised(dir)) {
    out.push({
      id: 'noStore',
      title: 'No bead store is set up here yet',
      change: `Run bd init with prefix "${t.idPrefix ?? '(the folder name)'}" to create the store in ${dir}, with no remote and no git hooks.`,
      touches: `${dir}, a new bead store.`,
      teammatesSee: false,
      teammates: 'The store is on this machine only and is hidden by .git/info/exclude; nothing is committed.',
    });
  }
  const store = existingStoreDir(t);
  const remote = store ? syncRemoteIn(store) : undefined;
  if (remote && !t.syncKept?.(remote)) {
    out.push({
      id: 'syncRemote',
      title: `The bead store syncs to ${remote}`,
      change: `Run ${CLEAR_SYNC_REMOTE_COMMAND}. Anything already pushed to ${remote} stays there.`,
      touches: "The store's own config (config.yaml).",
      teammatesSee: false,
      teammates: 'It only stops further pushes; the repository and its history are untouched.',
    });
  }
  return out;
}

export type RunBd = (args: string[], cwd: string, env: Record<string, string>) => Promise<void>;

/** The processes a fix runs; a test replaces them (bd init builds a Dolt database, seconds long). */
export interface FixPorts {
  runBd?: RunBd;
  /** Creates the store `t` describes (the real `bd init` by default). */
  initStore?: (t: ReconcileTarget) => void;
}

const realRunBd: RunBd = async (args, cwd, env) => {
  await spawnBdProcess(args, cwd, undefined, env);
};

const realInitStore = (t: ReconcileTarget): void => {
  const dir = chosenStoreDir(t);
  initializeBeadStore(t.repoRoot, { ...(t.idPrefix ? { prefix: t.idPrefix } : {}), ...(t.env ? { env: t.env } : {}), ...(dir !== path.join(t.repoRoot, '.beads') ? { storeDir: dir } : {}) });
};

/** The `sync.remote` of the store a save keeps, when the user chose to keep syncing to it (bw-uang): a warning that remains after the save. */
export function keptSyncRemote(t: ReconcileTarget): string | undefined {
  const store = existingStoreDir(t);
  const remote = store ? syncRemoteIn(store) : undefined;
  return remote && t.syncKept?.(remote) ? remote : undefined;
}

/** What each approved fix does. A failure throws with what failed, and the caller records nothing. */
async function applyOne(t: ReconcileTarget, id: MismatchId, ports: FixPorts): Promise<void> {
  const runBd = ports.runBd ?? realRunBd;
  const git = (args: string[]): Promise<string> => gitText(t.repoRoot, args, { env: t.env });
  const dir = chosenStoreDir(t);
  switch (id) {
    case 'noGit':
      await initGitRepo(t.repoRoot, { branch: t.initBranch?.trim() || 'main', ...(t.gitName ? { name: t.gitName } : {}), ...(t.gitEmail ? { email: t.gitEmail } : {}), ...(t.env ? { env: t.env } : {}) });
      return;
    case 'trackedBeads':
      // The commit takes everything staged, so anything the user staged already would ride along: refuse instead.
      if ((await git(['diff', '--cached', '--name-only'])) !== '') {
        throw new Error('Other changes are already staged; commit or unstage them first, so the commit holds only this removal.');
      }
      await git(['rm', '-r', '--cached', '--quiet', '--', '.beads']);
      try {
        await git(['commit', '--quiet', '-m', 'Stop tracking .beads/']);
      } catch (err) {
        await git(['reset', '--quiet', 'HEAD', '--', '.beads']).catch(() => undefined); // put the index back: nothing half done
        throw err;
      }
      return;
    case 'noExclude':
      excludeBeads(t.repoRoot, t.env);
      return;
    case 'storeInCheckout':
      if (fs.existsSync(dir)) {
        throw new Error(`${dir} already exists, so the store in this checkout was not moved onto it.`);
      }
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      fs.renameSync(path.join(t.repoRoot, '.beads'), dir);
      return;
    case 'noStore':
      (ports.initStore ?? realInitStore)(t);
      return;
    case 'syncRemote':
      await runBd(['config', 'unset', 'sync.remote'], t.repoRoot, dir !== path.join(t.repoRoot, '.beads') ? { BEADS_DIR: dir } : {});
      return;
  }
}

/**
 * Applies the approved mismatches in order, then reads the repo back: every approved one must be gone. Throws a message the
 * page shows when a fix fails or one is still there after its fix. Mismatches not in `approved` are left alone.
 */
export async function applyMismatches(t: ReconcileTarget, approved: readonly MismatchId[], ports: FixPorts = {}): Promise<void> {
  for (const m of await reconcile(t)) {
    if (!approved.includes(m.id)) {
      continue;
    }
    try {
      await applyOne(t, m.id, ports);
    } catch (err) {
      throw new Error(`Could not apply "${m.change}" ${err instanceof Error ? err.message : String(err)}`.trim());
    }
  }
  const left = (await reconcile({ ...t, tracked: undefined, hasGit: t.hasGit === false && fs.existsSync(path.join(t.repoRoot, '.git')) ? true : t.hasGit })).filter((m) => approved.includes(m.id));
  if (left.length > 0) {
    throw new Error(`After the changes the repo still does not match: ${left.map((m) => m.title).join('; ')}.`);
  }
}
