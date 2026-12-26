/**
 * Extension-host freeze profiles (bw-fyuk, bw-axfv; docs/design/delivery-metrics.md "Freeze profiles").
 *
 * The event-loop record (eventLoop.ts) says THAT the host stalled; this says WHAT was running. An in-process
 * `inspector.Session` samples the host's CPU all the time, in rolling `SEGMENT_MS` segments. A heartbeat timer notices
 * when it ran late: a stall of `FREEZE_MS` or more means the open segment holds the blocked code, so it is written as
 * `<home>/metrics/freeze-profiles/<time>-<session>.cpuprofile` with a `.json` beside it (stall length, window, build,
 * the Beadweaver function responsible). Every other segment is dropped. The sampler has its own thread, so it keeps
 * sampling while the host is blocked, a synchronous call (`spawnSync`, `readFileSync`) included. Starting a profiler
 * only once a stall is seen does not: the host answers that request only when the blocking call returns.
 *
 * Bounded on disk: at most `KEEP` freezes and `MAX_TOTAL_BYTES` in all (oldest dropped first), and a profile over
 * `MAX_PROFILE_BYTES` is not written, leaving the sidecar. Production only, like the other metrics: `enabled: false`
 * (the test host, F5) opens no session; `BEADWEAVER_FREEZE_PROFILE=0` turns it off in production. A failure is reported
 * through `onError`, never thrown. No `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';
import { performance } from 'perf_hooks';
import { Session } from 'inspector';
import { BuildIdentity, buildIdentity, WriterIdentity } from './deployLog';

/** A stall this long (ms) is kept. */
export const FREEZE_MS = 3000;
/** How often the heartbeat runs, and so how far a recorded stall length can be off. */
export const HEARTBEAT_MS = 250;
/** A profile segment is restarted after this long. */
export const SEGMENT_MS = 10_000;
/** The sampler's interval, microseconds. */
export const SAMPLING_INTERVAL_US = 1000;
export const KEEP = 50;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
export const MAX_PROFILE_BYTES = 4 * 1024 * 1024;

/** `<home>/metrics/freeze-profiles`. */
export function freezeProfilesDir(home: string): string {
  return path.join(home, 'metrics', 'freeze-profiles');
}

