/**
 * The session registry (docs/design/dispatch-views.md §4.6): one terminal named `bead <id>` per
 * launched bead. It opens, focuses and lists them, re-associates ones that already exist in the
 * window by name (`adopt`, run on activation), and emits change and session-ended events.
 * No `vscode` import — the window is a port (TerminalWindow), implemented in extension.ts.
 */

import { AttachResult, MessageResult, SessionControl, SessionInfo, StopResult } from '../backend/types';
import type { SessionEndCause } from './sessionEndLog';

/**
 * How a session's process ended: its exit status and the file its output was saved to (bw-rdcs.18). The background mode
 * bw-eptd.7 removed used to report both; a terminal session's end carries the command's exit code and the tail of its
 * output when VS Code gives them (bw-anmf), and neither when it does not.
 */
export interface SessionExit {
  code?: number;
  log?: string;
}

export interface SessionTerminal {
  readonly name: string;
  show(): void;
  /** Hide the terminal panel if this terminal is the one showing (bw-eptd.2: Hide session); the process keeps running. */
  hide(): void;
  sendText(text: string): void;
  /** Close the terminal (its process with it). */
  dispose(): void;
  /** The shell's pid; undefined until it starts (or for a terminal with no process). */
  readonly processId?: PromiseLike<number | undefined>;
}

/** Shell pids recorded at `open`, kept across a window reload (workspaceState) so `adopt` can tell a surviving shell from a revived one. */
export interface PidStore {
  get(beadId: string): number | undefined;
  set(beadId: string, pid: number | undefined): void;
}

export interface Unsubscribe {
  dispose(): void;
}

/** The slice of `vscode.window` the registry uses. */
export interface TerminalWindow<T extends SessionTerminal = SessionTerminal> {
  readonly terminals: readonly T[];
  /** `hideFromUser` (bw-eptd.2): the process runs as normal, but the terminal is not surfaced until `show()`. */
  create(options: { name: string; cwd?: string; hideFromUser?: boolean }): T;
  /** `exit` is the terminal's `exitStatus.code` when VS Code reports one (bw-anmf); undefined otherwise. */
  onDidClose(cb: (t: T, exit?: SessionExit) => void): Unsubscribe;
  /**
   * The shell command in a terminal finished (needs shell integration; otherwise only closing is seen). `exit` carries the
   * command's exit code when shell integration reports one, and the file its tail of output was saved to (bw-anmf).
   */
  onDidEndCommand(cb: (t: T, exit?: SessionExit) => void): Unsubscribe;
}

/** Receives one call per session end (bw-vwjf); `code` is the exit code when VS Code reported one. */
export type SessionEndSink = (end: { bead: string; code?: number; cause: SessionEndCause }) => void;

const PREFIX = 'bead ';

/** The bead id in a terminal named `bead <id>`; undefined for any other name (including a bare `bead `). */
export function beadIdOfTerminalName(name: string): string | undefined {
  if (!name.startsWith(PREFIX)) {
    return undefined;
  }
  const id = name.slice(PREFIX.length);
  return id !== '' && !/\s/.test(id) ? id : undefined;
}

export class SessionRegistry<T extends SessionTerminal = SessionTerminal> implements SessionControl {
  private readonly byBead = new Map<string, T>();
  /** The `handoff_at` each bead's session last reported through `handoffWritten`, so one handoff is reported once (bw-eptd.2). */
  private readonly handedOff = new Map<string, string>();
  /** Beads whose current session has been reported ended, so command-end then close fires once. */
  private readonly ended = new Set<string>();
  private readonly endedListeners: Array<(beadId: string, exit?: SessionExit, reason?: 'stopped') => void> = [];
  private readonly changeListeners: Array<() => void> = [];
  private readonly subscriptions: Unsubscribe[];

  /** @param cwd default terminal directory, used when `open` is given none */
  constructor(
    private readonly window: TerminalWindow<T>,
    private readonly cwd: () => string | undefined,
    private readonly pids?: PidStore,
    /** Where each session end is logged with its cause (bw-vwjf); the extension adds the session id and writes the log. */
    private readonly endSink?: SessionEndSink,
    /** The line actually typed for a bead's session command: the OS boundary's launcher around it (bw-dhns.6). */
    private readonly line: (beadId: string, command: string, cwd: string | undefined) => string = (_beadId, command) => command,
  ) {
    this.subscriptions = [
      window.onDidClose((t, exit) => this.forget(t, exit)),
      window.onDidEndCommand((t, exit) => this.commandEnded(t, exit)),
    ];
  }

