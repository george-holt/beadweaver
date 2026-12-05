/**
 * Extension-host freeze profiles (bw-axfv, epic bw-drwg; docs/design/delivery-metrics.md "Freeze profiles").
 *
 * The event-loop recorder (eventLoop.ts) says THAT the host stalled; this says WHAT was running. An in-process
 * `inspector.Session` samples the host's CPU in rolling `SEGMENT_MS` segments. A heartbeat timer notices when it ran
 * late: a stall of `FREEZE_MS` or more means the segment holds the blocked code, so its profile is kept (with the
 * stall's length and the Beadweaver function responsible) as `<home>/metrics/freeze-profiles/<at>.json`; every
 * other segment is dropped. The segment ends on the same timer queue, so a blocked loop delays it until the stall is
 * over, and the profiler thread has sampled the whole stall meanwhile.
 *
 * Bounded on disk: at most `MAX_FILES` files and `MAX_TOTAL_BYTES` in all (oldest dropped first), and a profile
 * body over `MAX_PROFILE_BYTES` is dropped leaving the summary. Production only, like the event-loop recorder:
 * `enabled: false` (the test host, F5) never opens a session and never touches the home; `BEADWEAVER_FREEZE_PROFILE=0`
 * turns it off in production. A failure is reported through `onError`, never thrown.
 * No `vscode` import: the session, clock and timers are injectable.
 */

import * as fs from 'fs';
import * as path from 'path';
import { performance } from 'perf_hooks';
import { Session } from 'inspector';
import { BuildIdentity, buildIdentity, WriterIdentity } from './deployLog';

/** A stall this long (ms) is kept. */
export const FREEZE_MS = 5000;
/** How often the heartbeat runs, and so how late a stall can be noticed once it ends. */
export const HEARTBEAT_MS = 1000;
/** A profile segment is restarted after this long. */
export const SEGMENT_MS = 10000;
/** The sampler's interval, microseconds. */
export const SAMPLING_INTERVAL_US = 1000;
export const MAX_FILES = 50;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
export const MAX_PROFILE_BYTES = 4 * 1024 * 1024;

/** The parts of a V8 `.cpuprofile` this reads. */
export interface CpuProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number; columnNumber?: number };
  children?: number[];
}
export interface CpuProfile {
  nodes: CpuProfileNode[];
  startTime: number;
  endTime: number;
  samples?: number[];
  /** Microseconds between a sample and the one before it. */
  timeDeltas?: number[];
}

export interface FrameTime {
  functionName: string;
  url: string;
  /** 1-based. */
  line: number;
  ms: number;
}

export interface FreezeSummary {
  /** The function that held the CPU longest, wherever it lives (often a Node builtin such as `spawnSync`). */
  topSelf?: FrameTime;
  /** The Beadweaver function responsible: where the samples' stacks, walked from the leaf out, first meet our code. */
  culprit?: FrameTime;
}

export interface FreezeRecord extends FreezeSummary {
  v: 1;
  at: string;
  /** How long the loop was blocked, ms. */
  freezeMs: number;
  commit?: string;
  dirty?: boolean;
  session?: string;
  version?: string;
  /** The V8 profile of the segment; absent when it was over `MAX_PROFILE_BYTES`. */
  profile?: CpuProfile;
}

/** The part of `inspector.Session` this uses. */
export interface ProfilerSession {
  connect(): void;
  disconnect(): void;
  post(method: string, params: object | undefined, cb: (err: Error | null, result?: unknown) => void): void;
}

export interface FreezeProfilerOptions {
  /** False (the test host, F5): no session is opened and nothing is written. */
  enabled: boolean;
  home: string;
  session?: ProfilerSession;
  /** Milliseconds, monotonic. */
  now?: () => number;
  wall?: () => Date;
  freezeMs?: number;
  heartbeatMs?: number;
  segmentMs?: number;
  maxFiles?: number;
  maxTotalBytes?: number;
  maxProfileBytes?: number;
  /** Which stack frames are Beadweaver's own; default `isOwnFrame`. */
  isOwn?: (url: string) => boolean;
  build?: BuildIdentity;
  instance?: WriterIdentity;
  onError?: (message: string) => void;
}

/** `<home>/metrics/freeze-profiles`. */
export function freezeProfileDir(home: string): string {
  return path.join(home, 'metrics', 'freeze-profiles');
}

/** Whether the environment turns freeze profiling off (`BEADWEAVER_FREEZE_PROFILE=0`). */
export function freezeProfileDisabledByEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BEADWEAVER_FREEZE_PROFILE === '0';
}

