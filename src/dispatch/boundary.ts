/**
 * The OS boundary of a dispatched session on Linux and WSL2 (bw-dhns.7; docs/design/clean-install.md section 4.1):
 * the Claude Code sandbox, switched on from the launch settings. No `vscode` import.
 */
import { execFile } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { writer } from '../backend/journal';

/** The `session_boundary` values: what bounds a session's writes. */
export const LINUX_BOUNDARY = 'linux';
export const DETECTION_ONLY = 'detection-only';
/**
 * A Linux session whose main `.git` could not be locked (bw-dhns.8): bounded by the sandbox, but no boundary to the
 * guards, which stay as strict as without one.
 */
export const LINUX_UNSEALED_BOUNDARY = 'linux-unsealed';

export const isLinuxBoundary = (value: unknown): boolean => value === LINUX_BOUNDARY || value === LINUX_UNSEALED_BOUNDARY;

/** `missing`: the program is not there to run. */
type Probe = (command: string, args: string[]) => Promise<{ status: number; missing?: boolean }>;
const probe: Probe = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, { timeout: 10000, windowsHide: true }, (error) =>
      resolve(error ? { status: 1, missing: (error as NodeJS.ErrnoException).code === 'ENOENT' } : { status: 0 }),
    );
  });

/**
 * Why the sandbox cannot run here, or undefined. Asked of the programs themselves: with a blocked user namespace Claude
 * Code starts anyway and every command then fails (docs/spikes/claude-sandbox-linux, section 1).
 */
export async function linuxBoundaryProblem(run: Probe = probe): Promise<string | undefined> {
  if ((await run('bwrap', ['--version'])).missing) {
    return 'bubblewrap (bwrap) is not installed';
  }
  if ((await run('socat', ['-V'])).missing) {
    return 'socat is not installed';
  }
  // A network namespace as the sandbox makes one. `--unshare-user` so that root (a container) is asked the same way.
  return (await run('bwrap', ['--unshare-user', '--ro-bind', '/', '/', '--unshare-net', 'true'])).status === 0 ? undefined : 'bubblewrap cannot create a user namespace here';
}

/** The folder git keeps this worktree in, from its `.git` file; refused unless it is a linked worktree's. */
export function adminDirOf(worktree: string): string {
  const pointer = path.join(worktree, '.git');
  const gitdir = /^gitdir:\s*(.+?)\s*$/m.exec(readOr(pointer))?.[1];
  const admin = gitdir === undefined ? undefined : path.resolve(worktree, gitdir);
  if (admin === undefined || path.basename(path.dirname(admin)) !== 'worktrees') {
    throw new Error(`${worktree} is not a linked git worktree`);
  }
  return admin;
}

