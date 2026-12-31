/**
 * Which bead a launch with no status file belongs to (bw-jaqs, docs/design/dispatch-views.md "Stopped at start-up").
 * A launch key file names only a process id, so it is matched by process tree: the Claude process is a descendant of
 * the bead's `bead <id>` terminal shell. No `vscode` import; the process table is a port.
 */

import type { ClaudeSession, LaunchKey } from './claudeSessions';

export interface StartupPorts {
  /** `ClaudeSessionReader.unstarted()`. */
  unstarted(): readonly LaunchKey[];
  /** `ClaudeSessionReader.sessions()`: a launch under a session that has started is that session's own child, not stuck. */
  started(): readonly Pick<ClaudeSession, 'pid'>[];
  /** The shell pid of each bead's live session terminal. */
  shells(): ReadonlyMap<string, number>;
  /** Every process's parent, by pid. */
  parents(): Promise<ReadonlyMap<number, number>>;
}

const MAX_DEPTH = 32;

export class StartupWatch {
  /** Ancestors per launch (pid and launch time), so the process table is listed once per stuck launch, not per refresh. */
  private readonly chains = new Map<string, number[]>();

  constructor(private readonly ports: StartupPorts) {}

  /** Bead id to the time its stuck session was launched (ms since epoch). */
  async current(): Promise<ReadonlyMap<string, number>> {
    const launches = this.ports.unstarted();
    const out = new Map<string, number>();
    const keyOf = (k: LaunchKey) => `${k.pid}:${k.writtenAt}`;
    const wanted = new Set(launches.map(keyOf));
    for (const key of [...this.chains.keys()]) {
      if (!wanted.has(key)) {
        this.chains.delete(key);
      }
    }
    const beads = new Map([...this.ports.shells()].map(([id, pid]) => [pid, id]));
    if (launches.length === 0 || beads.size === 0) {
      return out;
    }
    if (launches.some((k) => !this.chains.has(keyOf(k)))) {
      const parents = await this.ports.parents();
      for (const k of launches) {
        const chain: number[] = [];
        for (let pid = parents.get(k.pid); pid !== undefined && chain.length < MAX_DEPTH && !chain.includes(pid); pid = parents.get(pid)) {
          chain.push(pid);
        }
        this.chains.set(keyOf(k), chain);
      }
    }
    const started = new Set(this.ports.started().map((s) => s.pid));
    for (const k of launches) {
      for (const pid of this.chains.get(keyOf(k)) ?? []) {
        if (started.has(pid)) {
          break;
        }
        const bead = beads.get(pid);
        if (bead !== undefined) {
          out.set(bead, Math.min(k.writtenAt, out.get(bead) ?? k.writtenAt));
          break;
        }
      }
    }
    return out;
  }
}
