/**
 * The one notice for a bead store that syncs to the code remote (bw-uang, carved out of bw-egej.7).
 *
 * New stores have no remote; this is for stores that already push `refs/dolt/data` to the repo's own origin, Stealth or
 * not, and for a backup destination that is that same remote. It informs and never refuses: Keep syncing is remembered
 * per repo and remote, and Move to a backup stops the sync only after a backup to the new place has succeeded.
 *
 * No `vscode` import: the choice store and every effect are ports, so the unit tier runs it without a window.
 */
import * as fs from 'fs';
import * as path from 'path';
import { CLEAR_SYNC_REMOTE_COMMAND, outsideStoreDir, readSyncRemote, remoteIdentity } from './stealth';

export const MOVE_TO_BACKUP = 'Move to a backup';
export const KEEP_SYNCING = 'Keep syncing';

export interface SyncNotice {
  text: string;
  choices: [typeof MOVE_TO_BACKUP, typeof KEEP_SYNCING];
}

/** Where the user's "Keep syncing" answers live: a Memento in the extension, a Set-backed fake in tests. */
export interface KeptChoices {
  has(key: string): boolean;
  add(key: string): void;
}

/**
 * The wording agreed in bw-egej.7. The multi-person claim is reasoned from the one-person-per-store decision, not
 * observed (multi-person sync has never been tested), so it says "not supported", never "will corrupt".
 */
export function syncNoticeText(remote: string): string {
  return (
    `This bead store syncs to the code remote (${remote}). ` +
    'The push is an off-machine copy of the store. ' +
    'Anyone with access to that remote can read the beads: their notes, handoffs and decisions. ' +
    'Beadweaver supports one person per store, so a second person using it is not supported and may overwrite or conflict. ' +
    `To stop syncing yourself, run: ${CLEAR_SYNC_REMOTE_COMMAND}`
  );
}

export function syncNoticeFor(remote: string): SyncNotice {
  return { text: syncNoticeText(remote), choices: [MOVE_TO_BACKUP, KEEP_SYNCING] };
}

export const keptKey = (repoRoot: string, remote: string): string => `${repoRoot}\n${remoteIdentity(remote)}`;

/** The `sync.remote` in the store's config.yaml (the outside store for a Stealth repo with one, else `.beads`). */
export function storeSyncRemote(home: string, repoRoot: string): string | undefined {
  const beads = outsideStoreDir(home, repoRoot) ?? path.join(repoRoot, '.beads');
  try {
    return readSyncRemote(fs.readFileSync(path.join(beads, 'config.yaml'), 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * The notice for a repo whose store syncs to its own origin, or undefined: no origin, no `sync.remote`, one that is not
 * origin, or the user already chose Keep syncing for this repo and remote.
 */
export function syncNoticeForRepo(home: string, repoRoot: string, originUrl: string | undefined, kept: KeptChoices): SyncNotice | undefined {
  if (!originUrl) {
    return undefined;
  }
  const remote = storeSyncRemote(home, repoRoot);
  if (!remote || remoteIdentity(remote) !== remoteIdentity(originUrl) || kept.has(keptKey(repoRoot, remote))) {
    return undefined;
  }
  return syncNoticeFor(remote);
}

/** Records Keep syncing for this repo and remote. */
export function keepSyncing(repoRoot: string, remote: string, kept: KeptChoices): void {
  kept.add(keptKey(repoRoot, remote));
}

export interface MoveToBackupPorts {
  /** Sets the backup destination and backs up to it now. Resolves true only when the backup succeeded. */
  backUpTo(destination: string): Promise<boolean>;
  /** `bd config unset sync.remote`. */
  clearSyncRemote(): Promise<void>;
}

/** Stops the sync to the code remote only after a backup to `destination` has succeeded. Returns whether it stopped. */
export async function moveToBackup(ports: MoveToBackupPorts, destination: string): Promise<boolean> {
  if (!(await ports.backUpTo(destination))) {
    return false;
  }
  await ports.clearSyncRemote();
  return true;
}
