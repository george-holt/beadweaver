import * as fs from 'fs';
import * as path from 'path';
import { BdRunner, EnvProvider } from './bdBackend';
import { Issue, IssueBackend, estimateOf } from './types';

/** What the file reader stands in for, and falls back to. */
export type ListReadyReader = Pick<IssueBackend, 'list' | 'ready'>;

export type SnapshotSourceKind = 'snapshot' | 'fallback:missing' | 'fallback:stale' | 'fallback:unreadable' | 'fallback:reconcile';

export interface SnapshotFileOptions {
  /**
   * Force a spawned read when the last one is older than this. For setups where another client can
   * write without touching the local file (a remote Dolt service): the snapshot cannot see those.
   */
  reconcileEveryMs?: number;
  /** Called with one line per read: which source served it and the file's mtime, so a stale row can be traced (bw-vxgp). */
  log?: (line: string) => void;
}

/** The log line for one read: `snapshot read: source=snapshot mtime=2026-11-28T20:37:51.000Z size=123` (mtime `none` when the file is missing). */
export function snapshotReadLine(source: SnapshotSourceKind, mtimeMs: number | undefined, size: number | undefined): string {
  const mtime = mtimeMs === undefined ? 'none' : new Date(mtimeMs).toISOString();
  return `snapshot read: source=${source} mtime=${mtime} size=${size ?? 'none'}`;
}

interface ExportRow {
  id: string;
  title: string;
  status: string;
  priority: number;
  issue_type: string;
  description?: string;
  acceptance_criteria?: string;
  design?: string;
  notes?: string;
  assignee?: string;
  created_at?: string;
  updated_at?: string;
  estimated_minutes?: number | null;
  closed_at?: string;
  comment_count?: number;
  metadata?: Record<string, unknown>;
  labels?: string[];
  dependencies?: { depends_on_id: string; type: string }[];
}

/** A snapshot row that cannot be turned into an Issue; the whole file is then not trusted. */
class Unreadable extends Error {}

/**
 * `list`/`ready` served from the JSONL snapshot `bd` keeps fresh (`export.auto`), at file-read cost
 * instead of a ~400 ms `bd` spawn (docs/spikes/dolt-server-reliability.md). Anything it cannot
 * vouch for goes to `fallback` (the spawned bd): the file is missing, older than our own last write
 * (the export is throttled by `export.interval`), unparseable, or a `blocks`/`conditional-blocks`/
 * `waits-for` edge points outside it.
 *
 * Only writes made through bd refresh the file, and the freshness test only knows about writes made
 * through `noteWrite()`; a write by another process is picked up when it re-exports, not before.
 */
export class SnapshotFileReader implements ListReadyReader {
  /** Where the last read came from; for tests and for measuring. */
  lastSource: SnapshotSourceKind | undefined;
  private lastWriteAt = 0;
  private lastSpawnedAt = 0;

  constructor(
    private readonly file: string,
    private readonly fallback: ListReadyReader,
    private readonly options: SnapshotFileOptions = {},
  ) {}

  /** A bd write was started now; a snapshot not modified after this is stale until bd re-exports. */
  noteWrite(): void {
    this.lastWriteAt = Date.now();
  }

  async list(): Promise<Issue[]> {
    return (await this.listAndClosed()).issues;
  }

  /**
   * `list()` plus the closed beads it leaves out, from one read of the file, for the landed model
   * (bw-vkgh.1, wired in bw-mmqk): `closed` feeds Landed alone, so nothing that assumes `list()` is
   * the open beads sees them. On the fallback `issues` is `bd list --all --json`, which already
   * carries the closed beads, so `closed` is empty rather than a second spawn.
   */
  async listAndClosed(): Promise<{ issues: Issue[]; closed: Issue[] }> {
    const rows = this.load();
    if (typeof rows === 'string') {
      this.lastSource = rows;
      this.lastSpawnedAt = Date.now();
      return { issues: await this.fallback.list(), closed: [] };
    }
    this.lastSource = 'snapshot';
    // The closed beads are most of the file (10.6 MB in this repo): while the export is the same file they are the same
    // array, so nothing downstream re-maps or re-hashes them on an ordinary refresh (bw-szyr.3).
    if (this.mapped?.rows !== rows) {
      this.closedReads++;
      this.mapped = { rows, issues: rows.filter((r) => r.status !== 'closed').map(toIssue), closed: rows.filter((r) => r.status === 'closed').map(toIssue) };
    }
    return { issues: this.mapped.issues, closed: this.mapped.closed };
  }

