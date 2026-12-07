/**
 * Backing the bead store up to a place the user chooses (bw-egej.8, docs/design/store-backup.md).
 *
 * Backup is optional: with no destination nothing runs and nothing nags. With one, the store's Dolt history is pushed
 * to it on a schedule and only when the machine is idle, never on a write. The push is a plain `bd dolt push` to a
 * named remote of its own: never forced. If the destination holds commits this store did not write, Dolt rejects the
 * push; the backup then PAUSES (the next ticks do nothing, every other feature carries on) and a standing notice says
 * why and what the user can do. A destination that is the code remote is warned about and used anyway.
 *
 * Only the bead store's work items travel: media (`.beads/bw-media`) and the event and store journals
 * (`.beads/bw-events`, `bw-store-journal.jsonl`) are files outside Dolt and stay on the machine.
 *
 * Extension-host code with no `vscode` import: every effect is a port, so the sequence is tested without a window.
 */

import { syncNoticeFor, type SyncNotice } from '../backend/syncNotice';

/**
 * What `warnCodeRemote` shows (bw-uang): the same notice a store that already syncs to the code remote gets, not a second
 * one worded differently. The host shows it with its two choices.
 */
export function codeRemoteBackupNotice(destination: string): SyncNotice {
  return syncNoticeFor(destination);
}

/** The Dolt remote Beadweaver owns. It is never `origin`, which the store's other sync and compaction use. */
export const BACKUP_REMOTE_NAME = 'beadweaver-backup';

/** How often a due backup is attempted, and so the most a backup trails the store by when the machine is idle. */
export const DEFAULT_BACKUP_INTERVAL_MS = 30 * 60 * 1000;

export type PushOutcome =
  | { kind: 'pushed' }
  | { kind: 'up-to-date' }
  /** The destination holds commits this store lacks (Dolt's non-fast-forward rejection). */
  | { kind: 'rejected'; message: string }
  /** Anything else: unreachable, credentials, a locked store. Retried on a later tick. */
  | { kind: 'failed'; message: string };

export type BackupState =
  /** No destination: nothing happens. */
  | { kind: 'off' }
  | { kind: 'active'; destination: string; lastBackupAt?: number; lastError?: string; codeRemote: boolean }
  /** The destination rejected a push. No further push is attempted until the user acts. */
  | { kind: 'paused'; destination: string; message: string; since: number };

export type BackupAttempt =
  | { kind: 'off' }
  | { kind: 'skipped'; reason: string }
  | { kind: 'paused' }
  | { kind: 'pushed'; codeRemoteWarned: boolean }
  | { kind: 'up-to-date' }
  | { kind: 'rejected'; message: string }
  | { kind: 'failed'; message: string };

