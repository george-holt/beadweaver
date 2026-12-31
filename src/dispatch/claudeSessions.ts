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
  /** With `waiting`, the kind of dialog open on screen (`input needed`, `permission prompt`, ...); unset when the file has none. */
  waitingFor?: string;
  /**
   * When the reader first saw this session `idle` in an unbroken run (ms since epoch). Set by `ClaudeSessionReader`,
   * never by the file: Claude's file carries no timestamp for a status change (bw-dxyw).
   */
  idleSince?: number;
}

/** How long a session must read `idle` before it counts as stopped, so the gap between two turns is not a stop (bw-dxyw). */
export const IDLE_GRACE_MS = 30_000;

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
  return { pid: o.pid, sessionId: o.sessionId, cwd: o.cwd, status, ...(typeof o.waitingFor === 'string' ? { waitingFor: o.waitingFor } : {}) };
}

/**
 * `waitingFor` values that mean a tool call is put to the user right now. Claude Code writes that call's transcript row
 * only once it is answered, unless a PreToolUse hook made it write sooner (2.1.358, bw-ptue), so the transcript cannot
 * overrule these.
 */
const ASKING: readonly string[] = ['input needed', 'permission prompt', 'sandbox request', 'worker request'];

/** A `<pid>.<hash>.key` file, which Claude Code writes at launch. Its content is a secret and is never read. */
export interface LaunchKey {
  pid: number;
  /** The file's mtime (ms since epoch): when the process was launched. */
  writtenAt: number;
}

/** The sessions directory and the process table. */
export interface SessionFiles {
  /** Every file in the directory; throws when it cannot be read. */
  read(): Array<{ name: string; text: string }>;
  /** Every launch key file, by name and mtime only. Absent: no session is ever seen as stuck at start-up. */
  keys?(): LaunchKey[];
  isAlive(pid: number): boolean;
}

/** How long a launched process may go without a status file before it counts as stopped at start-up (bw-jaqs). */
export const STARTUP_GRACE_MS = 60_000;

export class ClaudeSessionReader {
  private current: ClaudeSession[] = [];
  private signature = '[]';
  private readonly listeners: Array<() => void> = [];

  /** `idleSince` per session id, kept only while the session keeps reading `idle`. */
  private readonly idle = new Map<string, number>();

  constructor(
    private readonly files: SessionFiles,
    private readonly now: () => number = Date.now,
  ) {}

  onDidChange(cb: () => void): void {
    this.listeners.push(cb);
  }

  /** The sessions as of the last `refresh`. */
  sessions(): readonly ClaudeSession[] {
    return this.current;
  }

  private launches: LaunchKey[] = [];

  /**
   * Live processes that wrote a launch key and, `STARTUP_GRACE_MS` on, still no status file (bw-jaqs): held on their
   * terminal before their first turn. As of the last `refresh`; which bead each belongs to is `StartupWatch`'s.
   */
  unstarted(): readonly LaunchKey[] {
    return this.launches;
  }

  /**
   * Re-read the directory; fires onDidChange when the live set or a status differs from last time, and once a minute
   * while a launch is stuck, so the age a row shows stays true.
   */
  refresh(): void {
    let found: ClaudeSession[] = [];
    let launches: LaunchKey[] = [];
    const at = this.now();
    try {
      const files = this.files.read().filter((f) => f.name.endsWith('.json'));
      // By file name, so a status file this build cannot parse still counts as written.
      const written = new Set(files.map((f) => f.name));
      found = files.map((f) => parseSessionFile(f.text)).filter((s): s is ClaudeSession => s !== undefined && this.files.isAlive(s.pid));
      launches = (this.files.keys?.() ?? []).filter((k) => !written.has(`${k.pid}.json`) && at - k.writtenAt >= STARTUP_GRACE_MS && this.files.isAlive(k.pid));
    } catch {
      found = [];
      launches = [];
    }
    this.launches = launches.sort((a, b) => a.pid - b.pid);
    found.sort((a, b) => a.pid - b.pid);
    const seen = new Set<string>();
    for (const s of found) {
      if (s.status === 'idle') {
        seen.add(s.sessionId);
        const since = this.idle.get(s.sessionId) ?? at;
        this.idle.set(s.sessionId, since);
        s.idleSince = since;
      }
    }
    for (const id of [...this.idle.keys()]) {
      if (!seen.has(id)) {
        this.idle.delete(id);
      }
    }
    const ages = this.launches.map((k) => `${k.pid}:${Math.floor((at - k.writtenAt) / 60_000)}`);
    const signature = ages.length === 0 ? JSON.stringify(found) : JSON.stringify([found, ages]);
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
  /** Given, `stopped` holds the beads whose session has read `idle` for `IDLE_GRACE_MS` by `now`; `idleLeftMs` the soonest remaining grace. */
  idle?: { now: number; graceMs?: number },
  /**
   * bw-tagp: for a session reading `waiting`, whether its transcript ends on an assistant turn. `false` is a turn that
   * died mid-request (nothing was asked), so the bead counts as stopped, not waiting; undefined counts as asked.
   */
  asked?: (s: ClaudeSession) => boolean | undefined,
): { live: Set<string>; working: Set<string>; waiting: Set<string>; shown: Set<string>; stopped: Set<string>; deadTurn: Set<string>; idleLeftMs: number } {
  const live = new Set<string>();
  const working = new Set<string>();
  const waiting = new Set<string>();
  const stopped = new Set<string>();
  const deadTurn = new Set<string>();
  let idleLeftMs = Infinity;
  const graceMs = idle?.graceMs ?? IDLE_GRACE_MS;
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
      // bw-ktkn: `shell` is a turn that ended with a background shell running; the session is woken by its own task
      // notification, so it is mid-work, not waiting on the user (reverses bw-bxru's "only busy is working").
      if (s.status === 'busy' || s.status === 'shell') {
        working.add(bead.id);
      } else if (s.status === 'waiting') {
        if (!ASKING.includes(s.waitingFor ?? '') && asked?.(s) === false) {
          stopped.add(bead.id);
          deadTurn.add(bead.id);
        } else {
          waiting.add(bead.id);
        }
      } else if (s.status === 'idle' && idle !== undefined && s.idleSince !== undefined) {
        // bw-dxyw: idle for the whole grace is a stop, not the gap between two turns.
        const left = s.idleSince + graceMs - idle.now;
        if (left <= 0) {
          stopped.add(bead.id);
        } else {
          idleLeftMs = Math.min(idleLeftMs, left);
        }
      }
    }
  }
  return { live, working, waiting, shown, stopped, deadTurn, idleLeftMs };
}