const quote = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`;

/**
 * The outer `bwrap` of a bounded session (bw-dhns.12): everything as it is, but the main `.git` read-only except what a
 * commit and the kit's hooks write. Claude Code's sandbox opens a worktree's whole shared `.git` itself, and its deny
 * list cannot carve folders out of that, so it is closed around the whole session. Creates the folders, since `bwrap`
 * binds only what is there.
 */
export function gitSeal(worktree: string): string[] {
  const admin = adminDirOf(worktree);
  const git = path.dirname(path.dirname(admin));
  const open = [
    path.join(git, 'objects'),
    path.join(git, 'refs', 'heads', 'bead'),
    path.join(git, 'logs', 'refs', 'heads', 'bead'),
    admin,
    path.join(git, 'beadweaver', 'state'),
    path.join(git, 'beadweaver', 'runs'),
  ];
  for (const dir of open) {
    fs.mkdirSync(dir, { recursive: true });
  }
  // `--unshare-user`: root in a container has no right to make the mounts otherwise; anyone else gets one anyway.
  return ['--unshare-user', '--die-with-parent', '--dev-bind', '/', '/', '--ro-bind', git, git, ...open.flatMap((dir) => ['--bind', dir, dir])];
}

/** Whether `bwrap` runs inside `bwrap` here, which a sealed session needs for its own sandbox. */
const nests = async (run: Probe): Promise<boolean> =>
  (await run('bwrap', ['--unshare-user', '--dev-bind', '/', '/', 'bwrap', '--unshare-user', '--ro-bind', '/', '/', '--unshare-net', 'true'])).status === 0;

export interface Server {
  host: string;
  port: number;
}

function readOr(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/**
 * For a store on a Dolt server, where that server is now (the port changes at every start of a managed one); undefined
 * for an embedded store. `beadsDir` is the store's `.beads` folder.
 */
export function serverOf(beadsDir: string, home: string = os.homedir()): (() => Server | undefined) | undefined {
  const metadata = (): Record<string, unknown> => {
    try {
      return JSON.parse(readOr(path.join(beadsDir, 'metadata.json'))) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  if (metadata().dolt_mode !== 'server') {
    return undefined;
  }
  return () => {
    const m = metadata();
    const shared = /shared-server:\s*true/.test(readOr(path.join(beadsDir, 'config.yaml')).replace(/^\s*#.*$/gm, ''));
    const portFile = shared ? path.join(home, '.beads', 'shared-server', 'dolt-server.port') : path.join(beadsDir, 'dolt-server.port');
    const port = Number(readOr(portFile).trim() || m.dolt_server_port);
    const host = typeof m.dolt_server_host === 'string' && m.dolt_server_host !== '' ? m.dolt_server_host : '127.0.0.1';
    return Number.isInteger(port) && port > 0 ? { host, port } : undefined;
  };
}

/** A unix socket path is capped near 100 characters. */
const MAX_SOCKET_PATH = 100;

/** One per store: a session that outlives a window reload finds the next window's relay where its own was. */
export function relaySocketPath(beadweaverHome: string, beadsDir: string): string {
  const key = createHash('sha1').update(beadsDir).digest('hex').slice(0, 12);
  const inHome = path.join(beadweaverHome, 'sockets', `${key}.sock`);
  return inHome.length < MAX_SOCKET_PATH ? inHome : path.join(os.tmpdir(), `bw-bd-${key}.sock`);
}

/**
 * A Unix socket that forwards to the store's Dolt server, which a sandboxed `bd` cannot reach over TCP. bd's managed
 * server rewrites its config at every start, so it cannot be told to listen on a socket itself.
 */
export class SocketRelay {
  private server: net.Server | undefined;
  private starting: Promise<string | undefined> | undefined;

  constructor(
    readonly socketPath: string,
    private readonly target: () => Server | undefined,
  ) {}

  /** Listens unless something already answers on the socket (another window). The reason when neither is so. */
  ensure(): Promise<string | undefined> {
    this.starting ??= this.start().finally(() => (this.starting = undefined));
    return this.starting;
  }

  private async start(): Promise<string | undefined> {
    if (this.server?.listening || (await this.answered())) {
      return undefined;
    }
    const file = !this.socketPath.startsWith('\\\\'); // a Windows pipe (the unit tests) is no file
    try {
      if (file) {
        fs.mkdirSync(path.dirname(this.socketPath), { recursive: true });
        fs.rmSync(this.socketPath, { force: true });
      }
      const server = net.createServer((client) => this.forward(client));
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(this.socketPath, () => resolve());
      });
      server.unref();
      this.server = server;
      if (file) {
        fs.chmodSync(this.socketPath, 0o600);
      }
      return undefined;
    } catch (e) {
      return `the socket for bd could not be opened: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  private answered(): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = net.connect(this.socketPath);
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
  }

  private forward(client: net.Socket): void {
    const to = this.target();
    if (!to) {
      client.destroy();
      return;
    }
    const server = net.connect(to.port, to.host);
    client.on('error', () => server.destroy());
    server.on('error', () => client.destroy());
    client.pipe(server).pipe(client);
  }

  close(): void {
    this.server?.close();
    this.server = undefined;
  }
}

/**
 * The single files in the store a bounded session may write, their folders staying closed (bw-dtnt): its bead's event
 * log, where its phases go, and bd's workspace gates, one beside the store folder and one beside its data folder.
 * Creates them, since both boundaries open only what is there.
 */
