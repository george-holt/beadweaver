/**
 * Restoring the whole bead store from a backup, and undoing it (bw-egej.9, docs/design/store-restore.md).
 *
 * Restore REPLACES the store: it never merges two people's stores. Before it replaces anything it saves the current
 * store as a `bd backup` of its own, so the restore turns from a one-way door into a two-way one: undo restores that
 * saved copy. It does not start while a session is running or a merge is in progress (correctness: the records could
 * not be left true). Everything else is policy: the confirmation warns, the journal records, and the restore proceeds.
 * Extension-host code like compaction: only the user's command starts it, and no `vscode` import, every effect is a port.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { beadsDirOf } from '../backend/localEvents';

/** Where the saved-before-replacing copies live, under the beads dir, on this machine. */
export const RESTORE_SNAPSHOT_DIR = 'bw-restore-snapshots';
/** One JSON line per restore or undo, next to the compaction journal. */
export const RESTORE_JOURNAL_FILE = 'bw-restore-journal.jsonl';

/** A backup folder read from disk. `at` is when it was last written (its newest file); undefined for an empty one. */
export interface BackupInfo {
  path: string;
  at: number | undefined;
}

export interface RestoreEntry {
  v: 1;
  at: string;
  kind: 'restore' | 'undo';
  ok: boolean;
  /** The backup the store was replaced from. */
  from: string;
  /** The copy of the store as it was just before, which undo restores. Absent when saving it failed. */
  saved?: string;
  /** `at` of the entry this one reverses, for an undo. */
  reverts?: string;
  beadsBefore?: number;
  beadsAfter?: number;
  error?: string;
}

export type RestoreResult =
  | { kind: 'refused'; reason: string }
  | { kind: 'declined' }
  | { kind: 'nothing-to-undo' }
  | { kind: 'failed'; message: string; saved?: string }
  | { kind: 'restored'; entry: RestoreEntry };