/** Our own code: a script file that is not a Node builtin, a dependency, or VS Code's own bundle. */
export function isOwnFrame(url: string): boolean {
  if (!url || url.startsWith('node:') || url.startsWith('internal/') || url.startsWith('wasm:')) {
    return false;
  }
  const u = url.replace(/\\/g, '/');
  return !u.includes('/node_modules/') && !u.includes('/resources/app/');
}

/** Self time by function and by our own function, from a profile's samples. Empty profile, empty summary. */
export function summarizeProfile(profile: CpuProfile, isOwn: (url: string) => boolean = isOwnFrame): FreezeSummary {
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  if (!samples.length) {
    return {};
  }
  const byId = new Map<number, CpuProfileNode>();
  const parent = new Map<number, number>();
  for (const n of profile.nodes) {
    byId.set(n.id, n);
    for (const c of n.children ?? []) {
      parent.set(c, n.id);
    }
  }
  const key = (n: CpuProfileNode): string => `${n.callFrame.functionName}\u0000${n.callFrame.url}\u0000${n.callFrame.lineNumber}`;
  const self = new Map<string, FrameTime>();
  const own = new Map<string, FrameTime>();
  const add = (map: Map<string, FrameTime>, n: CpuProfileNode, ms: number): void => {
    const k = key(n);
    const e = map.get(k);
    if (e) {
      e.ms += ms;
    } else {
      map.set(k, { functionName: n.callFrame.functionName || '(anonymous)', url: n.callFrame.url, line: n.callFrame.lineNumber + 1, ms });
    }
  };
  for (let i = 0; i < samples.length; i++) {
    // A sample's time is the gap to the next sample: V8 stamps the delta on the sample that follows the work.
    const ms = (deltas[i + 1] ?? deltas[i] ?? 0) / 1000;
    const leaf = byId.get(samples[i]);
    if (!leaf || leaf.callFrame.functionName === '(idle)' || leaf.callFrame.functionName === '(program)') {
      continue;
    }
    add(self, leaf, ms);
    for (let id: number | undefined = leaf.id; id !== undefined; id = parent.get(id)) {
      const n = byId.get(id);
      if (n && isOwn(n.callFrame.url) && n.callFrame.functionName !== '(root)') {
        add(own, n, ms);
        break;
      }
    }
  }
  const top = (map: Map<string, FrameTime>): FrameTime | undefined => {
    let best: FrameTime | undefined;
    for (const f of map.values()) {
      if (!best || f.ms > best.ms) {
        best = f;
      }
    }
    return best && { ...best, ms: Math.round(best.ms) };
  };
  return { topSelf: top(self), culprit: top(own) };
}

export class FreezeProfiler {
  private readonly session: ProfilerSession | undefined;
  private readonly now: () => number;
  private readonly wall: () => Date;
  private readonly build: BuildIdentity | undefined;
  private timer: NodeJS.Timeout | undefined;
  private started = false;
  private segmentStart = 0;
  private lastBeat = 0;
  private frozenMs = 0;
  private segmentOpen = false;
  private chain: Promise<void> = Promise.resolve();
  private seq = 0;

  constructor(private readonly opts: FreezeProfilerOptions) {
    this.session = opts.enabled ? (opts.session ?? new Session()) : undefined;
    this.now = opts.now ?? (() => performance.now());
    this.wall = opts.wall ?? (() => new Date());
    this.build = opts.build ?? buildIdentity();
  }

  /** Opens the session, starts the first segment and the heartbeat. A disabled profiler does nothing. */
  start(): void {
    const s = this.session;
    if (!s || this.started) {
      return;
    }
    try {
      s.connect();
      this.started = true;
      s.post('Profiler.enable', undefined, (err) => {
        if (err) {
          this.fail('could not enable the profiler', err);
          return;
        }
        s.post('Profiler.setSamplingInterval', { interval: SAMPLING_INTERVAL_US }, () => this.startSegment());
      });
    } catch (err) {
      this.fail('could not open a session', err);
      return;
    }
    this.lastBeat = this.now();
    const beat = (this.opts.heartbeatMs ?? HEARTBEAT_MS);
    this.timer = setInterval(() => this.heartbeat(), beat);
    this.timer.unref?.();
  }

