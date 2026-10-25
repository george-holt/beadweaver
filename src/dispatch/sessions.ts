/**
 * The session registry (docs/design/dispatch-views.md §4.6): one terminal named `bead <id>` per
 * launched bead. It opens, focuses and lists them, re-associates ones that already exist in the
 * window by name (`adopt`, run on activation), and emits change and session-ended events.
 * No `vscode` import — the window is a port (TerminalWindow), implemented in extension.ts.
 */

import * as path from 'path';
import { AttachResult, MessageResult, SessionControl, SessionInfo, StopResult } from '../backend/types';

/** How a background session's process ended (bw-rdcs.18): its exit status and the file its output was saved to. Absent for a terminal end. */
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
  onDidClose(cb: (t: T) => void): Unsubscribe;
  /** The shell command in a terminal finished (needs shell integration; otherwise only closing is seen). */
  onDidEndCommand(cb: (t: T) => void): Unsubscribe;
}

/**
 * Runs a session as a background process with no terminal; `onExit` fires once, whatever the exit code, with the status
 * (undefined when the process never started or was killed by a signal). With `logFile` its stdout and stderr are saved there (bw-rdcs.18).
 */
export interface ProcessRunner {
  /**
   * The optional returned controller lets `stop` (bw-smgt.4) end the process early; a runner that
   * cannot kill its own process (e.g. a minimal test double) returns none.
   */
  spawn(command: string, cwd: string, onExit: (code?: number) => void, logFile?: string): { kill(): void } | void;
}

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
  /** Beads with a background session (bw-rdcs.2), by start token: an exit from a superseded process is ignored. */
  private readonly processes = new Map<string, number>();
  /** The current background process's own kill controller, if its runner offered one (bw-smgt.4 `stop`); replaced on each `startProcess`. */
  private readonly processKillers = new Map<string, { kill(): void }>();
  private starts = 0;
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
    private readonly runner?: ProcessRunner,
    private readonly pids?: PidStore,
    /** Where background sessions save their output, one `<bead>.log` each (bw-rdcs.18); absent: output is discarded. */
    private readonly logDir?: string,
  ) {
    this.subscriptions = [
      window.onDidClose((t) => this.forget(t)),
      window.onDidEndCommand((t) => this.commandEnded(t)),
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
    stale.forEach((id) => this.end(id));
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
    this.ended.delete(beadId);
    previous?.dispose();
    void terminal.processId?.then((pid) => this.pids?.set(beadId, pid));
    terminal.sendText(command);
    this.changed();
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
   * Connect (bw-rdcs.8): a plain visible terminal running `command` in `cwd`. Deliberately not registered as the
   * bead's session: it is not named `bead <id>` (so `adopt` ignores it) and its end reports nothing, so closing it
   * triggers no push or verify.
   */
  connect(beadId: string, command: string, cwd?: string): void {
    const terminal = this.window.create({ name: `connect ${beadId}`, cwd: cwd ?? this.cwd() });
    terminal.show();
    terminal.sendText(command);
  }

  /** Run the session as a background process (no terminal); its exit reports the session ended. */
  startProcess(beadId: string, command: string, cwd: string): void {
    if (!this.runner) {
      throw new Error('no process runner configured');
    }
    const token = ++this.starts;
    this.processes.set(beadId, token);
    this.ended.delete(beadId);
    const log = this.logDir === undefined ? undefined : path.join(this.logDir, `${beadId}.log`);
    const handle = this.runner.spawn(
      command,
      cwd,
      (code) => {
        if (this.processes.get(beadId) === token) {
          this.end(beadId, { code, log });
        }
      },
      log,
    );
    if (handle) {
      this.processKillers.set(beadId, handle);
    } else {
      this.processKillers.delete(beadId);
    }
    this.changed();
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
    if (this.processes.has(beadId) && !this.ended.has(beadId)) {
      return { attached: false, reason: 'not-attachable', message: `${beadId}'s session is running in the background, with no terminal to bring to the front` };
    }
    return { attached: false, reason: 'no-session', message: `${beadId} has no live session to attach to` };
  }

  /**
   * `SessionControl.stop` (bw-smgt.4): soft-cancel the bead's live session -- disposes its terminal
   * or kills its background process -- without touching any bead field. Reports the session ended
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
    const killer = this.processKillers.get(beadId);
    this.end(beadId, undefined, 'stopped');
    terminal?.dispose();
    killer?.kill();
    return { stopped: true };
  }

  /** `SessionControl.message` (bw-smgt.4): types `text` into the bead's live terminal; a background session has no stdin channel to use. */
  async message(beadId: string, text: string): Promise<MessageResult> {
    const terminal = this.byBead.get(beadId);
    if (terminal !== undefined && !this.ended.has(beadId)) {
      terminal.sendText(text);
      return { sent: true };
    }
    if (this.processes.has(beadId) && !this.ended.has(beadId)) {
      return { sent: false, reason: 'not-interactive', message: `${beadId}'s session is running in the background, with no terminal to type into` };
    }
    return { sent: false, reason: 'no-session', message: `${beadId} has no live session to message` };
  }

  /** Ids whose session has a terminal and has not ended. */
  liveSessions(): string[] {
    return [...new Set([...this.byBead.keys(), ...this.processes.keys()])].filter((id) => !this.ended.has(id));
  }

  /** Ids whose session has a registered terminal that has not ended: the beads Attach can focus (bw-zfkb.5). */
  terminalSessions(): string[] {
    return [...this.byBead.keys()].filter((id) => !this.ended.has(id));
  }

  isLive(beadId: string): boolean {
    return (this.byBead.has(beadId) || this.processes.has(beadId)) && !this.ended.has(beadId);
  }

  dispose(): void {
    this.subscriptions.forEach((s) => s.dispose());
  }

  private commandEnded(terminal: T): void {
    for (const [id, t] of this.byBead) {
      if (t === terminal) {
        this.end(id);
      }
    }
  }

  private forget(closed: T): void {
    for (const [id, t] of this.byBead) {
      if (t === closed) {
        this.byBead.delete(id);
        this.end(id);
        this.changed();
      }
    }
  }

  private end(beadId: string, exit?: SessionExit, reason?: 'stopped'): void {
    if (!this.ended.has(beadId)) {
      this.ended.add(beadId);
      this.processKillers.delete(beadId);
      this.endedListeners.forEach((cb) => cb(beadId, exit, reason));
      this.changed();
    }
  }

  private changed(): void {
    this.changeListeners.forEach((cb) => cb());
  }
}
