import { ChildProcess, execFile, spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { watchCommand } from '../metrics/commandStalls';
import type { BdRunner, EnvProvider } from './bdBackend';
import { invalidateReads, isReadCall } from './bdProcess';

/**
 * A long-lived `bd serve` per workspace, and a runner that sends the hot bd calls to it (bw-bjfw, bw-bjsp
 * docs/spikes/bd-serve-batch-findings.md). Every bd call from the extension host is a process spawn that blocks the
 * host 44-117 ms on average (190-240 ms at worst); a serve call blocks it for nothing measurable.
 *
 * Serve is only ever a fast path. A call serve cannot carry, serve being down, or serve answering anything but 2xx goes
 * to the per-call CLI, which stays the source of truth and of every error message.
 */

/** The probe the serve help text names for readiness (a real query: `/healthz` is liveness only). */
export const READY_PATH = '/v0/beads/ready?limit=1';
const BASE = '/v0/beads';

/** A serve request that did not produce a usable response; `sent` is whether the request may have reached serve. */
export class ServeUnavailable extends Error {
  constructor(
    message: string,
    readonly sent: boolean,
  ) {
    super(message);
  }
}

export interface ServeResponse {
  status: number;
  body: string;
}

export type ServeHttp = (method: string, port: number, urlPath: string, body: string | undefined, timeoutMs: number) => Promise<ServeResponse>;

/** node:http over loopback; connection errors and timeouts reject as `ServeUnavailable`. */
export const httpServe: ServeHttp = (method, port, urlPath, body, timeoutMs) =>
  new Promise((resolve, reject) => {
    let sent = false;
    const req = http.request(
      { host: '127.0.0.1', port, path: urlPath, method, headers: body !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}, timeout: timeoutMs },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', (e) => reject(new ServeUnavailable(`bd serve response failed: ${e.message}`, true)));
      },
    );
    req.on('finish', () => (sent = true)); // the whole request left this process: serve may have acted on it
    req.on('timeout', () => {
      req.destroy();
      reject(new ServeUnavailable(`bd serve did not answer ${method} ${urlPath} within ${timeoutMs} ms`, true));
    });
    req.on('error', (e) => reject(new ServeUnavailable(`bd serve unreachable: ${e.message}`, sent)));
    req.end(body);
  });

/** The serve process: `kill` must take the whole tree (on Windows `bd` is started through a shell). */
export interface ServeProcess {
  kill(): void;
  onExit(cb: () => void): void;
}
export type ServeSpawner = (port: number, cwd: string, env: Record<string, string>) => ServeProcess;

export const spawnServe: ServeSpawner = (port, cwd, env) => {
  const child: ChildProcess = spawn('bd', ['serve', '--addr', `127.0.0.1:${port}`], {
    cwd,
    shell: process.platform === 'win32',
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, ...env },
  });
  child.on('error', () => undefined); // ENOENT etc.: the readiness probe reports it as "down"
  return {
    kill: () => {
      if (child.pid === undefined || child.exitCode !== null) {
        return;
      }
      if (process.platform === 'win32') {
        // Synchronous: this runs on dispose, and an async kill is lost when the host exits right after (it leaves serve running).
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } else {
        child.kill();
      }
    },
    onExit: (cb) => {
      child.once('exit', cb);
    },
  };
};

/** How a stale serve and its db-proxy are found and stopped. */
export interface ServeProcesses {
  /** The pid listening on a loopback port; undefined when nothing does, or it cannot be found. */
  listenerPid(port: number): Promise<number | undefined>;
  kill(pid: number): Promise<void>;
}

/** The pid listening on `port` in `netstat -ano` output. A listener is told by its foreign address: the state word is translated. */
export function netstatListener(out: string, port: number): number | undefined {
  for (const line of out.split('\n')) {
    const [proto, local, foreign, ...rest] = line.trim().split(/\s+/);
    if (proto === 'TCP' && local?.endsWith(`:${port}`) && (foreign === '0.0.0.0:0' || foreign === '[::]:0')) {
      return Number(rest[rest.length - 1]) || undefined;
    }
  }
  return undefined;
}

const output = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve) => execFile(file, args, { windowsHide: true, timeout: 10_000 }, (_e, out) => resolve(String(out ?? ''))));