  /**
   * One heartbeat: how long since the last one is how long the loop was blocked (plus the interval). A stall at or
   * over the threshold marks this segment to be kept; the segment is then closed right away, so the stall is in it
   * alone and the next segment starts quiet.
   */
  heartbeat(): void {
    if (!this.started) {
      return;
    }
    const t = this.now();
    const gap = t - this.lastBeat;
    this.lastBeat = t;
    if (gap >= (this.opts.freezeMs ?? FREEZE_MS)) {
      this.frozenMs = Math.max(this.frozenMs, Math.round(gap));
    }
    if (this.frozenMs > 0 || t - this.segmentStart >= (this.opts.segmentMs ?? SEGMENT_MS)) {
      this.endSegment(true);
    }
  }

  /** Closes the open segment (keeping it if it held a freeze) and, when `restart`, opens the next. */
  private endSegment(restart: boolean): void {
    const s = this.session;
    if (!s || !this.segmentOpen) {
      return;
    }
    this.segmentOpen = false;
    const frozenMs = this.frozenMs;
    this.frozenMs = 0;
    s.post('Profiler.stop', undefined, (err, result) => {
      if (err) {
        this.fail('could not stop the profile', err);
      } else if (frozenMs > 0) {
        const profile = (result as { profile?: CpuProfile } | undefined)?.profile;
        if (profile) {
          this.keep(frozenMs, profile);
        }
      }
      if (restart && this.started) {
        this.startSegment();
      }
    });
  }

  private startSegment(): void {
    const s = this.session;
    if (!s || !this.started || this.segmentOpen) {
      return;
    }
    s.post('Profiler.start', undefined, (err) => {
      if (err) {
        this.fail('could not start a profile', err);
        return;
      }
      this.segmentOpen = true;
      this.segmentStart = this.now();
    });
  }

  private keep(freezeMs: number, profile: CpuProfile): void {
    const at = this.wall().toISOString();
    const summary = summarizeProfile(profile, this.opts.isOwn);
    const record: FreezeRecord = {
      v: 1,
      at,
      freezeMs,
      ...summary,
      commit: this.build?.commit,
      dirty: this.build?.dirty,
      session: this.opts.instance?.session,
      version: this.opts.instance?.version,
      profile,
    };
    let text = JSON.stringify(record);
    if (text.length > (this.opts.maxProfileBytes ?? MAX_PROFILE_BYTES)) {
      delete record.profile;
      text = JSON.stringify(record);
    }
    const dir = freezeProfileDir(this.opts.home);
    const name = `${at.replace(/[:.]/g, '-')}-${this.seq++}.json`;
    this.chain = this.chain.then(async () => {
      try {
        await fs.promises.mkdir(dir, { recursive: true });
        await fs.promises.writeFile(path.join(dir, name), text);
        await pruneFreezeProfiles(dir, this.opts.maxFiles ?? MAX_FILES, this.opts.maxTotalBytes ?? MAX_TOTAL_BYTES);
      } catch (err) {
        this.fail('could not save a profile', err);
      }
    });
  }

  private fail(what: string, err: unknown): void {
    try {
      this.opts.onError?.(`freeze profile: ${what}: ${err instanceof Error ? err.message : String(err)}`);
    } catch {
      // Logging must not fail either.
    }
  }

  /** Stops sampling and closes the session. Resolves once the last write is done (or failed). */
  async stop(): Promise<void> {
    if (this.session && this.started) {
      this.started = false;
      if (this.timer) {
        clearInterval(this.timer);
      }
      try {
        this.session.post('Profiler.stop', undefined, () => undefined);
        this.session.post('Profiler.disable', undefined, () => undefined);
        this.session.disconnect();
      } catch (err) {
        this.fail('could not close the session', err);
      }
    }
    await this.flush();
  }

  flush(): Promise<void> {
    return this.chain;
  }
}

/** Keeps the newest `maxFiles` files and, within them, at most `maxTotalBytes` (newest first). Names sort by time. */
export async function pruneFreezeProfiles(dir: string, maxFiles: number, maxTotalBytes: number): Promise<void> {
  const names = (await fs.promises.readdir(dir)).filter((f) => f.endsWith('.json')).sort().reverse();
  let total = 0;
  let kept = 0;
  for (const name of names) {
    const file = path.join(dir, name);
    const size = (await fs.promises.stat(file)).size;
    if (kept < maxFiles && total + size <= maxTotalBytes) {
      kept++;
      total += size;
    } else {
      await fs.promises.rm(file, { force: true });
    }
  }
}

/** The profiler for this host: `enabled` is true only in production mode (and unless the environment turns it off). */
export function createFreezeProfiler(opts: FreezeProfilerOptions): FreezeProfiler {
  return new FreezeProfiler({ ...opts, enabled: opts.enabled && !freezeProfileDisabledByEnv() });
}