  /** How many times the closed beads were rebuilt from the export: once per file version, not once per refresh (bw-szyr.3). */
  closedReads = 0;
  private mapped: { rows: ExportRow[]; issues: Issue[]; closed: Issue[] } | undefined;
  private parsed: { mtimeMs: number; size: number; rows: ExportRow[] } | undefined;

  async ready(): Promise<Issue[]> {
    const rows = this.load();
    if (typeof rows === 'string') {
      this.lastSource = rows;
      this.lastSpawnedAt = Date.now();
      return this.fallback.ready();
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    const childrenOf = new Map<string, ExportRow[]>();
    for (const r of rows) {
      const parentId = (r.dependencies ?? []).find((d) => d.type === 'parent-child')?.depends_on_id;
      if (parentId !== undefined) {
        childrenOf.set(parentId, [...(childrenOf.get(parentId) ?? []), r]);
      }
    }
    // `blocks` and `conditional-blocks` both gate on the target itself closing (bd's unblocking
    // rule is the same for both: "ready when ALL blocking dependencies are closed" -- conditional-blocks
    // only differs in *why* B exists, not in when it unblocks). `waits-for` targets a fan-out parent and
    // gates on ALL of *its children* closing, not the target itself.
    const directTargets = (r: ExportRow) =>
      (r.dependencies ?? []).filter((d) => d.type === 'blocks' || d.type === 'conditional-blocks').map((d) => d.depends_on_id);
    const waitsForTargets = (r: ExportRow) => (r.dependencies ?? []).filter((d) => d.type === 'waits-for').map((d) => d.depends_on_id);
    const allTargetsKnown = (r: ExportRow) => [...directTargets(r), ...waitsForTargets(r)].every((id) => byId.has(id));
    if (rows.some((r) => !allTargetsKnown(r))) {
      this.lastSource = 'fallback:unreadable';
      return this.fallback.ready();
    }
    const isBlocked = (r: ExportRow): boolean =>
      directTargets(r).some((id) => byId.get(id)!.status !== 'closed') ||
      waitsForTargets(r).some((id) => (childrenOf.get(id) ?? []).some((c) => c.status !== 'closed'));
    this.lastSource = 'snapshot';
    return rows
      .filter((r) => r.status === 'open' && r.issue_type !== 'epic')
      .filter((r) => !isBlocked(r))
      .map(toIssue);
  }

  /** The rows, or why the file cannot be used. */
  private load(): ExportRow[] | Exclude<SnapshotSourceKind, 'snapshot'> {
    const result = this.loadRows();
    this.options.log?.(snapshotReadLine(typeof result === 'string' ? result : 'snapshot', this.statted?.mtimeMs, this.statted?.size));
    return result;
  }

  private statted: { mtimeMs: number; size: number } | undefined;

  private loadRows(): ExportRow[] | Exclude<SnapshotSourceKind, 'snapshot'> {
    let mtimeMs: number;
    let size: number;
    this.statted = undefined;
    try {
      const st = fs.statSync(this.file);
      mtimeMs = st.mtimeMs;
      size = st.size;
      this.statted = { mtimeMs, size };
    } catch {
      return 'fallback:missing';
    }
    if (mtimeMs < this.lastWriteAt) {
      return 'fallback:stale';
    }
    if (this.options.reconcileEveryMs !== undefined && Date.now() - this.lastSpawnedAt >= this.options.reconcileEveryMs) {
      return 'fallback:reconcile';
    }
    // The same file (same mtime and size) parses to the same rows: reading it again would only repeat 10 MB of JSON.parse (bw-szyr.3).
    if (this.parsed?.mtimeMs === mtimeMs && this.parsed.size === size) {
      return this.parsed.rows;
    }
    try {
      const rows: ExportRow[] = [];
      for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
        if (!line.trim()) {
          continue;
        }
        const row = JSON.parse(line) as Record<string, unknown>;
        if (row._type !== undefined && row._type !== 'issue') {
          continue;
        }
        if (typeof row.id !== 'string' || typeof row.title !== 'string' || typeof row.status !== 'string') {
          throw new Unreadable(`row without id/title/status: ${line.slice(0, 80)}`);
        }
        rows.push(row as unknown as ExportRow);
      }
      this.parsed = { mtimeMs, size, rows };
      return rows;
    } catch {
      return 'fallback:unreadable';
    }
  }
}

