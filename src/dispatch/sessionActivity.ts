/**
 * Session activity tail (bw-jzjz.1): what a live dispatched bead's own transcript (bw-eekp,
 * `views/sessionOutput.ts`) says it is doing right now -- the latest tool call's verb and target,
 * and when it last wrote anything -- kept fresh by watching the transcript file rather than
 * re-reading it on a timer. Pure parsing (`parseActivity`) plus a watcher whose `fs` and clock are
 * injected (`StallMonitor`'s pattern); no `vscode` import.
 */

import { Issue } from '../backend/types';
import { describe, transcriptPath } from '../views/sessionOutput';
import type { ClaudeSession } from './claudeSessions';
import { LABEL_RETRYING, LABEL_RUNNING, META_DISPATCH_SESSION, META_SESSION_ID } from './conventions';

export interface ActivityAction {
  verb: string;
  target: string;
}

/** How many of the latest tool calls a card shows (bw-hgdz): the newest rolls in on the ticker, the rest sit below it. */
export const RECENT_ACTIONS = 3;

export interface SessionActivity {
  /** Unset when the transcript has a tool call to show yet, or none at all. */
  latestAction?: ActivityAction;
  /** The last {@link RECENT_ACTIONS} tool calls, newest first (`latestAction` is the first); unset with it. */
  recentActions?: ActivityAction[];
  /** Epoch ms of the newest assistant/user row; unset when the transcript has no timestamped row. */
  lastOutputAt?: number;
}

interface Block {
  type?: string;
  name?: string;
  input?: Record<string, unknown>;
}
interface Row {
  type?: string;
  timestamp?: string;
  message?: { content?: string | Block[] };
}

/** A tool name reads as this verb on the card; anything else keeps its own name. */
const VERB_FOR: Record<string, string> = {
  Read: 'Reading',
  Edit: 'Editing',
  Write: 'Editing',
  NotebookEdit: 'Editing',
  Grep: 'Searching',
  Glob: 'Searching',
  Bash: 'Running',
  PowerShell: 'Running',
};

function blocksOf(r: Row): Block[] {
  const c = r.message?.content;
  return Array.isArray(c) ? c : [];
}

/**
 * The transcript's latest tool calls (verb + target) and the newest assistant/user row's time.
 * A trailing line still being written fails `JSON.parse` and is skipped, same as `renderTranscript`.
 * Text with no tool call yet sets `lastOutputAt` alone.
 */
export function parseActivity(text: string): SessionActivity {
  let lastOutputAt: number | undefined;
  const actions: Array<{ at: number; action: ActivityAction }> = [];
  for (const raw of text.split('\n')) {
    let row: Row;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) {
        continue; // `null`, a number, a string: valid JSON but not a row (bw-jztx.13)
      }
      row = parsed as Row;
    } catch {
      continue;
    }
    const when = row.timestamp === undefined ? NaN : Date.parse(row.timestamp);
    if (Number.isNaN(when)) {
      continue;
    }
    if (row.type === 'assistant' || row.type === 'user') {
      lastOutputAt = lastOutputAt === undefined || when > lastOutputAt ? when : lastOutputAt;
    }
    if (row.type !== 'assistant') {
      continue;
    }
    for (const b of blocksOf(row)) {
      if (typeof b === 'object' && b !== null && b.type === 'tool_use') {
        const name = typeof b.name === 'string' ? b.name : 'tool';
        const input = typeof b.input === 'object' && b.input !== null ? b.input : undefined;
        actions.push({ at: when, action: { verb: VERB_FOR[name] ?? name, target: describe(input) } });
      }
    }
  }
  // Stable by time, so of two calls with one timestamp the later line is the newer, as before.
  const recentActions = actions
    .map((a, n) => ({ ...a, n }))
    .sort((p, q) => p.at - q.at || p.n - q.n)
    .slice(-RECENT_ACTIONS)
    .reverse()
    .map((a) => a.action);
  return {
    ...(recentActions.length > 0 ? { latestAction: recentActions[0], recentActions } : {}),
    ...(lastOutputAt !== undefined ? { lastOutputAt } : {}),
  };
}

const nonBlank = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

/**
 * Transcript path per id, for every open bead that is live right now and either `dispatch-running`/`dispatch-retrying`
 * (its worktree + `dispatch_session`) or carries a manual `/bead` session's `claude_session_id` (bw-jztr). The manual
 * transcript lives under the cwd that session started in, usually the main checkout, not the bead's worktree:
 * Claude Code's own live-session file (`claudeSessions.ts`) is what records that cwd, so a manual bead whose
 * session has no live file gets no path.
 */