/** What backup asks of the world. */
export interface BackupPorts {
  /** The destination the user named, undefined when none is set. */
  destination(): string | undefined;
  /** The git remote the code is pushed to, undefined when there is none. */
  codeRemote(): Promise<string | undefined>;
  /**
   * Makes the backup remote point at `url`, replacing whatever it pointed at. `codeRemote` is true when `url` is the
   * code remote: bd refuses to add that as a Dolt remote unless told the user means it.
   */
  setRemote(url: string, codeRemote: boolean): Promise<void>;
  /** A plain push of the store to the backup remote. Never forced. */
  push(): Promise<PushOutcome>;
  /** Why a backup must not start now (a merge is in progress), undefined when it may. */
  busyReason(): string | undefined;
  /** True when no session is running: a backup is not taken under an agent's writes. */
  idle(): boolean;
  /** Tells the user the destination is the code remote. Called once per destination; the backup goes on. */
  warnCodeRemote(destination: string): void;
  now(): number;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A remote URL reduced to what identifies the repository: no `git+`, scheme case, `.git`, trailing slash or backslashes. */
export function normaliseRemote(url: string): string {
  return url
    .trim()
    .replace(/\\/g, '/')
    .replace(/^git\+/i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/^(https?|ssh|file):\/\//i, (m) => m.toLowerCase())
    .toLowerCase();
}

export function isCodeRemote(destination: string, codeRemote: string | undefined): boolean {
  return codeRemote !== undefined && codeRemote.trim() !== '' && normaliseRemote(destination) === normaliseRemote(codeRemote);
}

/** Classifies a failed `bd dolt push`: Dolt's non-fast-forward rejection versus every other failure. */
export function classifyPushFailure(text: string): 'rejected' | 'failed' {
  return /non-fast-forward|\[rejected\]|tip of your current branch is behind|updates were rejected|diverged/i.test(text) ? 'rejected' : 'failed';
}

/** Dolt says "Everything up-to-date" when there is nothing to send. */
export function isUpToDate(text: string): boolean {
  return /up-to-date|up to date|nothing to push/i.test(text);
}

/**
 * The backup for one store: its state and its one verb, `backupNow`. A scheduler calls `tick`, the user's command calls
 * `backupNow` with `force: true` to skip the schedule and the idle check (never the pause: that needs `resume`).
 */
export class StoreBackup {
  private state: BackupState = { kind: 'off' };
  private lastDestination: string | undefined;
  private warnedFor: string | undefined;
  private running = false;

  constructor(private readonly ports: BackupPorts, private readonly interval: number | (() => number) = DEFAULT_BACKUP_INTERVAL_MS) {}

  private get intervalMs(): number {
    return typeof this.interval === 'function' ? this.interval() : this.interval;
  }

  getState(): BackupState {
    return this.state;
  }

  /** The user chose a new destination (or cleared it): a pause belonged to the old one, so it ends. */
  resume(): void {
    this.state = this.ports.destination() === undefined ? { kind: 'off' } : this.state.kind === 'paused' ? { kind: 'active', destination: this.state.destination, codeRemote: false } : this.state;
    this.lastDestination = undefined;
  }

  /** A scheduled check: does nothing unless a backup is due, the machine is idle and nothing is paused. */
  async tick(): Promise<BackupAttempt> {
    return this.attempt(false);
  }

  /** Back up now, ignoring the schedule and a running session. */
  async backupNow(): Promise<BackupAttempt> {
    return this.attempt(true);
  }

  private async attempt(force: boolean): Promise<BackupAttempt> {
    const destination = this.ports.destination();
    if (destination === undefined || destination.trim() === '') {
      this.state = { kind: 'off' };
      this.lastDestination = undefined;
      return { kind: 'off' };
    }
    if (this.state.kind === 'paused' && this.state.destination === destination) {
      return { kind: 'paused' };
    }
    const prev = this.state.kind === 'active' && this.state.destination === destination ? this.state : undefined;
    if (this.running) {
      return { kind: 'skipped', reason: 'a backup is already running' };
    }
    if (!force) {
      if (prev?.lastBackupAt !== undefined && this.ports.now() - prev.lastBackupAt < this.intervalMs) {
        return { kind: 'skipped', reason: 'not due yet' };
      }
      if (!this.ports.idle()) {
        return { kind: 'skipped', reason: 'a session is running' };
      }
    }
    const busy = this.ports.busyReason();
    if (busy !== undefined) {
      return { kind: 'skipped', reason: busy };
    }
    this.running = true;
    try {
      let codeRemote = false;
      let warned = false;
      try {
        codeRemote = isCodeRemote(destination, await this.ports.codeRemote());
        if (codeRemote && this.warnedFor !== destination) {
          this.warnedFor = destination;
          this.ports.warnCodeRemote(destination);
          warned = true;
        }
        if (this.lastDestination !== destination) {
          await this.ports.setRemote(destination, codeRemote);
          this.lastDestination = destination;
        }
      } catch (e) {
        return this.failed(destination, codeRemote, prev?.lastBackupAt, message(e));
      }
      let outcome: PushOutcome;
      try {
        outcome = await this.ports.push();
      } catch (e) {
        outcome = { kind: 'failed', message: message(e) };
      }
      if (outcome.kind === 'rejected') {
        this.state = { kind: 'paused', destination, message: outcome.message, since: this.ports.now() };
        return { kind: 'rejected', message: outcome.message };
      }
      if (outcome.kind === 'failed') {
        return this.failed(destination, codeRemote, prev?.lastBackupAt, outcome.message);
      }
      this.state = { kind: 'active', destination, lastBackupAt: this.ports.now(), codeRemote };
      return outcome.kind === 'pushed' ? { kind: 'pushed', codeRemoteWarned: warned } : { kind: 'up-to-date' };
    } finally {
      this.running = false;
    }
  }

  private failed(destination: string, codeRemote: boolean, lastBackupAt: number | undefined, msg: string): BackupAttempt {
    this.state = { kind: 'active', destination, lastBackupAt, lastError: msg, codeRemote };
    return { kind: 'failed', message: msg };
  }
}

/** The standing notice for a state: undefined when there is nothing to say (off, or backing up fine). */
export function describeBackupNotice(state: BackupState): { text: string; choices: string[] } | undefined {
  if (state.kind === 'paused') {
    return {
      text: `Backup is paused: ${state.destination} holds changes this store did not write, so a push would lose them and Beadweaver never forces one. Nothing else is affected.`,
      choices: ['Choose another destination', 'Stop backing up', 'Retry after fixing the destination'],
    };
  }
  if (state.kind === 'active' && state.lastError !== undefined) {
    return {
      text: `The last backup to ${state.destination} did not go through (${state.lastError}). Beadweaver will try again.`,
      choices: ['Back up now', 'Choose another destination', 'Stop backing up'],
    };
  }
  return undefined;
}

export function describeBackupStatus(state: BackupState, now: number): string {
  switch (state.kind) {
    case 'off':
      return 'Backup is off: no destination is set.';
    case 'paused':
      return `Backup paused: ${state.destination} holds changes this store did not write.`;
    case 'active': {
      const last = state.lastBackupAt === undefined ? 'not backed up yet' : `last backed up ${Math.max(0, Math.round((now - state.lastBackupAt) / 60000))} min ago`;
      return `Backing up to ${state.destination}: ${last}.`;
    }
  }
}

export function describeAttempt(a: BackupAttempt): string {
  switch (a.kind) {
    case 'off':
      return 'No backup destination is set.';
    case 'skipped':
      return `Backup skipped: ${a.reason}.`;
    case 'paused':
      return 'Backup is paused until the destination is changed or fixed.';
    case 'pushed':
      return 'The bead store was backed up.';
    case 'up-to-date':
      return 'The backup already holds every change.';
    case 'rejected':
      return `Backup paused: the destination holds changes this store did not write (${a.message}).`;
    case 'failed':
      return `Backup failed: ${a.message}`;
  }
}

// ---- the real ports ----

export type BdRun = (args: string[]) => Promise<{ stdout: string; stderr?: string }>;

/** bd's own words from a failed run: execBd's error carries stderr, and a message holds it too. */
function failureText(e: unknown): string {
  const err = e as { stderr?: unknown; stdout?: unknown; message?: unknown };
  return [err?.stderr, err?.stdout, err?.message].filter((x): x is string => typeof x === 'string' && x !== '').join('\n');
}

/**
 * The real store ports over a `bd` runner. `destination`, `codeRemote`, `busyReason`, `idle`, `warnCodeRemote` and
 * `now` belong to the extension host (settings, sessions, merge queue, window).
 */
export function bdBackupPorts(bd: BdRun, host: Pick<BackupPorts, 'destination' | 'codeRemote' | 'busyReason' | 'idle' | 'warnCodeRemote' | 'now'>): BackupPorts {
  return {
    ...host,
    async setRemote(url, codeRemote) {
      const listed = (await bd(['dolt', 'remote', 'list'])).stdout;
      if (new RegExp(`\\b${BACKUP_REMOTE_NAME}\\b`).test(listed)) {
        await bd(['dolt', 'remote', 'remove', BACKUP_REMOTE_NAME]);
      }
      // The user was warned (warnCodeRemote) and the backup goes ahead: bd's own refusal needs this flag.
      await bd(['dolt', 'remote', 'add', BACKUP_REMOTE_NAME, url, ...(codeRemote ? ['--allow-git-origin'] : [])]);
    },
    async push() {
      try {
        // No `--force`, ever: a rejected push is the signal to pause, not to overwrite (noForcePush.test.ts holds this).
        const out = await bd(['dolt', 'push', '--remote', BACKUP_REMOTE_NAME, '--no-adopt']);
        return isUpToDate(`${out.stdout}\n${out.stderr ?? ''}`) ? { kind: 'up-to-date' } : { kind: 'pushed' };
      } catch (e) {
        const text = failureText(e);
        return { kind: classifyPushFailure(text), message: text.split('\n').find((l) => l.trim() !== '')?.trim() ?? text } as PushOutcome;
      }
    },
  };
}
