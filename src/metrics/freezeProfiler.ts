/**
 * A CPU profile of an extension-host freeze, captured while it happens (bw-fyuk).
 *
 * The event-loop record (eventLoop.ts) says a window froze for 12 to 50 s but not what ran, and VS Code saves no
 * profile for it. Profiling the host thread from itself cannot work during a freeze, so a worker thread watches a
 * heartbeat the host writes into shared memory; when the host has not beaten for `thresholdMs` the worker attaches to the
 * host thread's inspector (`Session.connectToMainThread`), profiles until the host beats again (or `maxProfileMs`), and
 * writes `<home>/metrics/freeze-profiles/<time>-<session>.cpuprofile` with a `.json` beside it (stall length, window,
 * build). Load the profile in Chrome DevTools or VS Code; map it with the build's source maps.
 *
 * Limit, stated in the sidecar: a host blocked inside one native call (a synchronous `spawnSync`, `readFileSync`)
 * only answers the inspector when that call returns, so `profileStartedAfterMs` close to `stalledMs` means the profile
 * missed the freeze and the sidecar's timing is the evidence instead.
 *
 * Production only, like the other metrics: `enabled: false` starts nothing. No `vscode` import.
 */

import * as path from 'path';
import { Worker } from 'worker_threads';
import { BuildIdentity, buildIdentity, WriterIdentity } from './deployLog';

/** `<home>/metrics/freeze-profiles`. */
export function freezeProfilesDir(home: string): string {
  return path.join(home, 'metrics', 'freeze-profiles');
}

/** The sidecar written beside each profile. */
export interface FreezeSidecar {
  v: 1;
  /** When the worker saw the stall. */
  detectedAt: string;
  /** How long the host had not beaten when the profile was stopped. */
  stalledMs: number;
  /** How long after the stall began the profiler was started: close to `stalledMs`, the host answered only when it unblocked. */
  profileStartedAfterMs: number;
  profile: string;
  commit?: string;
  dirty?: boolean;
  session?: string;
  version?: string;
  workspace?: string;
}

export interface FreezeProfilerOptions {
  /** False (the test host, F5): nothing is started. */
  enabled: boolean;
  home: string;
  /** A host silent this long is a freeze. Default 3 s. */
  thresholdMs?: number;
  /** The host's heartbeat period. Default 250 ms. */
  heartbeatMs?: number;
  /** Longest one profile runs. Default 60 s. */
  maxProfileMs?: number;
  /** Profiles kept; older ones are deleted. Default 10. */
  keep?: number;
  build?: BuildIdentity;
  instance?: WriterIdentity;
  onError?: (message: string) => void;
}