export function liveTranscriptPaths(
  issues: readonly Issue[],
  live: ReadonlySet<string>,
  configDir: string,
  sessions: ReadonlyArray<Pick<ClaudeSession, 'sessionId' | 'cwd'>> = [],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of issues) {
    if (i.status === 'closed' || !live.has(i.id)) {
      continue;
    }
    const labels = i.labels ?? [];
    if (labels.includes(LABEL_RUNNING) || labels.includes(LABEL_RETRYING)) {
      const worktree = nonBlank(i.metadata?.git_worktree_path);
      const session = nonBlank(i.metadata?.[META_DISPATCH_SESSION]);
      if (worktree !== undefined && session !== undefined) {
        out.set(i.id, transcriptPath(configDir, worktree, session));
      }
      continue;
    }
    const manual = nonBlank(i.metadata?.[META_SESSION_ID]);
    const cwd = manual === undefined ? undefined : sessions.find((s) => s.sessionId === manual)?.cwd;
    if (manual !== undefined && cwd !== undefined) {
      out.set(i.id, transcriptPath(configDir, cwd, manual));
    }
  }
  return out;
}

export interface SessionActivityFs {
  readFileSync(path: string): string;
  watchFile(path: string, listener: () => void): void;
  unwatchFile(path: string): void;
}

export interface SessionActivityClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Coalesce window (bw-jzjz.1 AC2): a burst of file-change notifications yields at most one re-read this often. */
export const COALESCE_MS = 1500;

interface Entry {
  path: string;
  timer?: unknown;
}

/**
 * Watches the transcript of every live dispatched bead, re-reading (coalesced to {@link COALESCE_MS})
 * on each change and firing `onDidChange` with the fresh `snapshot()`. `sync` is idempotent and cheap
 * to call on every refresh: it starts watching ids newly present (or whose path changed), and stops
 * watching ids no longer passed in, dropping their activity.
 */
export class SessionActivityWatcher {
  private readonly entries = new Map<string, Entry>();
  private readonly activity = new Map<string, SessionActivity>();
  private readonly listeners: Array<() => void> = [];

  constructor(private readonly fs: SessionActivityFs, private readonly clock: SessionActivityClock) {}

  snapshot(): ReadonlyMap<string, SessionActivity> {
    return this.activity;
  }

  onDidChange(cb: () => void): void {
    this.listeners.push(cb);
  }

  /** `id -> transcript path` for every bead to watch right now ({@link liveTranscriptPaths}). */
  sync(live: ReadonlyMap<string, string>): void {
    for (const id of [...this.entries.keys()]) {
      if (live.get(id) !== this.entries.get(id)?.path) {
        this.stop(id);
      }
    }
    for (const [id, path] of live) {
      if (!this.entries.has(id)) {
        this.start(id, path);
      }
    }
  }

  dispose(): void {
    for (const id of [...this.entries.keys()]) {
      this.stop(id);
    }
  }

  private start(id: string, path: string): void {
    this.entries.set(id, { path });
    this.fs.watchFile(path, () => this.schedule(id, path));
    this.read(id, path);
  }

  private stop(id: string): void {
    const entry = this.entries.get(id);
    if (entry === undefined) {
      return;
    }
    this.fs.unwatchFile(entry.path);
    if (entry.timer !== undefined) {
      this.clock.clearTimeout(entry.timer);
    }
    this.entries.delete(id);
    this.activity.delete(id);
  }

  /** At most one read per {@link COALESCE_MS}: a change while one is already pending is dropped, since the
   * pending read will pick up whatever is on disk once it fires -- the latest write wins either way. */
  private schedule(id: string, path: string): void {
    const entry = this.entries.get(id);
    if (entry === undefined || entry.timer !== undefined) {
      return;
    }
    entry.timer = this.clock.setTimeout(() => {
      entry.timer = undefined;
      this.read(id, path);
    }, COALESCE_MS);
  }

  private read(id: string, path: string): void {
    let text: string;
    try {
      text = this.fs.readFileSync(path);
    } catch {
      return;
    }
    this.activity.set(id, parseActivity(text));
    this.listeners.forEach((l) => l());
  }
}