export interface RestorePorts {
  /** Why the store must not be replaced now (a session is running, a merge is in progress), undefined when it may. */
  busyReason(): string | undefined;
  /** Reads the backup folder; throws when it is not one. */
  inspect(backup: string): Promise<BackupInfo>;
  beadCount(): Promise<number>;
  /** Saves the current store somewhere a restore can read it back, and returns where. */
  saveCurrent(): Promise<string>;
  /** Shows the user what will be replaced and asks; false when the user declines. Nothing has run yet. */
  confirm(plan: { kind: 'restore' | 'undo'; backup: BackupInfo; now: number }): Promise<boolean>;
  /** Replaces the whole store with the backup. Never a merge. */
  replaceWith(backup: string): Promise<void>;
  /** Removes what `inspect` made for a backup that is a Dolt remote (bw-wwvx). Called once a restore ends, however it ends. */
  cleanup?(): Promise<void>;
  journal(entry: RestoreEntry): void;
  readJournal(): RestoreEntry[];
  now(): number;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The newest journal entry that succeeded and has not been reversed since; undefined when there is none. */
export function lastUndoable(journal: readonly RestoreEntry[]): RestoreEntry | undefined {
  const reverted = new Set(journal.filter((e) => e.ok && e.reverts !== undefined).map((e) => e.reverts));
  return [...journal].reverse().find((e) => e.ok && e.saved !== undefined && !reverted.has(e.at));
}

async function replaceStore(ports: RestorePorts, kind: 'restore' | 'undo', backupPath: string, reverts?: string): Promise<RestoreResult> {
  try {
    return await replaceStoreFrom(ports, kind, backupPath, reverts);
  } finally {
    await ports.cleanup?.().catch(() => undefined);
  }
}

async function replaceStoreFrom(ports: RestorePorts, kind: 'restore' | 'undo', backupPath: string, reverts?: string): Promise<RestoreResult> {
  const busy = ports.busyReason();
  if (busy !== undefined) {
    return { kind: 'refused', reason: busy };
  }
  let backup: BackupInfo;
  try {
    backup = await ports.inspect(backupPath);
  } catch (e) {
    return { kind: 'failed', message: `${backupPath} is not a bead store backup: ${message(e)}` };
  }
  if (!(await ports.confirm({ kind, backup, now: ports.now() }))) {
    return { kind: 'declined' };
  }
  // The store may have gone busy while the dialog was open.
  const busyNow = ports.busyReason();
  if (busyNow !== undefined) {
    return { kind: 'refused', reason: busyNow };
  }
  const at = new Date(ports.now()).toISOString();
  const entry = (extra: Partial<RestoreEntry> & Pick<RestoreEntry, 'ok'>): RestoreEntry => ({ v: 1, at, kind, from: backupPath, ...(reverts === undefined ? {} : { reverts }), ...extra });
  let beadsBefore: number | undefined;
  let saved: string;
  try {
    beadsBefore = await ports.beadCount();
    saved = await ports.saveCurrent();
  } catch (e) {
    // Nothing was replaced: the store is as it was.
    ports.journal(entry({ ok: false, beadsBefore, error: `saving the current store failed: ${message(e)}` }));
    return { kind: 'failed', message: `Nothing was replaced: saving the current store first failed: ${message(e)}` };
  }
  try {
    // A Dolt remote was turned into a backup folder by inspect: replace from that folder, journal the remote.
    await ports.replaceWith(backup.path);
  } catch (e) {
    ports.journal(entry({ ok: false, saved, beadsBefore, error: message(e) }));
    return { kind: 'failed', message: `The restore failed: ${message(e)}`, saved };
  }
  const beadsAfter = await ports.beadCount().catch(() => undefined);
  const done = entry({ ok: true, saved, beadsBefore, beadsAfter });
  ports.journal(done);
  return { kind: 'restored', entry: done };
}

/** Replaces the whole store with the backup at `backupPath`, after saving the current one. */
export function restoreStore(ports: RestorePorts, backupPath: string): Promise<RestoreResult> {
  return replaceStore(ports, 'restore', backupPath);
}

/** Puts the store back as it was before the last restore (or undo). Undoing an undo is a redo: it works the same way. */
export async function undoRestore(ports: RestorePorts): Promise<RestoreResult> {
  const last = lastUndoable(ports.readJournal());
  if (last?.saved === undefined) {
    return { kind: 'nothing-to-undo' };
  }
  return replaceStore(ports, 'undo', last.saved, last.at);
}

// ---- wording ----

export function describeAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) {
    return 'less than a minute old';
  }
  if (minutes < 60) {
    return `${minutes} minute${minutes === 1 ? '' : 's'} old`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours} hour${hours === 1 ? '' : 's'} old`;
  }
  return `${Math.floor(hours / 24)} days old`;
}

/** The confirmation: the backup's age, that local changes since then are replaced, and the multi-person warning. */
export function describeConfirm(plan: { kind: 'restore' | 'undo'; backup: BackupInfo; now: number }): string {
  const when = plan.backup.at === undefined ? 'of unknown age' : `${describeAge(Math.max(0, plan.now - plan.backup.at))} (${new Date(plan.backup.at).toLocaleString()})`;
  if (plan.kind === 'undo') {
    return `Undo the restore? The store is replaced with the copy saved just before it, which is ${when}. Changes made since the restore are replaced. The store as it is now is saved first, so this can be undone too.`;
  }
  return `Replace the whole bead store with the backup, which is ${when}? Every change made to the store since then is replaced, and nothing is merged. The current store is saved first, so Beadweaver: Undo restore can bring it back. Use of one store by more than one person is untested and can lose data.`;
}

export function describeResult(r: RestoreResult): string {
  switch (r.kind) {
    case 'refused':
      return `Not restoring: ${r.reason}`;
    case 'declined':
      return 'Restore cancelled; nothing was changed.';
    case 'nothing-to-undo':
      return 'Nothing to undo: no restore has been made on this machine.';
    case 'failed':
      return r.saved === undefined ? r.message : `${r.message} The store before the restore was saved at ${r.saved}; Beadweaver: Undo restore puts it back.`;
    case 'restored': {
      const e = r.entry;
      const counts = e.beadsBefore !== undefined && e.beadsAfter !== undefined ? ` The store had ${e.beadsBefore} beads and now has ${e.beadsAfter}.` : '';
      const tail = e.kind === 'restore' ? ' A bead marked in progress with no session shows as Session lost; Beadweaver: Undo restore puts the previous store back.' : '';
      return `${e.kind === 'restore' ? 'Restored the bead store from the backup.' : 'Undid the restore.'}${counts}${tail}`;
    }
  }
}

// ---- the real ports ----

export type BdRun = (args: string[]) => Promise<string>;

/**
 * A filesystem path as one `bd` argument. `execBd` goes through a shell on Windows (bd is a `.cmd` shim), which splits an
 * unquoted path at its spaces, so it is wrapped in double quotes there; a character a shell reads inside quotes is refused.
 */
export function pathArg(p: string, platform: string = process.platform): string {
  if (/["%^&|<>!`\n]/.test(p)) {
    throw new Error(`not a path a shell can carry: ${p}`);
  }
  return platform === 'win32' ? `"${p}"` : p;
}

export type BdRunIn = (args: string[], cwd: string, env: Record<string, string>) => Promise<string>;

/**
 * True when `where` is a Dolt remote URL (what Back up store pushes to) and not a folder: a scheme (`https://`,
 * `git+https://`, `file://`, `ssh://`) or scp style `git@host:path`. A Windows path (`C:\x`) has neither.
 */
export function isRemoteBackup(where: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(where.trim()) || /^[\w.-]+@[\w.-]+:/.test(where.trim());
}

/**
 * Git's own switch for long paths, as environment. A fetch from a git-hosted Dolt remote writes under
 * `.beads/embeddeddolt/<db>/.dolt/git-remote-cache/<64 hex>/repo.git/objects/pack/`, which on Windows passes MAX_PATH
 * ("cannot write keep file ... Filename too long") unless git is told long paths are fine (bw-wwvx).
 */
export const LONG_PATHS_ENV: Readonly<Record<string, string>> = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.longpaths', GIT_CONFIG_VALUE_0: 'true' };