export function sessionFiles(beadsDir: string, beadId: string | undefined, embedded: boolean): string[] {
  const files = [
    ...(beadId === undefined ? [] : [writer.eventFile(beadsDir, beadId)]),
    `${path.resolve(beadsDir)}.gate.lock`,
    path.join(beadsDir, `${embedded ? 'embeddeddolt' : 'dolt'}.gate.lock`),
  ];
  for (const file of files) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.closeSync(fs.openSync(file, 'a'));
  }
  return files;
}

export interface BoundaryInputs {
  /** The session's bead: the only event log it may write. */
  beadId?: string;
  /** The store's `.beads` folder: the main checkout's, or a Stealth repo's outside one. */
  beadsDir: string;
  beadweaverHome: string;
  /** The user's `sandboxHiddenPaths`: folders a session cannot read, so that no socket in them answers. */
  hiddenPaths: string[];
  /** The relay socket, for a store on a Dolt server. */
  socket?: string;
  home?: string;
  /** `scripts/dispatch/write-gate.js`, absolute: the hook that bounds the Write and Edit tools. */
  writeGate: string;
}

export interface BoundarySettings {
  sandbox: {
    enabled: true;
    failIfUnavailable: true;
    allowUnsandboxedCommands: false;
    filesystem: { allowWrite: string[]; denyRead: string[] };
    network: { allowAllUnixSockets: true };
  };
  env: Record<string, string>;
  hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ type: 'command'; command: string }> }> };
  disableAllHooks: false;
}

const slash = (p: string): string => p.replace(/\\/g, '/');

/**
 * The `sandbox` and `env` keys of the launch settings. Beyond the worktree and temp, a session may write: an npm cache
 * of Beadweaver's own (so it cannot change the user's), the demo media of its bead and, for an embedded store, the
 * database. Creates the folders, since a sandbox cannot bind one that is missing.
 */
