/**
 * Compacting the bead store (bw-dsca, epic bw-kxaq, docs/design/store-compaction.md).
 *
 * `bd compact` squashes the Dolt history, which keeps an old store small and its integrity check fast. The backup push
 * that follows is a FORCE push: the trial (docs/investigations/bw-pqvw-compact-push-roundtrip.md) found a plain push
 * after a compact is rejected as non-fast-forward. So this runs only when the user asks (the cockpit command
 * `beadweaver.compactStore`), only after the user confirms, never while a session is running or a merge is in progress,
 * and only when the backup remote holds nothing the local store lacks. It is extension-host code: no session, hook,
 * kit or script invokes it (storeCompaction.test.ts scans for that). No `vscode` import: every effect is a port.
 */

import * as fs from 'fs';
import * as path from 'path';
import { beadsDirOf } from '../backend/localEvents';

/** How far to look back for history to keep: commits newer than this many days survive the compact. */
export const DEFAULT_KEEP_DAYS = 7;

/** The store journal: one JSON line per compaction, kept on this machine next to `bw-events/`. */
export const STORE_JOURNAL_FILE = 'bw-store-journal.jsonl';

export interface StoreMeasure {
  /** Dolt commits in the store's history. */
  commits: number;
  beads: number;
  comments: number;
  /** Bytes the store occupies on disk. */
  bytes: number;
}

/** The backup remote against the local store: `none` has no remote, `diverged` holds commits the local store lacks. */
export type RemoteState = 'none' | 'contained' | 'diverged';

export interface CompactionEntry {
  v: 1;
  at: string;
  kind: 'compact';
  ok: boolean;
  before: StoreMeasure;
  after?: StoreMeasure;
  durationMs: number;
  pushed: boolean;
  keepDays: number;
  error?: string;
}

export type CompactionResult =
  | { kind: 'refused'; reason: string }
  | { kind: 'declined' }
  | { kind: 'diverged'; message: string }
  | { kind: 'failed'; message: string }
  | { kind: 'compacted'; before: StoreMeasure; after: StoreMeasure; pushed: boolean; durationMs: number }
  /** The store compacted but the force push failed: the backup is stale until the user retries. */
  | { kind: 'push-failed'; before: StoreMeasure; after: StoreMeasure; durationMs: number; message: string };