/** The parts of a V8 `.cpuprofile` this reads. */
export interface CpuProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number; columnNumber?: number };
  children?: number[];
}
export interface CpuProfile {
  nodes: CpuProfileNode[];
  /** Microseconds. */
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

/** The `.json` written beside each profile. */
export interface FreezeSidecar extends FreezeSummary {
  v: 1;
  /** When the host answered again. */
  detectedAt: string;
  /** How long the host was blocked. */
  stalledMs: number;
  /** The `.cpuprofile` beside this file; absent when it was over `MAX_PROFILE_BYTES`. */
  profile?: string;
  commit?: string;
  dirty?: boolean;
  session?: string;
  version?: string;
  workspace?: string;
}

export interface FreezeProfilerOptions {
  /** False (the test host, F5): no session is opened and nothing is written. */
  enabled: boolean;
  home: string;
  thresholdMs?: number;
  heartbeatMs?: number;
  segmentMs?: number;
  keep?: number;
  maxTotalBytes?: number;
  maxProfileBytes?: number;
  /** Which stack frames are Beadweaver's own; default `isOwnFrame`. */
  isOwn?: (url: string) => boolean;
  build?: BuildIdentity;
  instance?: WriterIdentity;
  onError?: (message: string) => void;
  /** The inspector session to profile through; default a new `inspector.Session`. A test stands in a slow one. */
  openSession?: () => Session;
}

/** Our own code: a script file that is not a Node builtin, a dependency, or VS Code's own bundle. */
export function isOwnFrame(url: string): boolean {
  if (!url || url.startsWith('node:') || url.startsWith('internal/') || url.startsWith('wasm:')) {
    return false;
  }
  const u = url.replace(/\\/g, '/');
  return !u.includes('/node_modules/') && !u.includes('/resources/app/');
}

/**
 * Self time by function and by our own function, over the last `lastMs` of the profile (all of it by default): the
 * segment also holds the quiet seconds before a stall, which must not be blamed for it.
 */
export function summarizeProfile(profile: CpuProfile, isOwn: (url: string) => boolean = isOwnFrame, lastMs = Infinity): FreezeSummary {
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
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
  const from = profile.endTime - lastMs * 1000;
  let at = profile.startTime;
  for (let i = 0; i < samples.length; i++) {
    at += deltas[i] ?? 0;
    // A sample's time is the gap to the next sample: V8 stamps the delta on the sample that follows the work.
    const ms = (deltas[i + 1] ?? deltas[i] ?? 0) / 1000;
    const leaf = byId.get(samples[i]);
    if (at < from || !leaf || leaf.callFrame.functionName === '(idle)' || leaf.callFrame.functionName === '(program)') {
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
  private session: Session | undefined;
  private timer: NodeJS.Timeout | undefined;
  private segmentStart = 0;
  private lastBeat = 0;
  private segmentOpen = false;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly opts: FreezeProfilerOptions) {}

  /** Opens the session, starts the first segment and the heartbeat. A disabled profiler does nothing. */
  start(): void {
    if (!this.opts.enabled || this.session) {
      return;
    }
    try {
      const s = this.opts.openSession?.() ?? new Session();
      s.connect();
      this.session = s;
      s.post('Profiler.enable', (e1) => {
        if (e1) {
          return this.fail('could not enable the profiler', e1);
        }
        s.post('Profiler.setSamplingInterval', { interval: SAMPLING_INTERVAL_US }, () => this.startSegment());
      });
    } catch (err) {
      this.fail('could not open a session', err);
      return;
    }
    this.lastBeat = performance.now();
    this.timer = setInterval(() => this.heartbeat(), this.opts.heartbeatMs ?? HEARTBEAT_MS);
    this.timer.unref?.();
  }

  /** How long since the last beat is how long the loop was blocked. A stall closes the segment at once, so it is kept. */
  private heartbeat(): void {
    const t = performance.now();
    const gap = t - this.lastBeat;
    this.lastBeat = t;
    const frozen = gap >= (this.opts.thresholdMs ?? FREEZE_MS);
    if (frozen || t - this.segmentStart >= (this.opts.segmentMs ?? SEGMENT_MS)) {
      this.endSegment(frozen ? Math.round(gap) : 0);
    }
  }

  /** Closes the open segment, keeping it when it held a stall of `stalledMs`, and opens the next. */
  private endSegment(stalledMs: number): void {
    const s = this.session;
    if (!s || !this.segmentOpen) {
      return;
    }
    this.segmentOpen = false;
    s.post('Profiler.stop', (err, result) => {
      if (err) {
        this.fail('could not stop the profile', err);
      } else if (stalledMs > 0) {
        this.save(stalledMs, result.profile as CpuProfile);
      }
      this.startSegment();
      // An in-process session answers before `post` returns, so stopping a large profile blocks the loop itself (seconds
      // on GitHub CI under coverage). That time is the profiler's own: counted, it is saved as a second freeze, whose
      // own stop is a third (bw-dcgzy).
      this.lastBeat = performance.now();
    });
  }

  private startSegment(): void {
    const s = this.session;
    if (!s || this.segmentOpen) {
      return;
    }
    s.post('Profiler.start', (err) => {
      if (err) {
        return this.fail('could not start a profile', err);
      }
      this.segmentOpen = true;
      this.segmentStart = performance.now();
    });
  }

  private save(stalledMs: number, profile: CpuProfile): void {
    const detectedAt = new Date().toISOString();
    const session = this.opts.instance?.session;
    const base = detectedAt.replace(/[:.]/g, '-') + (session ? `-${session.slice(0, 8)}` : '');
    const body = JSON.stringify(profile);
    const fits = body.length <= (this.opts.maxProfileBytes ?? MAX_PROFILE_BYTES);
    const build = this.opts.build ?? buildIdentity();
    const sidecar: FreezeSidecar = {
      v: 1,
      detectedAt,
      stalledMs,
      ...summarizeProfile(profile, this.opts.isOwn, stalledMs),
      profile: fits ? `${base}.cpuprofile` : undefined,
      commit: build?.commit,
      dirty: build?.dirty,
      session,
      version: this.opts.instance?.version,
      workspace: this.opts.instance?.workspace,
    };
    const dir = freezeProfilesDir(this.opts.home);
    this.chain = this.chain.then(async () => {
      try {
        await fs.promises.mkdir(dir, { recursive: true });
        if (fits) {
          await fs.promises.writeFile(path.join(dir, `${base}.cpuprofile`), body);
        }
        await fs.promises.writeFile(path.join(dir, `${base}.json`), JSON.stringify(sidecar) + '\n');
        await pruneFreezeProfiles(dir, this.opts.keep ?? KEEP, this.opts.maxTotalBytes ?? MAX_TOTAL_BYTES);
      } catch (err) {
        this.fail('could not save a profile', err);
      }
    });
  }

  private fail(what: string, err: unknown): void {
    try {
      this.opts.onError?.(`freeze profiler: ${what}: ${err instanceof Error ? err.message : String(err)}`);
    } catch {
      // Logging must not fail either.
    }
  }

  /** Resolves once every freeze seen so far is written (or failed). */
  flush(): Promise<void> {
    return this.chain;
  }

  /** Stops the heartbeat, closes the session and waits for the last write. */
  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    const s = this.session;
    this.session = undefined;
    this.segmentOpen = false;
    try {
      // Disconnecting ends the profiler this session started.
      s?.disconnect();
    } catch (err) {
      this.fail('could not close the session', err);
    }
    await this.flush();
  }
}

/** Keeps the newest `keep` freezes (a `.json` and its `.cpuprofile`), within `maxTotalBytes`. Names sort by time. */
export async function pruneFreezeProfiles(dir: string, keep: number, maxTotalBytes: number): Promise<void> {
  const freezes = new Map<string, string[]>();
  for (const f of await fs.promises.readdir(dir)) {
    const m = /^(.*)\.(json|cpuprofile)$/.exec(f);
    if (m) {
      freezes.set(m[1], [...(freezes.get(m[1]) ?? []), path.join(dir, f)]);
    }
  }
  let total = 0;
  let kept = 0;
  let full = false;
  for (const base of [...freezes.keys()].sort().reverse()) {
    const files = freezes.get(base) as string[];
    let size = 0;
    for (const f of files) {
      size += (await fs.promises.stat(f).catch(() => undefined))?.size ?? 0;
    }
    full = full || kept >= keep || total + size > maxTotalBytes;
    if (full) {
      await Promise.all(files.map((f) => fs.promises.rm(f, { force: true })));
    } else {
      kept++;
      total += size;
    }
  }
}

/** The profiler for this host: `enabled` is true only in production mode (and unless the environment turns it off). */
export function createFreezeProfiler(opts: FreezeProfilerOptions): FreezeProfiler {
  return new FreezeProfiler({ ...opts, enabled: opts.enabled && process.env.BEADWEAVER_FREEZE_PROFILE !== '0' });
}