export function boundarySettings(o: BoundaryInputs): BoundarySettings {
  const home = o.home ?? os.homedir();
  const cache = path.join(o.beadweaverHome, 'sandbox', 'npm-cache');
  const embedded = !serverOf(o.beadsDir, home);
  const folders = [cache, path.join(o.beadsDir, 'bw-media'), ...(embedded ? [path.join(o.beadsDir, 'embeddeddolt')] : [])];
  for (const dir of folders) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const writable = [...folders, ...sessionFiles(o.beadsDir, o.beadId, embedded)];
  const hidden = o.hiddenPaths
    .map((p) => (p === '~' || p.startsWith('~/') ? path.join(home, p.slice(2)) : p))
    .filter((p) => path.isAbsolute(p) && fs.existsSync(p));
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      // Without this, a settings file in the repo adds write paths, and a call can ask to leave the sandbox.
      allowUnsandboxedCommands: false,
      filesystem: { allowWrite: writable.map(slash), denyRead: hidden.map(slash) },
      // Linux cannot allow one socket: it is all of them or none, and bd needs one.
      network: { allowAllUnixSockets: true },
    },
    env: { npm_config_cache: slash(cache), ...(o.socket === undefined ? {} : { BEADS_DOLT_SERVER_SOCKET: o.socket }) },
    // bw-dhns.12: the sandbox does not cover Write and Edit; this does. `|| exit 2`: a hook that cannot run lets a call
    // through. `disableAllHooks`: the launch file outranks the worktree's settings, which the session can write.
    hooks: { PreToolUse: [{ matcher: 'Write|Edit|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: `node "${slash(o.writeGate)}" "${slash(path.join(o.beadsDir, 'bw-media'))}" || exit 2` }] }] },
    disableAllHooks: false,
  };
}

export type BoundaryProject = Pick<BoundaryInputs, 'beadsDir' | 'beadweaverHome' | 'hiddenPaths' | 'writeGate'> & {
  /** The user's `sessionBoundary` is `off`: no new session is bounded. */
  off?: boolean;
};

/** The boundary of the open project on this computer: whether it can be set up, what a launch passes, and the bd relay. */
export class LinuxBoundary {
  private relay: SocketRelay | undefined;
  /** What the last check found, for `settings`, which cannot wait for one. Undefined before the first. */
  private checked: { why: string | undefined; sealable: boolean } | undefined;

  constructor(
    private readonly project: () => BoundaryProject | undefined,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly problem: () => Promise<string | undefined> = linuxBoundaryProblem,
    private readonly run: Probe = probe,
  ) {}

  private async check(): Promise<string | undefined> {
    const why = await this.problem();
    this.checked = { why, sealable: why === undefined && (await nests(this.run)) };
    return why;
  }

  private bounded(p: BoundaryProject, recorded: boolean, resume: boolean): boolean {
    return !(p.off && !(resume && recorded)) && (recorded || (this.checked !== undefined && this.checked.why === undefined));
  }

  /** What `session_boundary` records for a session started now; call after `unavailable`. */
  recordedName(): string {
    return this.checked?.sealable === false ? LINUX_UNSEALED_BOUNDARY : LINUX_BOUNDARY;
  }

  /**
   * The line a bead's terminal runs for `command`: under the seal of the main `.git` when its session is bounded and
   * this computer can nest `bwrap` (else as it is). A session that must be sealed and cannot be runs nothing and says why.
   * `sealed`: the bead records `linux`, so its guards count on the seal (bw-dhns.8).
   */
  command(command: string, cwd: string | undefined, recorded: boolean, sealed = false): string {
    const p = this.project();
    const resume = / --resume /.test(command);
    if (this.platform !== 'linux' || !p || !command.startsWith('claude ') || (resume && !recorded) || !this.bounded(p, recorded, resume)) {
      return command;
    }
    if (this.checked?.sealable === false) {
      return sealed && resume ? 'echo "Beadweaver started no session: the main .git can no longer be locked here. Relaunch the bead."' : command;
    }
    try {
      if (cwd === undefined) {
        throw new Error('the bead has no worktree');
      }
      // Options stay bare; paths are quoted.
      return `bwrap ${gitSeal(cwd).map((a) => (a === '/' || a.startsWith('--') ? a : quote(a))).join(' ')} -- ${command}`;
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).replace(/["'$`\r\n]/g, ' ');
      return `echo "Beadweaver started no session: ${why}"`;
    }
  }

  private relayFor(p: BoundaryProject, server: () => Server | undefined): SocketRelay {
    const socket = relaySocketPath(p.beadweaverHome, p.beadsDir);
    if (this.relay?.socketPath !== socket) {
      this.relay?.close();
      this.relay = new SocketRelay(socket, server);
    }
    return this.relay;
  }

  /** Why no session can be bounded now; undefined when it can. Opens the relay a server store needs. */
  async unavailable(): Promise<string | undefined> {
    if (this.platform !== 'linux') {
      return 'Beadweaver has no OS boundary for sessions on this computer yet';
    }
    const p = this.project();
    if (!p) {
      return 'no project folder is open';
    }
    const why = await this.check();
    if (why !== undefined) {
      return why;
    }
    const server = serverOf(p.beadsDir);
    if (!server) {
      return undefined;
    }
    return server() ? this.relayFor(p, server).ensure() : "the port of bd's Dolt server is not known";
  }

  /**
   * The launch settings of a bounded session, or undefined for one that runs without. `recorded`: the bead already says
   * it is bounded (a resume), so it is never started unbounded; a missing program then stops it (`failIfUnavailable`).
   * Switched off, only a `resume` of such a bead is still bounded: a resume keeps what its session started with.
   */
  settings(recorded = false, resume = false, beadId?: string): BoundarySettings | undefined {
    const p = this.project();
    if (this.platform !== 'linux' || !p || !this.bounded(p, recorded, resume)) {
      return undefined;
    }
    const server = serverOf(p.beadsDir);
    if (!server) {
      return boundarySettings({ ...p, beadId });
    }
    const relay = this.relayFor(p, server);
    void relay.ensure();
    return boundarySettings({ ...p, beadId, socket: relay.socketPath });
  }

  /**
   * Called at activation and on a timer: a session that outlived a window reload, or another window that closed, still
   * needs the relay, and a resume after a reload needs a check made.
   */
  keepRelay(): void {
    if (this.platform === 'linux' && this.checked === undefined) {
      void this.check();
    }
    const p = this.platform === 'linux' ? this.project() : undefined;
    const server = p && serverOf(p.beadsDir);
    if (p && server) {
      void this.relayFor(p, server).ensure();
    }
  }

  close(): void {
    this.relay?.close();
    this.relay = undefined;
  }
}
