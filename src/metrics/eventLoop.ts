/**
 * Extension-host event-loop delay (bw-cztr, epic bw-drwg; docs/design/delivery-metrics.md "Event-loop delay").
 *
 * `perf_hooks.monitorEventLoopDelay` runs for the life of the extension host. Every `WINDOW_MS` (5 minutes) and on
 * deactivate, `sample()` appends `{p50, p99, max, count, commit}` (milliseconds) for the window just ended to
 * `<home>/metrics/event-loop/YYYY-MM-DD.jsonl` and resets the histogram, so each line describes its own window. A
 * window with no observations writes nothing (a line of zeros would read as a perfectly responsive host).
 *
 * Production only, like the latency samples: `createEventLoopRecorder({ enabled: false })` (the test host and F5)
 * never starts the monitor and never touches the home. Files older than `RETENTION_DAYS` are pruned; a write failure
 * is reported through `onError` and never thrown. Report-only: no budget until a week of data exists.
 * No `vscode` import: the histogram, clock, timer and home are injectable.
 */

import * as fs from 'fs';
import * as path from 'path';
import { monitorEventLoopDelay } from 'perf_hooks';
import { pruneLatency } from './actionLatency';
import { BuildIdentity, buildIdentity, WriterIdentity } from './deployLog';

/** Five minutes between samples. */
export const WINDOW_MS = 5 * 60 * 1000;

/** The part of `perf_hooks.IntervalHistogram` this reads. Values are nanoseconds. */
export interface DelayHistogram {
  percentile(p: number): number;
  readonly max: number;
  readonly count: number;
  enable(): boolean;
  disable(): boolean;
  reset(): void;
}

export interface EventLoopSample {
  v: 1;
  at: string;
  p50: number;
  p99: number;
  max: number;
  count: number;
  commit?: string;
  dirty?: boolean;
  /** The writing window's `vscode.env.sessionId` (bw-eguh). */
  session?: string;
  /** The writing extension's package.json version (bw-eguh). */
  version?: string;
  /** The writing window's workspace folder (bw-fyuk); absent when no folder is open. */
  workspace?: string;
}

export interface EventLoopOptions {
  /** False (the test host, F5): nothing is monitored and nothing is written. */
  enabled: boolean;
  home: string;
  histogram?: DelayHistogram;
  /** A second histogram for `recentLagMs` (bw-szyr.2); with an injected `histogram` and none here, `recentLagMs` is undefined. */
  recentHistogram?: DelayHistogram;
  wall?: () => Date;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  build?: BuildIdentity;
  /** The window and extension version writing the lines (bw-eguh); omitted, the lines carry neither. */
  instance?: WriterIdentity;
  onError?: (message: string) => void;
}

/** `<home>/metrics/event-loop`. */
export function eventLoopDir(home: string): string {
  return path.join(home, 'metrics', 'event-loop');
}

/** `recentLagMs` takes a new reading only over at least this many observations (10 ms resolution: about a second of loop time). */
const MIN_RECENT = 50;

const toMs =(ns: number): number => Math.round((ns / 1e6) * 100) / 100;

export class EventLoopRecorder {
  private readonly histogram: DelayHistogram | undefined;
  /** The short-window histogram `recentLagMs` reads (bw-szyr.2). */
  private readonly recent: DelayHistogram | undefined;
  private lastRecent: number | undefined;
  private readonly wall: () => Date;
  private readonly build: BuildIdentity | undefined;
  private timer: unknown;
  private started = false;
  private chain: Promise<void> = Promise.resolve();
  private prunedFor = '';

  constructor(private readonly opts: EventLoopOptions) {
    this.histogram = opts.enabled ? (opts.histogram ?? monitorEventLoopDelay({ resolution: 10 })) : undefined;
    this.recent = opts.enabled ? (opts.recentHistogram ?? (opts.histogram ? undefined : monitorEventLoopDelay({ resolution: 10 }))) : undefined;
    this.wall = opts.wall ?? (() => new Date());
    this.build = opts.build ?? buildIdentity();
  }

  /** Starts the monitor and the five-minute timer. A disabled recorder does nothing. */
  start(): void {
    if (!this.histogram || this.started) {
      return;
    }
    this.started = true;
    this.histogram.enable();
    this.recent?.enable();
    const tick = (): void => {
      this.sample();
      this.timer = set(tick);
    };
    const set = (fn: () => void): unknown => {
      if (this.opts.setTimer) {
        return this.opts.setTimer(fn, WINDOW_MS);
      }
      const t = setTimeout(fn, WINDOW_MS);
      t.unref?.();
      return t;
    };
    this.timer = set(tick);
  }

  /** Records the window since the last sample (or start), then resets the histogram. Returns what it appended, if anything. */
  sample(): EventLoopSample | undefined {
    const h = this.histogram;
    if (!h || !this.started) {
      return undefined;
    }
    const count = h.count;
    let sample: EventLoopSample | undefined;
    if (count > 0) {
      sample = {
        v: 1,
        at: this.wall().toISOString(),
        p50: toMs(h.percentile(50)),
        p99: toMs(h.percentile(99)),
        max: toMs(h.max),
        count,
        commit: this.build?.commit,
        dirty: this.build?.dirty,
        session: this.opts.instance?.session,
        version: this.opts.instance?.version,
        workspace: this.opts.instance?.workspace,
      };
      this.append(sample);
    }
    h.reset();
    return sample;
  }

  /**
   * The event-loop delay p99 (ms) since the last call, for admission (bw-szyr.2): a short window of its own, so the
   * five-minute samples above are untouched. Fewer than `MIN_RECENT` observations since the last call (it was asked
   * moments ago) repeats the last answer; none ever, or a disabled recorder, is undefined (admission then admits).
   */
  recentLagMs(): number | undefined {
    const h = this.recent;
    if (!h || !this.started) {
      return undefined;
    }
    if (h.count >= MIN_RECENT) {
      this.lastRecent = toMs(h.percentile(99));
      h.reset();
    }
    return this.lastRecent;
  }

  /** Takes the final sample and stops the monitor. Resolves once the write is done (or failed). */
  async stop(): Promise<void> {
    if (this.histogram && this.started) {
      this.sample();
      this.started = false;
      (this.opts.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout)))(this.timer);
      this.histogram.disable();
      this.recent?.disable();
    }
    await this.flush();
  }

  flush(): Promise<void> {
    return this.chain;
  }

  private append(sample: EventLoopSample): void {
    const dir = eventLoopDir(this.opts.home);
    const day = sample.at.slice(0, 10);
    const line = `${JSON.stringify(sample)}\n`;
    this.chain = this.chain.then(async () => {
      try {
        await fs.promises.mkdir(dir, { recursive: true });
        await fs.promises.appendFile(path.join(dir, `${day}.jsonl`), line);
        if (this.prunedFor !== day) {
          this.prunedFor = day;
          await pruneLatency(dir, new Date(sample.at));
        }
      } catch (err) {
        try {
          this.opts.onError?.(`event loop delay: could not record sample: ${err instanceof Error ? err.message : String(err)}`);
        } catch {
          // Logging must not fail either.
        }
      }
    });
  }
}

/** The recorder for this host: `enabled` is true only in production mode. */
export function createEventLoopRecorder(opts: EventLoopOptions): EventLoopRecorder {
  return new EventLoopRecorder(opts);
}