/** Runs in the worker thread; plain JS because the worker is created from this string, so no second bundle entry. */
const WORKER_SOURCE = String.raw`
const { workerData, parentPort } = require('worker_threads');
const { Session } = require('inspector');
const fs = require('fs');
const path = require('path');
const o = workerData;
const beat = new Float64Array(o.shared);
let profiling = false;

function prune() {
  try {
    const files = fs.readdirSync(o.dir).filter((f) => f.endsWith('.cpuprofile')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - o.keep))) {
      fs.rmSync(path.join(o.dir, f), { force: true });
      fs.rmSync(path.join(o.dir, f.replace(/\.cpuprofile$/, '.json')), { force: true });
    }
  } catch {}
}

function capture(stalledSince) {
  profiling = true;
  const detectedAt = Date.now();
  const session = new Session();
  const fail = (e) => { parentPort.postMessage({ error: String((e && e.message) || e) }); profiling = false; try { session.disconnect(); } catch {} };
  try {
    session.connectToMainThread();
  } catch (e) {
    return fail(e);
  }
  session.post('Profiler.enable', (e1) => {
    if (e1) return fail(e1);
    session.post('Profiler.start', (e2) => {
      if (e2) return fail(e2);
      const startedAfter = Date.now() - stalledSince;
      const poll = setInterval(() => {
        if (Date.now() - beat[0] < o.heartbeatMs * 2 || Date.now() - detectedAt > o.maxProfileMs) {
          clearInterval(poll);
          const stalledMs = Math.max(0, beat[0] - stalledSince);
          session.post('Profiler.stop', (e3, r) => {
            try { session.disconnect(); } catch {}
            profiling = false;
            if (e3 || !r) return parentPort.postMessage({ error: String((e3 && e3.message) || 'no profile') });
            fs.mkdirSync(o.dir, { recursive: true });
            const stamp = new Date(detectedAt).toISOString().replace(/[:.]/g, '-');
            const base = stamp + (o.id.session ? '-' + String(o.id.session).slice(0, 8) : '');
            const profileName = base + '.cpuprofile';
            fs.writeFileSync(path.join(o.dir, profileName), JSON.stringify(r.profile));
            const sidecar = Object.assign({ v: 1, detectedAt: new Date(detectedAt).toISOString(), stalledMs: Math.max(stalledMs, Date.now() - stalledSince), profileStartedAfterMs: startedAfter, profile: profileName }, o.id);
            fs.writeFileSync(path.join(o.dir, base + '.json'), JSON.stringify(sidecar) + '\n');
            prune();
            parentPort.postMessage({ wrote: profileName });
          });
        }
      }, o.heartbeatMs);
    });
  });
}

setInterval(() => {
  if (profiling) return;
  const last = beat[0];
  if (Date.now() - last >= o.thresholdMs) capture(last);
}, Math.max(50, Math.floor(o.thresholdMs / 4)));
`;

export class FreezeProfiler {
  private worker: Worker | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readonly beat = new Float64Array(new SharedArrayBuffer(8));
  private readonly wrote: Array<(name: string) => void> = [];

  constructor(private readonly opts: FreezeProfilerOptions) {}

  /** Starts the heartbeat and the watcher. A disabled profiler does nothing; a start failure is reported, never thrown. */
  start(): void {
    if (!this.opts.enabled || this.worker) {
      return;
    }
    const heartbeatMs = this.opts.heartbeatMs ?? 250;
    const build = this.opts.build ?? buildIdentity();
    const beat = (): void => {
      this.beat[0] = Date.now();
    };
    beat();
    this.timer = setInterval(beat, heartbeatMs);
    this.timer.unref?.();
    try {
      const id = { commit: build?.commit, dirty: build?.dirty, session: this.opts.instance?.session, version: this.opts.instance?.version, workspace: this.opts.instance?.workspace };
      this.worker = new Worker(WORKER_SOURCE, {
        eval: true,
        workerData: {
          shared: this.beat.buffer,
          dir: freezeProfilesDir(this.opts.home),
          thresholdMs: this.opts.thresholdMs ?? 3000,
          heartbeatMs,
          maxProfileMs: this.opts.maxProfileMs ?? 60_000,
          keep: this.opts.keep ?? 10,
          id: JSON.parse(JSON.stringify(id)) as unknown,
        },
      });
      this.worker.unref();
      this.worker.on('message', (m: { wrote?: string; error?: string }) => {
        if (m.error) {
          this.opts.onError?.(`freeze profiler: ${m.error}`);
        } else if (m.wrote) {
          this.wrote.splice(0).forEach((f) => f(m.wrote as string));
        }
      });
      this.worker.on('error', (e) => this.opts.onError?.(`freeze profiler: ${e.message}`));
    } catch (e) {
      this.opts.onError?.(`freeze profiler: could not start: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Resolves with the profile's file name once the next one is written (tests). */
  nextProfile(): Promise<string> {
    return new Promise((resolve) => this.wrote.push(resolve));
  }

  /** Stops the heartbeat and the watcher. */
  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    const w = this.worker;
    this.worker = undefined;
    await w?.terminate();
  }
}

export function createFreezeProfiler(opts: FreezeProfilerOptions): FreezeProfiler {
  return new FreezeProfiler(opts);
}

/** For tests: blocks this thread for `ms`, like a synchronous call would. */
export function busyWait(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // spin
  }
}