  /**
   * Fires once per session, when its command finishes, its terminal closes, or `stop` (bw-vbvr) soft-cancels it.
   * `reason` is `'stopped'` only for the last of those: the caller must not re-run verify (and so the retry chain)
   * for an end the human asked for, same as it does for every other end.
   */
  onSessionEnded(cb: (beadId: string, exit?: SessionExit, reason?: 'stopped') => void): void {
    this.endedListeners.push(cb);
  }

  /** Fires when the live list or the set of focusable terminals changes. */
  onDidChange(cb: () => void): void {
    this.changeListeners.push(cb);
  }

  /**
   * Register `bead <id>` terminals already in the window (after a reload); returns the ids
   * registered. bw-avdy measured in a normal (non-test-harness) window: after Developer: Reload
   * Window the terminal keeps its shell pid and its process, after a full quit it comes back with a
   * fresh shell and the process is gone. So a terminal is live only if its shell pid is the one
   * recorded at `open`; anything else is reported ended (still focusable). A surviving shell does
   * not prove claude is still its child -- an exit while the window was reloading is not seen.
   */
  async adopt(): Promise<string[]> {
    const adopted: string[] = [];
    const stale: string[] = [];
    for (const t of this.window.terminals) {
      const id = beadIdOfTerminalName(t.name);
      if (id !== undefined && ![...this.byBead.values()].includes(t)) {
        this.byBead.set(id, t);
        adopted.push(id);
        const pid = await t.processId;
        if (pid === undefined || pid !== this.pids?.get(id)) {
          stale.push(id);
        }
      }
    }
    stale.forEach((id) => this.end(id, undefined, undefined, 'process-exit'));
    return adopted;
  }

  /**
   * Opens the bead's session terminal hidden (bw-eptd.2): it runs, but nothing appears until Show session asks for it.
   * A terminal the bead already had is replaced: disposed without reporting an end, since the new session takes over
   * its place (a resume, a retry, or Show session rebuilding one).
   * @param cwd overrides the default directory, e.g. a held bead's `git_worktree_path` on relaunch
   */
  open(beadId: string, command: string, cwd?: string): void {
    const previous = this.byBead.get(beadId);
    const terminal = this.window.create({ name: `${PREFIX}${beadId}`, cwd: cwd ?? this.cwd(), hideFromUser: true });
    this.byBead.set(beadId, terminal);
    if (previous !== undefined && !this.ended.has(beadId)) {
      this.endSink?.({ bead: beadId, cause: 'replace' });
    }
    this.ended.delete(beadId);
    previous?.dispose();
    void terminal.processId?.then((pid) => this.pids?.set(beadId, pid));
    terminal.sendText(this.line(beadId, command, cwd ?? this.cwd()));
    this.changed();
  }

  /**
   * A plain visible terminal running `command` in `cwd` (Explain the cost, bw-uzkw.4). Deliberately not registered as the
   * bead's session: it is not named `bead <id>` (so `adopt` ignores it) and its end reports nothing, so closing it
   * triggers no push or verify.
   */
  openPlain(beadId: string, command: string, cwd?: string): void {
    const terminal = this.window.create({ name: `explain ${beadId}`, cwd: cwd ?? this.cwd() });
    terminal.show();
    terminal.sendText(command);
  }

  /** Show session (bw-eptd.2): reveals the bead's live session terminal; false when it has none. */
  show(beadId: string): boolean {
    const terminal = this.byBead.get(beadId);
    if (terminal === undefined || this.ended.has(beadId)) {
      return false;
    }
    terminal.show();
    return true;
  }

  /** Hide session (bw-eptd.2): puts the bead's live session terminal back out of sight; it keeps running. False when it has none. */
  hide(beadId: string): boolean {
    const terminal = this.byBead.get(beadId);
    if (terminal === undefined || this.ended.has(beadId)) {
      return false;
    }
    terminal.hide();
    return true;
  }

  /**
   * An interactive claude stays at its prompt after the handoff, so nothing exits (bw-zfkb.3): the handoff record is what
   * the caller verifies on. Called with the bead's `handoff_at` and `dispatch_started_at`; returns true, once per
   * `handoff_at`, when the handoff is at or after the launch stamp and the bead has a live terminal session. The session
   * itself is left running, out of sight (bw-eptd.2): no `/exit`, so a failed check, a Send back or a conflict can go
   * into the same session; it is closed (`stop`) when the bead lands or is set aside. A missing or older `handoff_at`
   * (an earlier attempt's) or a missing stamp returns false.
   */
  handoffWritten(beadId: string, handoffAt: string | undefined, startedAt: string | undefined): boolean {
    const terminal = this.byBead.get(beadId);
    if (terminal === undefined || this.ended.has(beadId) || handoffAt === undefined || startedAt === undefined) {
      return false;
    }
    const h = Date.parse(handoffAt);
    const s = Date.parse(startedAt);
    if (Number.isNaN(h) || Number.isNaN(s) || h < s || this.handedOff.get(beadId) === handoffAt) {
      return false;
    }
    this.handedOff.set(beadId, handoffAt);
    return true;
  }