/** What compaction asks of the world. Each method is one thing Beadweaver wants, not the command that does it. */
export interface CompactionPorts {
  /** Why compaction must not start now (a session is running, a merge is in progress), undefined when it may. */
  busyReason(): string | undefined;
  measure(): Promise<StoreMeasure>;
  /** Fetches the backup remote and says whether it holds commits the local store lacks. Never changes the local store. */
  remoteState(): Promise<RemoteState>;
  /** Shows the user what will happen and asks; false when the user declines. Nothing has run yet. */
  confirm(plan: { before: StoreMeasure; remote: RemoteState; keepDays: number }): Promise<boolean>;
  compact(keepDays: number): Promise<void>;
  /** The backup overwrite. Only called after the remote check passed. */
  forcePush(): Promise<void>;
  journal(entry: CompactionEntry): void;
  now(): number;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The whole sequence. Every refusal happens before the first write; the force push is the last step. */
export async function compactStore(ports: CompactionPorts, keepDays: number = DEFAULT_KEEP_DAYS): Promise<CompactionResult> {
  const busy = ports.busyReason();
  if (busy !== undefined) {
    return { kind: 'refused', reason: busy };
  }
  const before = await ports.measure();
  const remote = await ports.remoteState();
  if (remote === 'diverged') {
    return {
      kind: 'diverged',
      message: 'The backup remote holds commits this store lacks, so a force push would delete them. Nothing was changed: pull or resolve the difference first.',
    };
  }
  if (!(await ports.confirm({ before, remote, keepDays }))) {
    return { kind: 'declined' };
  }
  // The store may have gone busy while the dialog was open.
  const busyNow = ports.busyReason();
  if (busyNow !== undefined) {
    return { kind: 'refused', reason: busyNow };
  }
  const started = ports.now();
  const entry = (extra: Partial<CompactionEntry> & Pick<CompactionEntry, 'ok' | 'pushed'>): CompactionEntry => ({
    v: 1,
    at: new Date(started).toISOString(),
    kind: 'compact',
    before,
    durationMs: ports.now() - started,
    keepDays,
    ...extra,
  });
  try {
    await ports.compact(keepDays);
  } catch (e) {
    ports.journal(entry({ ok: false, pushed: false, error: message(e) }));
    return { kind: 'failed', message: `Compaction failed: ${message(e)}` };
  }
  const after = await ports.measure();
  if (remote === 'none') {
    const durationMs = ports.now() - started;
    ports.journal(entry({ ok: true, pushed: false, after, durationMs }));
    return { kind: 'compacted', before, after, pushed: false, durationMs };
  }
  try {
    await ports.forcePush();
  } catch (e) {
    const durationMs = ports.now() - started;
    ports.journal(entry({ ok: false, pushed: false, after, durationMs, error: message(e) }));
    return { kind: 'push-failed', before, after, durationMs, message: message(e) };
  }
  const durationMs = ports.now() - started;
  ports.journal(entry({ ok: true, pushed: true, after, durationMs }));
  return { kind: 'compacted', before, after, pushed: true, durationMs };
}

/** Appends one entry to `<beads dir>/bw-store-journal.jsonl` for the repo at `root`. Throws on a filesystem error. */
export function appendStoreJournal(root: string, entry: CompactionEntry): void {
  const file = path.join(beadsDirOf(root), STORE_JOURNAL_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
}

/** Every journal entry for the repo at `root`, oldest first; none when there is no file. */
export function readStoreJournal(root: string): CompactionEntry[] {
  try {
    return fs
      .readFileSync(path.join(beadsDirOf(root), STORE_JOURNAL_FILE), 'utf8')
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => JSON.parse(l) as CompactionEntry);
  } catch {
    return [];
  }
}

export function describeSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The confirmation dialog's text: what will change, what it overwrites, what other clones must do. */
export function describeConfirm(plan: { before: StoreMeasure; remote: RemoteState; keepDays: number }): string {
  const store = `The bead store has ${plan.before.commits} commits (${describeSize(plan.before.bytes)}). Compacting squashes history older than ${plan.keepDays} days into one commit; beads and comments are kept.`;
  if (plan.remote === 'none') {
    return `${store} No backup remote is configured, so nothing is pushed.`;
  }
  return `${store} The backup remote is then overwritten with a force push, and every other clone or machine must run "dolt fetch origin" and "dolt reset --hard origin/main" before it writes again.`;
}

export function describeResult(r: CompactionResult): string {
  switch (r.kind) {
    case 'refused':
      return `Not compacting: ${r.reason}`;
    case 'declined':
      return 'Compaction cancelled; nothing was changed.';
    case 'diverged':
    case 'failed':
      return r.message;
    case 'push-failed':
      return `Compacted ${r.before.commits} commits to ${r.after.commits}, but the backup force push failed: ${r.message}. The backup is stale until it is retried.`;
    case 'compacted':
      return `Compacted ${r.before.commits} commits to ${r.after.commits} (${describeSize(r.before.bytes)} to ${describeSize(r.after.bytes)}) in ${(r.durationMs / 1000).toFixed(1)} s. ${r.pushed ? 'The backup was overwritten; other clones must resync.' : 'Nothing was pushed.'}`;
  }
}

// ---- the real ports ----

export type BdSql = (args: string[]) => Promise<string>;

/**
 * A constant SQL statement as one `bd sql` argument. `execBd` goes through a shell on Windows (bd is a `.cmd` shim),
 * which splits an unquoted statement at its spaces, so it is wrapped in double quotes there. Only fixed statements in
 * this file reach it, and one holding a character the shell reads inside quotes is refused rather than escaped.
 */
export function sqlArg(statement: string, platform: string = process.platform): string {
  if (/["%^&|<>!`\\\n]/.test(statement)) {
    throw new Error(`not a fixed statement a shell can carry: ${statement}`);
  }
  return platform === 'win32' ? `"${statement}"` : statement;
}

/** The first number in a `bd sql --json` result (a one-row, one-column count), whatever the column is called. */
export function parseCount(stdout: string): number {
  const find = (v: unknown): number | undefined => {
    if (typeof v === 'number') {
      return v;
    }
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) {
      return Number(v);
    }
    if (Array.isArray(v)) {
      for (const x of v) {
        const n = find(x);
        if (n !== undefined) {
          return n;
        }
      }
    } else if (v !== null && typeof v === 'object') {
      for (const x of Object.values(v)) {
        const n = find(x);
        if (n !== undefined) {
          return n;
        }
      }
    }
    return undefined;
  };
  const n = find(JSON.parse(stdout));
  if (n === undefined) {
    throw new Error(`no count in bd sql output: ${stdout.slice(0, 200)}`);
  }
  return n;
}

/** The commit count from `bd compact --dry-run` ("  Total commits:  82"). */
export function parseTotalCommits(stdout: string): number {
  const m = /Total commits:\s+(\d+)/.exec(stdout);
  if (!m) {
    throw new Error(`no commit count in bd compact --dry-run output: ${stdout.slice(0, 200)}`);
  }
  return Number(m[1]);
}

/** Bead and comment totals from `bd list --all -n 0 --json`. */
export function parseBeadCounts(stdout: string): { beads: number; comments: number } {
  const rows = JSON.parse(stdout) as Array<{ comment_count?: number }>;
  return { beads: rows.length, comments: rows.reduce((sum, r) => sum + (r.comment_count ?? 0), 0) };
}

/** Bytes under `dir`, skipping the per-bead worktrees and the local event log (neither is the store). */
export function directoryBytes(dir: string): number {
  let total = 0;
  const walk = (d: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (d === dir && (e.name === 'worktrees' || e.name === 'bw-events')) {
          continue;
        }
        walk(p);
      } else if (e.isFile()) {
        try {
          total += fs.statSync(p).size;
        } catch {
          // A file that vanished mid-walk (Dolt rewrites its table files) does not count.
        }
      }
    }
  };
  walk(dir);
  return total;
}