/** netstat / taskkill on Windows, lsof / SIGKILL elsewhere (no lsof: no pid, so nothing is stopped). */
export const osProcesses: ServeProcesses = {
  listenerPid: async (port) =>
    process.platform === 'win32'
      ? netstatListener(await output('netstat', ['-ano', '-p', 'TCP']), port)
      : Number((await output('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])).split('\n')[0]) || undefined,
  kill: async (pid) => {
    if (process.platform === 'win32') {
      await output('taskkill', ['/pid', String(pid), '/T', '/F']);
    } else {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  },
};

export interface ServeOptions {
  port: number;
  env?: EnvProvider;
  http?: ServeHttp;
  spawner?: ServeSpawner;
  /** Readiness polls after a spawn, and the gap between them. */
  probeAttempts?: number;
  probeIntervalMs?: number;
  /** Per-request timeout. */
  requestTimeoutMs?: number;
  /** The least time between two starts of a serve that is down. */
  restartCooldownMs?: number;
  now?: () => number;
  /** Whether the per-call CLI reads the store right now. Omitted: no serve or proxy is ever stopped to repair one. */
  storeReadable?: () => Promise<boolean>;
  processes?: ServeProcesses;
  log?: (line: string) => void;
}

/** `ready`: this workspace's serve answers. `stale`: it is this workspace's, but says its database is unavailable. */
type Probe = 'ready' | 'stale' | 'absent';

const same = (a: string, b: string) => path.resolve(a).replace(/[\\/]+$/, '').toLowerCase() === path.resolve(b).replace(/[\\/]+$/, '').toLowerCase();

/**
 * Owns one `bd serve` for one workspace root: starts it, probes readiness, restarts it (rate-limited) after it dies and
 * stops it on dispose. `up` is what the router consults; it is never awaited on a hot path, so a down serve costs a
 * call nothing but the CLI it would have used anyway.
 */
export class BdServeSupervisor {
  private state: 'stopped' | 'starting' | 'up' | 'down' = 'stopped';
  private proc: ServeProcess | undefined;
  private startedAt = Number.NEGATIVE_INFINITY;
  private starting: Promise<void> | undefined;

  constructor(
    readonly root: string,
    private readonly opts: ServeOptions,
  ) {}

  get up(): boolean {
    return this.state === 'up';
  }

  get port(): number {
    return this.opts.port;
  }

  /**
   * Starts serve in the background when it is not up; resolves when it is up or has failed to come up. Idempotent. Every
   * bd call asks for this, so a serve that is down is tried at most once per cooldown: a spawn blocks the host (bw-rzdq).
   */
  start(): Promise<void> {
    if (this.state === 'up' || (this.state === 'down' && this.sinceStart() < (this.opts.restartCooldownMs ?? 30_000))) {
      return Promise.resolve();
    }
    this.starting ??= this.bringUp().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  /** Called by a failed request: mark down, and bring it back up in the background, at most once per cooldown. */
  noteDown(): void {
    if (this.state === 'stopped') {
      return;
    }
    this.state = 'down';
    void this.start();
  }

  private sinceStart(): number {
    return (this.opts.now ?? Date.now)() - this.startedAt;
  }

  stop(): void {
    this.state = 'stopped';
    const p = this.proc;
    this.proc = undefined;
    p?.kill();
  }

  async request(method: string, urlPath: string, body?: unknown): Promise<ServeResponse> {
    if (!this.up) {
      throw new ServeUnavailable('bd serve is not up', false);
    }
    try {
      const r = await (this.opts.http ?? httpServe)(method, this.opts.port, `${BASE}${urlPath}`, body === undefined ? undefined : JSON.stringify(body), this.opts.requestTimeoutMs ?? 30_000);
      if (r.status === 503) {
        this.noteDown(); // serve is up and its database is not: bringUp sorts out which of the two is broken
      }
      return r;
    } catch (e) {
      this.noteDown();
      throw e;
    }
  }

  private async bringUp(): Promise<void> {
    this.state = 'starting';
    this.startedAt = (this.opts.now ?? Date.now)();
    // Another window (or a leftover of ours) may already serve this workspace on the port: adopt it. It is stopped only
    // when it cannot reach its database while bd can (bw-rzdq).
    const found = await this.probe();
    if (found === 'ready') {
      this.state = 'up';
      return;
    }
    if (found === 'stale' && !(await this.stopStale())) {
      this.giveUp();
      return;
    }
    if (await this.spawnReady()) {
      return;
    }
    if (!this.isStopped() && (await this.opts.storeReadable?.())) {
      // Another window may be starting one on this port right now (stopping its serve makes it do so): adopt that one.
      if (await this.awaitReady()) {
        return;
      }
      // Else a db-proxy left behind by a serve that is gone keeps every new serve from starting while the Dolt port differs.
      const processes = this.opts.processes ?? osProcesses;
      if ((await processes.listenerPid(this.opts.port)) === undefined && (await this.stopProxy()) && (await this.spawnReady())) {
        return;
      }
    }
    this.giveUp();
  }

  /** Waits as long as a spawn of our own would for a ready serve to answer on the port; true when one did. */
  private async awaitReady(): Promise<boolean> {
    for (let i = 0; i < (this.opts.probeAttempts ?? 60) && !this.isStopped(); i++) {
      if ((await this.probe()) === 'ready') {
        this.state = 'up';
        return true;
      }
      await new Promise((r) => setTimeout(r, this.opts.probeIntervalMs ?? 250));
    }
    return false;
  }

  private giveUp(): void {
    if (!this.isStopped()) {
      this.state = 'down';
    }
  }

  /**
   * Stops this workspace's stale serve and its db-proxy; false when that would not help (bd cannot read the store either)
   * or the serve's process cannot be found. The proxy holds the Dolt server's old port and no new serve starts beside it.
   */
  private async stopStale(): Promise<boolean> {
    if (!(await this.opts.storeReadable?.())) {
      return false;
    }
    // A second look after a pause: the database may have been away for a moment, or another window repaired it.
    await new Promise((r) => setTimeout(r, this.opts.probeIntervalMs ?? 250));
    const again = await this.probe();
    if (again !== 'stale') {
      return true;
    }
    const processes = this.opts.processes ?? osProcesses;
    const pid = await processes.listenerPid(this.opts.port);
    if (pid === undefined) {
      return false;
    }
    this.opts.log?.(`bd serve on port ${this.opts.port} cannot reach its database while bd can: stopping it and its db-proxy to start a fresh one`);
    await this.stopProxy();
    await processes.kill(pid);
    this.proc = undefined;
    return true;
  }

  /** Stops the workspace's db-proxy, only if the pid its record names is the one listening on the recorded port (a pid is reused). */
  private async stopProxy(): Promise<boolean> {
    const processes = this.opts.processes ?? osProcesses;
    try {
      const file = path.join(await this.beadsDir(), 'dolt', 'proxy.pid');
      const record = JSON.parse(fs.readFileSync(file, 'utf8')) as { pid?: number; port?: number; kind?: string };
      if (record.kind !== 'db-proxy' || !record.pid || !record.port || (await processes.listenerPid(record.port)) !== record.pid) {
        return false;
      }
      await processes.kill(record.pid);
      return true;
    } catch {
      return false; // no record, no proxy
    }
  }

  private async beadsDir(): Promise<string> {
    return ((await this.opts.env?.()) ?? {}).BEADS_DIR ?? path.join(this.root, '.beads');
  }

  /** Spawns a serve and waits for it to be ready; false when it exited or never became ready (it is then stopped). */
  private async spawnReady(): Promise<boolean> {
    const env = (await this.opts.env?.()) ?? {};
    let exited = false;
    const proc = (this.opts.spawner ?? spawnServe)(this.opts.port, this.root, env);
    proc.onExit(() => {
      exited = true;
    });
    this.proc = proc;
    const attempts = this.opts.probeAttempts ?? 60;
    for (let i = 0; i < attempts; i++) {
      if (this.isStopped()) {
        return true;
      }
      if ((await this.probe()) === 'ready') {
        this.state = 'up';
        proc.onExit(() => {
          if (this.state === 'up') {
            this.noteDown();
          }
        });
        if (exited) {
          this.noteDown();
        }
        return true;
      }
      if (exited) {
        break;
      }
      await new Promise((r) => setTimeout(r, this.opts.probeIntervalMs ?? 250));
    }
    this.proc = undefined;
    proc.kill();
    return false;
  }

  /** `stop()` may run while `bringUp` awaits; a method call keeps the compiler from narrowing `state` across those awaits. */
  private isStopped(): boolean {
    return this.state === 'stopped';
  }

  /**
   * Ready (the probe query answers 200) and serving *this* workspace: a port held by another project must not be used,
   * or stopped. `/context` answers without the database.
   */
  private async probe(): Promise<Probe> {
    const h = this.opts.http ?? httpServe;
    try {
      const ready = await h('GET', this.opts.port, READY_PATH, undefined, 5_000);
      if (ready.status !== 200 && ready.status !== 503) {
        return 'absent';
      }
      const ctx = await h('GET', this.opts.port, `${BASE}/context`, undefined, 5_000);
      if (ctx.status !== 200) {
        return 'absent';
      }
      const c = JSON.parse(ctx.body) as { beads_dir?: string; repo_root?: string };
      const mine = await this.beadsDir();
      if (typeof c.beads_dir !== 'string' || !same(c.beads_dir, mine) || !fs.existsSync(mine)) {
        return 'absent';
      }
      return ready.status === 200 ? 'ready' : 'stale';
    } catch {
      return 'absent';
    }
  }
}

/** The actor bd's CLI would assert (`$BEADS_ACTOR`, else git's `user.name`), read once. */
export function cliActor(root: string): () => Promise<string> {
  let cached: Promise<string> | undefined;
  return () =>
    (cached ??= process.env.BEADS_ACTOR
      ? Promise.resolve(process.env.BEADS_ACTOR)
      : new Promise<string>((resolve) =>
          execFile('git', ['config', 'user.name'], { cwd: root, windowsHide: true }, (_e, out) => resolve(String(out ?? '').trim() || 'beadweaver')),
        ));
}

/** One bd call, as the router understands it. */
interface Routed {
  /** The result as the CLI would have printed it. `undefined`: not this route's to carry, run the CLI. */
  (stdin: string | undefined): Promise<string | undefined>;
}

const ISSUES_PAGE = 1000;
/** A whole-store ready read in one page: serve's `/ready` has no cursor, so a store with more ready beads than this uses the CLI. */
const READY_LIMIT = 5000;
const FLAG = /^--/;

/**
 * Wraps `fallback` (the per-call CLI runner): `ready`, `list --all`, `show`, `comments add` and a single-issue `update`
 * of labels, status and metadata go to serve when it is up and `enabled()`; everything else (`comments` reads,
 * `create --graph`, multi-id updates, delete, deps, ...) is the CLI. Results are shaped exactly as the CLI's `--json`.
 */
export function serveRunner(sup: BdServeSupervisor, fallback: BdRunner, enabled: () => boolean, actor: () => Promise<string>): BdRunner {
  return async (args, cwd, stdin, env) => {
    if (enabled() && sup.up && same(cwd, sup.root)) {
      const route = routeFor(args, sup, actor);
      if (route) {
        try {
          const stdout = await watchCommand('bd', args, () => route(stdin));
          if (stdout !== undefined) {
            return { stdout };
          }
        } catch (e) {
          // A write that may have reached serve must not be repeated through the CLI (a comment would double).
          if (e instanceof ServeUnavailable && e.sent && isWrite(args)) {
            throw Object.assign(new Error(`bd ${args[0]}: ${e.message}`), { stderr: e.message, stdout: '' });
          }
        } finally {
          // bw-myye: a write serve carried never passes the CLI runner, so it drops the shared CLI reads itself.
          if (!isReadCall(args, stdin)) {
            invalidateReads();
          }
        }
      }
    }
    return fallback(args, cwd, stdin, env);
  };
}

const isWrite = (args: string[]) => args[0] === 'update' || args[0] === 'comments';

function routeFor(args: string[], sup: BdServeSupervisor, actor: () => Promise<string>): Routed | undefined {
  const [cmd, a1] = args;
  const id = /^[A-Za-z0-9._-]+$/;
  if (cmd === 'ready' && args.join(' ') === 'ready --json --exclude-type=epic --limit 0') {
    return async () => {
      const r = await sup.request('GET', `/ready?limit=${READY_LIMIT}`);
      const page = parsePage(r);
      if (!page || page.has_more) {
        return undefined;
      }
      return JSON.stringify(page.items.filter((i) => i.issue_type !== 'epic'));
    };
  }
  if (cmd === 'list' && args.join(' ') === 'list --all --json') {
    return async () => {
      const items: unknown[] = [];
      let cursor: string | undefined;
      for (;;) {
        const r = await sup.request('GET', `/issues?status=all&limit=${ISSUES_PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        const page = parsePage(r);
        if (!page) {
          return undefined;
        }
        items.push(...page.items);
        if (!page.has_more) {
          return JSON.stringify(items);
        }
        if (!page.next_cursor) {
          return undefined;
        }
        cursor = page.next_cursor;
      }
    };
  }
  if (cmd === 'show' && args.length === 3 && a1 && id.test(a1) && args[2] === '--json') {
    return async () => {
      const r = await sup.request('GET', `/issues/${a1}`);
      return r.status === 200 ? JSON.stringify([JSON.parse(r.body)]) : undefined;
    };
  }
  if (cmd === 'comments' && a1 === 'add' && args.length === 6 && id.test(args[2]) && args.slice(3).join(' ') === '-f - --json') {
    const issue = args[2];
    return async (stdin) => {
      const r = await sup.request('POST', `/issues/${issue}/comments`, { author: await actor(), text: stdin ?? '' });
      return r.status === 200 ? r.body : undefined;
    };
  }
  if (cmd === 'update') {
    const patch = updatePatch(args);
    if (patch) {
      return async () => {
        const r = await sup.request('PATCH', `/issues/${patch.id}`, { actor: await actor(), patch: patch.patch });
        if (r.status !== 200) {
          return undefined;
        }
        const issue = (JSON.parse(r.body) as { issue?: unknown }).issue;
        return issue ? JSON.stringify([issue]) : undefined;
      };
    }
  }
  return undefined;
}

function parsePage(r: ServeResponse): { has_more: boolean; items: Array<Record<string, unknown>>; next_cursor?: string } | undefined {
  if (r.status !== 200) {
    return undefined;
  }
  const p = JSON.parse(r.body) as { has_more?: boolean; items?: unknown; next_cursor?: string };
  return Array.isArray(p.items) ? { has_more: p.has_more === true, items: p.items as Array<Record<string, unknown>>, next_cursor: p.next_cursor } : undefined;
}

/**
 * `update <id> [--add-label L] [--remove-label L] [--status S] [--set-metadata k=v | --metadata @file] --json` as a serve
 * PATCH body, or `undefined` for any other shape (a second id, another flag): that one is the CLI's.
 */
function updatePatch(args: string[]): { id: string; patch: Record<string, unknown> } | undefined {
  const id = args[1];
  if (!id || FLAG.test(id) || args[args.length - 1] !== '--json') {
    return undefined;
  }
  const add: string[] = [];
  const remove: string[] = [];
  const patch: Record<string, unknown> = {};
  const set: Record<string, string> = {};
  let merge: Record<string, unknown> | undefined;
  for (let i = 2; i < args.length - 1; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (value === undefined || value === '--json') {
      return undefined;
    }
    if (flag === '--add-label') {
      add.push(value);
    } else if (flag === '--remove-label') {
      remove.push(value);
    } else if (flag === '--status') {
      patch.status = value;
    } else if (flag === '--set-metadata') {
      const eq = value.indexOf('=');
      if (eq < 1) {
        return undefined;
      }
      set[value.slice(0, eq)] = value.slice(eq + 1);
    } else if (flag === '--metadata' && value.startsWith('@')) {
      try {
        const parsed = JSON.parse(fs.readFileSync(value.slice(1), 'utf8')) as unknown;
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return undefined;
        }
        merge = { ...merge, ...(parsed as Record<string, unknown>) };
      } catch {
        return undefined;
      }
    } else {
      return undefined;
    }
  }
  if (add.length) {
    patch.add_labels = add;
  }
  if (remove.length) {
    patch.remove_labels = remove;
  }
  if (Object.keys(set).length || merge) {
    patch.metadata = { ...(Object.keys(set).length ? { set } : {}), ...(merge ? { merge } : {}) };
  }
  return Object.keys(patch).length ? { id, patch } : undefined;
}