  focus(beadId: string): boolean {
    const terminal = this.byBead.get(beadId);
    terminal?.show();
    return terminal !== undefined;
  }

  /** `SessionControl.list` (bw-smgt.4): every live session, attachable (has a terminal) or not. */
  async list(): Promise<SessionInfo[]> {
    return this.liveSessions().map((beadId) => ({ beadId, attachable: this.byBead.has(beadId) }));
  }

  /** `SessionControl.attach` (bw-smgt.4): focuses a registered terminal, same as `focus`, wrapped with a reason when there is nothing to bring forward. */
  async attach(beadId: string): Promise<AttachResult> {
    if (this.focus(beadId)) {
      return { attached: true };
    }
    return { attached: false, reason: 'no-session', message: `${beadId} has no live session to attach to` };
  }

  /**
   * `SessionControl.stop` (bw-smgt.4): soft-cancel the bead's live session -- disposes its terminal --
   * without touching any bead field. Reports the session ended
   * itself rather than waiting on the close/exit callback, so the caller sees it at once; that
   * callback, when it does arrive, is a no-op (`end` is idempotent). Reported with reason `'stopped'`
   * (bw-vbvr) so `onSessionEnded` listeners can tell this deliberate end apart from a real exit and
   * skip the verify/retry chain that a lost session otherwise gets.
   */
  async stop(beadId: string): Promise<StopResult> {
    if (!this.isLive(beadId)) {
      return { stopped: false, reason: 'no-session', message: `${beadId} has no live session to stop` };
    }
    const terminal = this.byBead.get(beadId);
    this.end(beadId, undefined, 'stopped', 'stop');
    terminal?.dispose();
    return { stopped: true };
  }

  /** `SessionControl.message` (bw-smgt.4): types `text` into the bead's live terminal. */
  async message(beadId: string, text: string): Promise<MessageResult> {
    const terminal = this.byBead.get(beadId);
    if (terminal !== undefined && !this.ended.has(beadId)) {
      terminal.sendText(text);
      return { sent: true };
    }
    return { sent: false, reason: 'no-session', message: `${beadId} has no live session to message` };
  }

  /** Ids whose session has a terminal and has not ended. */
  liveSessions(): string[] {
    return [...this.byBead.keys()].filter((id) => !this.ended.has(id));
  }

  /** Ids whose session has a registered terminal that has not ended: the beads Attach can focus (bw-zfkb.5). */
  terminalSessions(): string[] {
    return [...this.byBead.keys()].filter((id) => !this.ended.has(id));
  }

  isLive(beadId: string): boolean {
    return this.byBead.has(beadId) && !this.ended.has(beadId);
  }

  /** The shell pid recorded for each live session terminal (bw-jaqs); a bead with none recorded is left out. */
  shellPids(): Map<string, number> {
    return new Map(
      this.liveSessions().flatMap((id): [string, number][] => {
        const pid = this.pids?.get(id);
        return pid === undefined ? [] : [[id, pid]];
      }),
    );
  }

  dispose(): void {
    this.subscriptions.forEach((s) => s.dispose());
  }

  private commandEnded(terminal: T, exit?: SessionExit): void {
    for (const [id, t] of this.byBead) {
      if (t === terminal) {
        this.end(id, exit, undefined, 'process-exit');
      }
    }
  }

  private forget(closed: T, exit?: SessionExit): void {
    for (const [id, t] of this.byBead) {
      if (t === closed) {
        this.byBead.delete(id);
        this.end(id, exit, undefined, 'window-close');
        this.changed();
      }
    }
  }

  private end(beadId: string, exit?: SessionExit, reason?: 'stopped', cause: SessionEndCause = 'process-exit'): void {
    if (!this.ended.has(beadId)) {
      this.ended.add(beadId);
      this.endSink?.({ bead: beadId, code: exit?.code, cause });
      this.endedListeners.forEach((cb) => cb(beadId, exit, reason));
      this.changed();
    }
  }

  private changed(): void {
    this.changeListeners.forEach((cb) => cb());
  }
}