/**
 * The real store ports for the repo at `root`, over a `bd` runner (stdout of `bd <args>`). `busyReason`, `confirm` and
 * `now` come from the caller: they belong to the extension host's sessions, merge queue and window.
 */
export function bdCompactionPorts(
  root: string,
  bd: BdSql,
  host: Pick<CompactionPorts, 'busyReason' | 'confirm' | 'now'>,
): CompactionPorts {
  const count = async (sql: string): Promise<number> => parseCount(await bd(['sql', sqlArg(sql), '--json']));
  return {
    ...host,
    async measure() {
      // Not `bd sql`: it is unsupported on an embedded store. `compact --dry-run` reports the commit count and
      // changes nothing; `list` carries each bead's comment_count.
      const beads = parseBeadCounts(await bd(['list', '--all', '-n', '0', '--json']));
      return { commits: parseTotalCommits(await bd(['compact', '--dry-run'])), ...beads, bytes: directoryBytes(beadsDirOf(root)) };
    },
    async remoteState() {
      const remotes = await bd(['dolt', 'remote', 'list']);
      if (!/\borigin\b/.test(remotes)) {
        return 'none';
      }
      await bd(['sql', sqlArg("call dolt_fetch('origin')")]);
      if ((await count("select count(*) as c from dolt_remote_branches where name = 'remotes/origin/main'")) === 0) {
        return 'contained'; // The remote has no history yet, so there is nothing to lose.
      }
      const contained = await count("select dolt_merge_base('main', 'remotes/origin/main') = hashof('remotes/origin/main') as c");
      return contained === 1 ? 'contained' : 'diverged';
    },
    async compact(keepDays) {
      await bd(['compact', '--days', String(keepDays), '--force']);
    },
    async forcePush() {
      await bd(['dolt', 'push', '--force']);
    },
    journal: (entry) => appendStoreJournal(root, entry),
  };
}
