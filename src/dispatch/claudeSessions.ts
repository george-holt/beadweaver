/**
 * Claude Code's own session files (docs/design/dispatch-views.md §4.6): `<config dir>/sessions/<pid>.json`
 * (`claudeSessionsDir()`: under `CLAUDE_CONFIG_DIR`, else `~/.claude`),
 * one per running session. They say whether a session is alive and whether it is working, which a
 * `bead <id>` terminal cannot. The format is Claude Code's internal one, not ours: anything that does
 * not parse is skipped, so the cockpit falls back to the terminal registry. No `vscode` import: the
 * directory and the process table are a port (SessionFiles).
 */

import { Issue } from '../backend/types';

/** `status` as Claude Code writes it (observed in the 2.1.287 bundle: busy | shell | idle | waiting). */
export type ClaudeStatus = 'busy' | 'shell' | 'idle' | 'waiting';
const STATUSES: readonly string[] = ['busy', 'shell', 'idle', 'waiting'];

export interface ClaudeSession {
  pid: number;
  sessionId: string;
  cwd: string;
  /** Unset when the file has none, or one this build does not know. */
  status?: ClaudeStatus;
}

/** Undefined for anything that is not a recognisable session file; never throws. */
export function parseSessionFile(text: string): ClaudeSession | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.pid !== 'number' || typeof o.sessionId !== 'string' || typeof o.cwd !== 'string') {
    return undefined;
  }
  const status = typeof o.status === 'string' && STATUSES.includes(o.status) ? (o.status as ClaudeStatus) : undefined;
  return { pid: o.pid, sessionId: o.sessionId, cwd: o.cwd, status };
}

/** The sessions directory and the process table. */
export interface SessionFiles {
  /** Every file in the directory; throws when it cannot be read. */
  read(): Array<{ name: string; text: string }>;
  isAlive(pid: number): boolean;
}

export class ClaudeSessionReader {
  private current: ClaudeSession[] = [];
  private signature = '[]';
  private readonly listeners: Array<() => void> = [];

  constructor(private readonly files: SessionFiles) {}

  onDidChange(cb: () => void): void {
    this.listeners.push(cb);
  }

  /** The sessions as of the last `refresh`. */
  sessions(): readonly ClaudeSession[] {
    return this.current;
  }

  /** Re-read the directory; fires onDidChange when the live set or a status differs from last time. */
  refresh(): void {
    let found: ClaudeSession[] = [];
    try {
      found = this.files
        .read()
        .filter((f) => f.name.endsWith('.json'))
        .map((f) => parseSessionFile(f.text))
        .filter((s): s is ClaudeSession => s !== undefined && this.files.isAlive(s.pid));
    } catch {
      found = [];
    }
    found.sort((a, b) => a.pid - b.pid);
    const signature = JSON.stringify(found);
    this.current = found;
    if (signature !== this.signature) {
      this.signature = signature;
      this.listeners.forEach((cb) => cb());
    }
  }
}

const normalizePath = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * Which beads have a live Claude session, and which of those are working, or waiting on the human (`waiting`,
 * bw-eptd.2: the signal behind Needs You's `session-waiting` and its Show session notification). A session belongs
 * to the open bead that carries its `claude_session_id`, else its `dispatch_session` (bw-eptd.6), else the one whose
 * `git_worktree_path` is its cwd.
 * `shown` (bw-mzcx): the beads whose own `dispatch_session` is running somewhere, in a terminal or a VS Code
 * Claude window alike, so Connect (`claude --resume` of that id) would only open a second copy of it.
 */
export function attributeSessions(
  sessions: readonly ClaudeSession[],
  issues: readonly Issue[],
): { live: Set<string>; working: Set<string>; waiting: Set<string>; shown: Set<string> } {
  const live = new Set<string>();
  const working = new Set<string>();
  const waiting = new Set<string>();
  const shown = new Set<string>();
  const open = issues.filter((i) => i.status !== 'closed');
  for (const s of sessions) {
    const own = open.find((i) => String(i.metadata?.dispatch_session ?? '').trim() === s.sessionId);
    if (own) {
      shown.add(own.id);
    }
    const cwd = normalizePath(s.cwd);
    // bw-eptd.6: after its Submit a manual /bead session no longer carries claude_session_id, and its cwd is usually the
    // main checkout, but its claim stamped dispatch_session: that keeps it attributed while it stays open.
    const bead =
      open.find((i) => i.metadata?.claude_session_id === s.sessionId) ??
      own ??
      open.find((i) => typeof i.metadata?.git_worktree_path === 'string' && normalizePath(i.metadata.git_worktree_path) === cwd);
    if (bead) {
      live.add(bead.id);
      if (s.status === 'busy') {
        working.add(bead.id);
      } else if (s.status === 'waiting') {
        waiting.add(bead.id);
      }
    }
  }
  return { live, working, waiting, shown };
}