/**
 * Turns a Dolt remote into a `bd backup` folder, in `dir`, without touching the real store: a scratch git repo,
 * `bd init --remote <url>` clones the remote into its own scratch store, and `bd backup sync` writes that store out as
 * the one form `bd backup restore` reads. The real store is replaced from the folder afterwards.
 */
export async function remoteToBackupFolder(url: string, dir: string, bdIn: BdRunIn): Promise<string> {
  const store = path.join(dir, 's');
  const backup = path.join(dir, 'backup');
  fs.mkdirSync(store);
  await new Promise<void>((resolve, reject) =>
    execFile('git', ['init', '-q', '.'], { cwd: store, env: { ...process.env, ...LONG_PATHS_ENV }, windowsHide: true }, (e) => (e ? reject(e) : resolve())),
  );
  const env = { ...LONG_PATHS_ENV, BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };
  await bdIn(['init', '--remote', pathArg(url), '--non-interactive', '--skip-hooks', '--skip-agents'], store, env);
  await bdIn(['backup', 'init', pathArg(backup)], store, env);
  await bdIn(['backup', 'sync'], store, env);
  return backup;
}

/** Newest modification time under `dir`, or undefined when it holds no file. Throws when `dir` is not a directory. */
export function newestMtime(dir: string): number | undefined {
  let newest: number | undefined;
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        walk(p);
      } else if (e.isFile()) {
        const t = fs.statSync(p).mtimeMs;
        newest = newest === undefined || t > newest ? t : newest;
      }
    }
  };
  walk(dir);
  return newest;
}

function readConfiguredBackup(root: string): string | undefined {
  try {
    const url = (JSON.parse(fs.readFileSync(path.join(beadsDirOf(root), 'dolt-backup.json'), 'utf8')) as { backup_url?: string }).backup_url;
    return url === undefined ? undefined : url.replace(/^file:\/\//, '');
  } catch {
    return undefined;
  }
}

const pad = (n: number): string => String(n).padStart(2, '0');
export function snapshotName(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

export function appendRestoreJournal(root: string, entry: RestoreEntry): void {
  const file = path.join(beadsDirOf(root), RESTORE_JOURNAL_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
}

export function readRestoreJournal(root: string): RestoreEntry[] {
  try {
    return fs
      .readFileSync(path.join(beadsDirOf(root), RESTORE_JOURNAL_FILE), 'utf8')
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => JSON.parse(l) as RestoreEntry);
  } catch {
    return [];
  }
}

/**
 * The real ports for the repo at `root`, over a `bd` runner (stdout of `bd <args>`). `busyReason` and `confirm` come from
 * the caller: they belong to the extension host's sessions, merge queue and window.
 *
 * The current store is saved with `bd backup init`/`sync` into `<beads dir>/bw-restore-snapshots/<time>/`, the one form
 * `bd backup restore` reads back. A Dolt history point was not used: `restore --force` replaces the database, history
 * included, so a point inside it goes with it. `init` repoints the store's configured backup, so the previous one is put
 * back afterwards (or removed, when there was none).
 */
export function bdRestorePorts(
  root: string,
  bd: BdRun,
  host: Pick<RestorePorts, 'busyReason' | 'confirm'> & {
    now?: () => number;
    /** Runs `bd` in another directory with extra environment: needed only to restore from a Dolt remote. */
    bdIn?: BdRunIn;
    /** Where the scratch store for a remote restore is made; the OS temp dir when absent. */
    scratchRoot?: () => string;
  },
): RestorePorts {
  const now = host.now ?? ((): number => Date.now());
  const scratch: string[] = [];
  return {
    busyReason: host.busyReason,
    confirm: host.confirm,
    now,
    async cleanup() {
      for (const d of scratch.splice(0)) {
        fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    },
    async inspect(backup) {
      if (isRemoteBackup(backup)) {
        if (host.bdIn === undefined) {
          throw new Error('restoring from a remote is not available here');
        }
        const dir = fs.mkdtempSync(path.join(host.scratchRoot?.() ?? os.tmpdir(), 'bw-rr-'));
        scratch.push(dir);
        return { path: await remoteToBackupFolder(backup, dir, host.bdIn), at: undefined };
      }
      const at = newestMtime(backup);
      if (at === undefined) {
        throw new Error('the folder is empty');
      }
      return { path: backup, at };
    },
    async beadCount() {
      return (JSON.parse(await bd(['list', '--all', '-n', '0', '--json'])) as unknown[]).length;
    },
    async saveCurrent() {
      const dest = path.join(beadsDirOf(root), RESTORE_SNAPSHOT_DIR, snapshotName(new Date(now())));
      const previous = readConfiguredBackup(root);
      try {
        await bd(['backup', 'init', pathArg(dest)]);
        await bd(['backup', 'sync']);
      } finally {
        await (previous === undefined ? bd(['backup', 'remove']) : bd(['backup', 'init', pathArg(previous)])).catch(() => undefined);
      }
      return dest;
    },
    async replaceWith(backup) {
      await bd(['backup', 'restore', '--force', pathArg(backup)]);
    },
    journal: (entry) => appendRestoreJournal(root, entry),
    readJournal: () => readRestoreJournal(root),
  };
}
