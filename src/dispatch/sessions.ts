/**
 * The session registry (docs/design/dispatch-views.md §4.6): one terminal named `bead <id>` per
 * launched bead. It opens, focuses and lists them, re-associates ones that already exist in the
 * window by name (`adopt`, run on activation), and emits change and session-ended events.
 * No `vscode` import — the window is a port (TerminalWindow), implemented in extension.ts.
 */

export interface SessionTerminal {
  readonly name: string;
  show(): void;
  sendText(text: string): void;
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
  /** Beads whose current session has been reported ended, so command-end then close fires once. */
  private readonly ended = new Set<string>();
  private readonly endedListeners: Array<(beadId: string) => void> = [];
  private readonly changeListeners: Array<() => void> = [];
  private readonly subscriptions: Unsubscribe[];

  /** @param cwd default terminal directory, used when `open` is given none */
  constructor(
    private readonly window: TerminalWindow<T>,
    private readonly cwd: () => string | undefined,
  ) {
    this.subscriptions = [
      window.onDidClose((t) => this.forget(t)),
      window.onDidEndCommand((t) => this.commandEnded(t)),
    ];
  }

  /** Fires once per session, when its command finishes or its terminal closes. */
  onSessionEnded(cb: (beadId: string) => void): void {
    this.endedListeners.push(cb);
  }

  /** Fires when the live list or the set of focusable terminals changes. */
  onDidChange(cb: () => void): void {
    this.changeListeners.push(cb);
  }

  /** Register `bead <id>` terminals already in the window (after a reload); returns the ids registered. */
  adopt(): string[] {
    const adopted: string[] = [];
    for (const t of this.window.terminals) {
      const id = beadIdOfTerminalName(t.name);
      if (id !== undefined && ![...this.byBead.values()].includes(t)) {
        this.byBead.set(id, t);
        this.ended.delete(id);
        adopted.push(id);
      }
    }
    if (adopted.length > 0) {
      this.changed();
    }
    return adopted;
  }

  /** @param cwd overrides the default directory, e.g. a held bead's `git_worktree_path` on relaunch */
  open(beadId: string, command: string, cwd?: string): void {
    const terminal = this.window.create({ name: `${PREFIX}${beadId}`, cwd: cwd ?? this.cwd() });
    this.byBead.set(beadId, terminal);
    this.ended.delete(beadId);
    terminal.show();
    terminal.sendText(command);
    this.changed();
  }

  focus(beadId: string): boolean {
    const terminal = this.byBead.get(beadId);
    terminal?.show();
    return terminal !== undefined;
  }

  /** Ids whose session has a terminal and has not ended. */
  liveSessions(): string[] {
    return [...this.byBead.keys()].filter((id) => !this.ended.has(id));
  }

  isLive(beadId: string): boolean {
    return this.byBead.has(beadId) && !this.ended.has(beadId);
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

  private end(beadId: string): void {
    if (!this.ended.has(beadId)) {
      this.ended.add(beadId);
      this.endedListeners.forEach((cb) => cb(beadId));
      this.changed();
    }
  }

  private changed(): void {
    this.changeListeners.forEach((cb) => cb());
  }
}
