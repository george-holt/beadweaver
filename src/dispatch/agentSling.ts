/**
 * The extension-host end of an agent's sling (bw-gebv; docs/design/conventions.md#agent-sling-bw-gebv).
 * A Claude Code session the user started has no way to press Sling, so `node scripts/dispatch/sling.js <bead-id>`
 * connects to this window's pipe and writes one JSON line `{bead, session?}`; the server answers with one line,
 * `{status: 'started' | 'queued' | 'refused', id, message?}`, once the same handler the cockpit's Sling verb runs
 * (`launchBead`, src/views/dispatchCommands.ts) has finished. The pipe is per workspace, not per session
 * (compare permissionBroker.ts). No `vscode` import.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';

/** The consent setting. Off by default: every sling starts a paid background session. Machine scope, so a repo's own settings cannot turn it on. */
export const ALLOW_AGENT_SLING_SETTING = 'beadweaver.dispatch.allowAgentSling';

/**
 * Set in the environment of every terminal Beadweaver opens for a bead session (the dispatcher's, via extension.ts). The CLI
 * sends it along, and a request carrying it is refused: a slung session cannot sling others.
 */
export const DISPATCHED_SESSION_ENV = 'BW_DISPATCHED_SESSION';

/** What the cockpit's Sling verb came to: started or queued, or why it was not. */
export type AgentSlingOutcome = { ok: true; queued: boolean } | { ok: false; message: string };

export type AgentSlingReply = { status: 'started' | 'queued'; id: string } | { status: 'refused'; id?: string; message: string };

/** What a request line becomes; undefined when it is not one. */
export interface AgentSlingRequest {
  bead: string;
  /** `BW_DISPATCHED_SESSION` of the asking process, when it has one. */
  session?: string;
}

/** A bead id as the CLI may name it: `bw-` ids and their children, and grandfathered ones. Nothing else reaches the handler. */
export const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The path form both ends hash: absolute, forward slashes, no trailing slash, lower-cased on Windows. scripts/dispatch/sling.js repeats this. */
export function normalizedRoot(repoRoot: string, platform: NodeJS.Platform): string {
  const p = path.resolve(repoRoot).replace(/\\/g, '/').replace(/\/+$/, '');
  return platform === 'win32' ? p.toLowerCase() : p;
}

/** Where the window on `repoRoot` listens for slings: one pipe per workspace. scripts/dispatch/sling.js computes the same name. */
export function slingPipe(repoRoot: string, platform: NodeJS.Platform, tmpdir: string): string {
  const key = crypto.createHash('sha1').update(normalizedRoot(repoRoot, platform)).digest('hex').slice(0, 12);
  return platform === 'win32' ? `\\\\.\\pipe\\beadweaver-sling-${key}` : path.posix.join(tmpdir, `beadweaver-sling-${key}.sock`);
}

export interface AgentSlingDeps {
  pipe: string;
  /** The consent setting, read fresh on every request so a change applies at once. */
  enabled(): boolean;
  /** The cockpit's Sling verb for `id` (pending-action guard, progress, done reporting, `actions.sling`). */
  sling(id: string): Promise<AgentSlingOutcome>;
  platform?: NodeJS.Platform;
}

export function parseRequest(line: string): AgentSlingRequest | undefined {
  try {
    const v = JSON.parse(line) as { bead?: unknown; session?: unknown };
    if (typeof v.bead !== 'string' || !BEAD_ID.test(v.bead)) {
      return undefined;
    }
    return { bead: v.bead, ...(typeof v.session === 'string' && v.session !== '' ? { session: v.session } : {}) };
  } catch {
    return undefined;
  }
}

/** The answer to one request line: consent first, then the runaway guard, then the cockpit's own handler. */
export async function answerRequest(line: string, deps: Pick<AgentSlingDeps, 'enabled' | 'sling'>): Promise<AgentSlingReply> {
  if (!deps.enabled()) {
    return { status: 'refused', message: `Agent sling is off: turn on the setting ${ALLOW_AGENT_SLING_SETTING} in VS Code Settings to let a Claude Code session start beads (each one starts a paid session).` };
  }
  const req = parseRequest(line);
  if (!req) {
    return { status: 'refused', message: 'Not a sling request: expected one JSON line {"bead":"<bead-id>"}.' };
  }
  if (req.session !== undefined) {
    return { status: 'refused', id: req.bead, message: `${req.bead} was not started: this request came from a dispatched session, and a dispatched session cannot sling other beads. The user starts them.` };
  }
  let outcome: AgentSlingOutcome;
  try {
    outcome = await deps.sling(req.bead);
  } catch (err) {
    outcome = { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  return outcome.ok ? { status: outcome.queued ? 'queued' : 'started', id: req.bead } : { status: 'refused', id: req.bead, message: outcome.message || `${req.bead} was not started` };
}

export class AgentSlingServer {
  private server: net.Server | undefined;

  constructor(private readonly deps: AgentSlingDeps) {}

  /**
   * Bind the workspace's pipe. True when this window owns it; false when another window already does (it keeps it:
   * a second window never takes the pipe over) or the pipe cannot be bound. Never rejects.
   */
  async listen(): Promise<boolean> {
    if (this.server) {
      return true;
    }
    const platform = this.deps.platform ?? process.platform;
    if (platform !== 'win32') {
      await removeStaleSocket(this.deps.pipe);
    }
    const server = net.createServer((socket) => this.accept(socket));
    const bound = await new Promise<boolean>((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(this.deps.pipe, () => resolve(true));
    });
    if (!bound) {
      server.close();
      return false;
    }
    server.on('error', () => undefined);
    this.server = server;
    return true;
  }

  dispose(): void {
    this.server?.close();
    this.server = undefined;
  }

  private accept(socket: net.Socket): void {
    let buf = '';
    let taken = false;
    socket.on('data', (d) => {
      if (taken) {
        return;
      }
      buf += d.toString();
      const i = buf.indexOf('\n');
      if (i < 0) {
        return;
      }
      taken = true;
      void answerRequest(buf.slice(0, i), this.deps).then((reply) => {
        if (!socket.destroyed) {
          socket.end(JSON.stringify(reply) + '\n');
        }
      });
    });
    socket.on('error', () => undefined);
  }
}

/** A Unix socket file left behind by a window that died: removed when nothing answers on it, so the bind does not fail on it. */
async function removeStaleSocket(pipe: string): Promise<void> {
  if (!fs.existsSync(pipe)) {
    return;
  }
  const alive = await new Promise<boolean>((resolve) => {
    const probe = net.connect(pipe, () => {
      probe.destroy();
      resolve(true);
    });
    probe.on('error', () => resolve(false));
  });
  if (!alive) {
    try {
      fs.unlinkSync(pipe);
    } catch {
      // Another window won the race to clean it; the bind below decides.
    }
  }
}