function toIssue(raw: ExportRow): Issue {
  const dependencies = (raw.dependencies ?? []).map((d) => ({ dependsOnId: d.depends_on_id, type: d.type }));
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description,
    acceptanceCriteria: raw.acceptance_criteria,
    design: raw.design,
    notes: raw.notes,
    status: raw.status,
    priority: raw.priority,
    issueType: raw.issue_type,
    assignee: raw.assignee,
    parent: dependencies.find((d) => d.type === 'parent-child')?.dependsOnId,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    estimatedMinutes: estimateOf(raw.estimated_minutes),
    closedAt: raw.closed_at,
    ...(typeof raw.comment_count === 'number' ? { commentCount: raw.comment_count } : {}),
    metadata: raw.metadata,
    labels: raw.labels,
    dependencies,
  };
}

const WRITES = ['addLabel', 'removeLabel', 'relabel', 'setMetadata', 'unsetMetadata', 'setStatus', 'appendNotes', 'updateText', 'addComment', 'close', 'reopen'] as const;

/**
 * `backend` with `onWrite` called just before each write is started, so a `SnapshotFileReader`
 * knows its file may be stale until bd re-exports. Wrap the backend every writer uses, not just the
 * one the views read through.
 */
export function notingWrites(backend: IssueBackend, onWrite: () => void): IssueBackend {
  const wrapped = Object.create(backend) as IssueBackend;
  for (const name of WRITES) {
    (wrapped as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
      onWrite();
      return (backend[name] as (...a: unknown[]) => Promise<void>)(...args);
    };
  }
  return wrapped;
}

const DEFAULT_EXPORT_FILE = 'issues.jsonl';

/** Whether bd keeps the snapshot fresh in this workspace, and where it writes it. Unknown counts as off. */
export async function readExportConfig(run: BdRunner, root: string, env?: EnvProvider, beadsDir: string = path.join(root, '.beads')): Promise<{ auto: boolean; file: string }> {
  const get = async (key: string): Promise<string | undefined> => {
    try {
      return (await run(['config', 'get', key], root, undefined, await env?.())).stdout.trim();
    } catch {
      return undefined;
    }
  };
  const [auto, file] = [await get('export.auto'), await get('export.path')];
  return { auto: auto === 'true', file: path.join(beadsDir, file || DEFAULT_EXPORT_FILE) };
}

/**
 * Turn the snapshot on. `bd config set` writes the workspace's config.yaml, which is usually
 * tracked, so this only ever runs when the user asks for it. The 1 s interval is because the
 * default 60 s throttle leaves the snapshot behind every write inside the window.
 * In Stealth (bw-dfsv.3) that config.yaml is the one inside the excluded `.beads/` or, with the outside store, the one
 * under `~/.beadweaver/stores/` (BEADS_DIR comes in through `env`): never a tracked file, so nothing here reaches the repo.
 */
export async function enableExport(run: BdRunner, root: string, env?: EnvProvider): Promise<void> {
  await run(['config', 'set', 'export.auto', 'true'], root, undefined, await env?.());
  await run(['config', 'set', 'export.interval', '1s'], root, undefined, await env?.());
}
