/**
 * The session registry (docs/design/dispatch-views.md §4.6): one terminal named `bead <id>` per
 * launched bead. It opens, focuses and lists them, re-associates ones that already exist in the
 * window by name (`adopt`, run on activation), and emits change and session-ended events.
 * No `vscode` import — the window is a port (TerminalWindow), implemented in extension.ts.
 */

import * as path from 'path';

/** How a background session's process ended (bw-rdcs.18): its exit status and the file its output was saved to. Absent for a terminal end. */
export interface SessionExit {
  code?: number;
  log?: string;
}

export interface SessionTerminal {
  readonly name: string;
  show(): void;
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
  create(options: { name: string; cwd?: string }): T;
  onDidClose(cb: (t: T) => void): Unsubscribe;
  /** The shell command in a terminal finished (needs shell integration; otherwise only closing is seen). */
  onDidEndCommand(cb: (t: T) => void): Unsubscribe;
}

/**
 * Runs a session as a background process with no terminal; `onExit` fires once, whatever the exit code, with the status
 * (undefined when the process never started or was killed by a signal). With `logFile` its stdout and stderr are saved there (bw-rdcs.18).
 */
export interface ProcessRunner {
  spawn(command: string, cwd: string, onExit: (code?: number) => void, logFile?: string): void;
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

export class SessionRegistry<T extends SessionTerminal = SessionTerminal> {
  private readonly byBead = new Map<string, T>();
  /** Connect… terminals (bw-kpdn), by bead id, so a second Connect finds and focuses the first instead of opening another. */
  private readonly connectByBead = new Map<string, T>();
  /** Beads with a background session (bw-rdcs.2), by start token: an exit from a superseded process is ignored. */
  private readonly processes = new Map<string, number>();
  private starts = 0;
  /** How long after `/exit` a handed-off terminal is left to wind down before it is disposed (bw-zfkb.3). */
  closeGraceMs = 5000;
  /** Beads whose current session has been reported ended, so command-end then close fires once. */
  private readonly ended = new Set<string>();
  private readonly endedListeners: Array<(beadId: string, exit?: SessionExit) => void> = [];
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

  /** Fires once per session, when its command finishes or its terminal closes. */
  onSessionEnded(cb: (beadId: string, exit?: SessionExit) => void): void {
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

  /** @param cwd overrides the default directory, e.g. a held bead's `git_worktree_path` on relaunch */
  open(beadId: string, command: string, cwd?: string): void {
    const terminal = this.window.create({ name: `${PREFIX}${beadId}`, cwd: cwd ?? this.cwd() });
    this.byBead.set(beadId, terminal);
    this.ended.delete(beadId);
    void terminal.processId?.then((pid) => this.pids?.set(beadId, pid));
    terminal.show();
    terminal.sendText(command);
    this.changed();
  }

  /**
   * Connect (bw-rdcs.8): a plain visible terminal running `command` in `cwd`. Deliberately not registered as the
   * bead's session: it is not named `bead <id>` (so `adopt` ignores it) and its end reports nothing, so closing it
   * triggers no push or verify.
   */
  connect(beadId: string, command: string, cwd: string): void {
    const terminal = this.window.create({ name: `connect ${beadId}`, cwd });
    this.connectByBead.set(beadId, terminal);
    terminal.show();
    terminal.sendText(command);
  }

  /**
   * Connect… (bw-kpdn): focuses the bead's already-open Connect terminal and returns true, opening nothing; returns
   * false (nothing shown, nothing changed) when none is open, so the caller knows to call `connect`.
   */
  focusConnect(beadId: string): boolean {
    const terminal = this.connectByBead.get(beadId);
    terminal?.show();
    return terminal !== undefined;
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
    this.runner.spawn(
      command,
      cwd,
      (code) => {
        if (this.processes.get(beadId) === token) {
          this.end(beadId, { code, log });
        }
      },
      log,
    );
    this.changed();
  }

  /**
   * An interactive claude stays at its prompt after the handoff, so nothing exits (bw-zfkb.3): the handoff record is the
   * end. Called with the bead's `handoff_at` and `dispatch_started_at`; when the handoff is at or after the launch stamp
   * and the bead has a live terminal session, reports it ended (once), sends `/exit`, and disposes the terminal after
   * `closeGraceMs`. A missing or older `handoff_at` (an earlier attempt's) or a missing stamp does nothing. Returns whether it ended the session.
   */
  handoffWritten(beadId: string, handoffAt: string | undefined, startedAt: string | undefined): boolean {
    const terminal = this.byBead.get(beadId);
    if (terminal === undefined || this.ended.has(beadId) || handoffAt === undefined || startedAt === undefined) {
      return false;
    }
    const h = Date.parse(handoffAt);
    const s = Date.parse(startedAt);
    if (Number.isNaN(h) || Number.isNaN(s) || h < s) {
      return false;
    }
    this.end(beadId);
    terminal.sendText('/exit');
    setTimeout(() => terminal.dispose(), this.closeGraceMs);
    return true;
  }

  focus(beadId: string): boolean {
    const terminal = this.byBead.get(beadId);
    terminal?.show();
    return terminal !== undefined;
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
    for (const [id, t] of this.connectByBead) {
      if (t === closed) {
        this.connectByBead.delete(id);
      }
    }
  }

  private end(beadId: string, exit?: SessionExit): void {
    if (!this.ended.has(beadId)) {
      this.ended.add(beadId);
      this.endedListeners.forEach((cb) => cb(beadId, exit));
      this.changed();
    }
  }

  private changed(): void {
    this.changeListeners.forEach((cb) => cb());
  }
}
