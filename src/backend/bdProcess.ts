import { ChildProcess, spawn, spawnSync } from 'child_process';
import { traceInstant } from '../metrics/trace';

/**
 * Process control for the `bd` CLI (bw-myye). On 2026-11-27 a hung `bd` plus a poller that kept
 * re-issuing the same reads left 1,628 orphaned bd.exe (each with cmd, node and conhost, ~55 GB)
 * and crashed VS Code. Three guards, one per way that pile-up grew:
 *  - every call has a deadline, and on expiry the whole process tree is killed (on Windows `bd` is
 *    a .cmd shim, so killing only the shell leaves node and bd.exe running);
 *  - every live child is registered, and all are killed when the extension host deactivates or exits;
 *  - an identical read already in flight is shared, so a poller cannot stack calls behind a hung one.
 */

/** Default deadline for one bd call. Generous (a cold Dolt start and big lists are slow) but finite. */
export const BD_TIMEOUT_MS = 120_000;

/** `code` of the error a timed-out call rejects with; `BdBackend.execError` maps it to kind `timeout`. */
export const BD_TIMEOUT_CODE = 'BD_TIMEOUT';

export interface SpawnOptions {
  command?: string;
  shell?: boolean;
  timeoutMs?: number;
}

/** The deadline in force: `BW_BD_TIMEOUT_MS` (a positive number of ms; tests use it) or the default. */
function deadlineMs(): number {
  const fromEnv = Number(process.env.BW_BD_TIMEOUT_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : BD_TIMEOUT_MS;
}

/** Every bd child that has not exited yet, including one already sent a kill. */
const live = new Set<ChildProcess>();
let exitHookInstalled = false;

/** Number of bd children that have not exited. */
export function liveBdChildren(): number {
  return live.size;
}

/**
 * Kills `child` and everything it started. Never throws. `sync` waits for the kill (needed when the
 * host is exiting: an async kill is lost with it); otherwise the host's event loop is not held up.
 */
export function killTree(child: ChildProcess, sync: boolean): void {
  const pid = child.pid;
  try {
    if (pid === undefined || child.exitCode !== null) {
      return;
    }
    if (process.platform === 'win32') {
      // /T takes the tree (cmd -> node -> bd.exe), /F forces it.
      const args = ['/pid', String(pid), '/T', '/F'];
      if (sync) {
        spawnSync('taskkill', args, { windowsHide: true, stdio: 'ignore', timeout: 10_000 });
      } else {
        spawn('taskkill', args, { windowsHide: true, stdio: 'ignore' }).on('error', () => undefined);
      }
      return;
    }
    try {
      process.kill(-pid, 'SIGKILL'); // the child leads its own process group (detached, below)
    } catch {
      child.kill('SIGKILL');
    }
  } catch {
    // already gone
  }
}

/** Kills every bd child still running, and waits for the kills. Called on deactivate and on process exit. */
export function killAllBd(): void {
  for (const child of [...live]) {
    killTree(child, true);
  }
  live.clear();
}

function installExitHook(): void {
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.on('exit', killAllBd);
  }
}

/** Runs `bd` with a deadline; resolves with stdout, rejects with the execFile error (code, stderr) or a timeout error. */
export function spawnBdProcess(
  args: string[],
  cwd: string,
  stdin?: string,
  env?: Record<string, string>,
  options: SpawnOptions = {},
): Promise<{ stdout: string }> {
  const timeoutMs = options.timeoutMs ?? deadlineMs();
  return new Promise((resolve, reject) => {
    installExitHook();
    let settled = false;
    // spawn, not execFile: execFile on Node 20 drops `detached`, so off Windows the child shared the host's process
    // group and killTree's group kill failed (ESRCH), leaving bd's own children running (bw-ufnv). `detached` gives
    // the child its own group. Output is collected here, and a failure is shaped like execFile's: `code` is the exit
    // code (or 'ENOENT'), with `stdout` and `stderr` attached.
    const child = spawn(options.command ?? 'bd', args, {
      cwd,
      shell: options.shell ?? process.platform === 'win32',
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: env ? { ...process.env, ...env } : process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const errOut: Buffer[] = [];
    let size = 0;
    const MAX_BUFFER = 64 * 1024 * 1024;
    const collect = (into: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BUFFER) {
        killTree(child, false);
        return;
      }
      into.push(chunk);
    };
    child.stdout?.on('data', collect(out));
    child.stderr?.on('data', collect(errOut));
    const finish = (err: (Error & { code?: unknown; killed?: boolean; signal?: string | null }) | undefined): void => {
      live.delete(child); // only here: a child sent a kill stays registered until it has really gone
      clearTimeout(timer);
      if (settled) {
        return;
      }
      settled = true;
      const stdout = Buffer.concat(out).toString('utf8');
      const stderr = Buffer.concat(errOut).toString('utf8');
      if (err) {
        reject(Object.assign(err, { stderr, stdout }));
      } else {
        resolve({ stdout });
      }
    };
    child.on('error', (e: NodeJS.ErrnoException) => finish(e));
    child.on('close', (code, signal) => {
      if (size > MAX_BUFFER) {
        finish(Object.assign(new Error('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }));
      } else if (code === 0) {
        finish(undefined);
      } else {
        const why = signal ? `killed by ${signal}` : `exit code ${code}`;
        finish(Object.assign(new Error(`Command failed: ${options.command ?? 'bd'} ${args.join(' ')} (${why})\n${Buffer.concat(errOut).toString('utf8')}`), { code: code ?? undefined, killed: signal !== null, signal }));
      }
    });
    live.add(child);
    // bw-qvwf: the OS pid, so a bd.exe that never exits can be matched to its span (an instant under it).
    traceInstant('bd spawned', 'bd', { pid: child.pid });
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      killTree(child, false);
      reject(Object.assign(new Error(`bd ${args[0] ?? ''} produced no result within ${Math.round(timeoutMs / 1000)}s and was stopped`), { code: BD_TIMEOUT_CODE, stderr: '', stdout: '' }));
    }, timeoutMs);
    child.stdin?.on('error', () => undefined); // a killed child closes its pipe
    child.stdin?.end(stdin ?? '');
  });
}

/** bd verbs that only read. */
const READ_VERBS = new Set(['list', 'show', 'comments', 'ready', 'blocked', 'children', 'count', 'search', 'query', 'stats']);

/** True for a call that changes nothing (so two identical ones can share one process). */
export function isReadCall(args: string[], stdin?: string): boolean {
  if (stdin) {
    return false;
  }
  if (args[0] === 'comments' && args[1] === 'add') {
    return false;
  }
  // A bare `export` prints to stdout; with `-o` it writes a file, so only the bare form is a read.
  return READ_VERBS.has(args[0] ?? '') || (args[0] === 'dep' && args[1] === 'list') || (args[0] === 'export' && args.length === 1);
}

const inflight = new Map<string, Promise<{ stdout: string }>>();

/**
 * Forgets the reads in flight, so the next identical read starts its own call. Called when a write
 * settles: a read that began before then may not show the write, and a caller reading its own write
 * back must not be handed that older answer. (The reads themselves carry on for whoever holds them.)
 */
export function invalidateReads(): void {
  inflight.clear();
}

/**
 * Runs `run` for the call, but while an identical read (same cwd, args, env) is outstanding hands
 * every caller that one promise rather than starting another process. A write always runs, and
 * when it settles the reads in flight stop being shared (`invalidateReads`).
 */
export function coalesceRead(
  args: string[],
  cwd: string,
  stdin: string | undefined,
  env: Record<string, string> | undefined,
  run: () => Promise<{ stdout: string }>,
): Promise<{ stdout: string }> {
  if (!isReadCall(args, stdin)) {
    return run().finally(invalidateReads);
  }
  const key = JSON.stringify([cwd, args, env ?? null]);
  const pending = inflight.get(key);
  if (pending) {
    return pending;
  }
  const started = run().finally(() => {
    if (inflight.get(key) === started) {
      inflight.delete(key);
    }
  });
  inflight.set(key, started);
  return started;
}
