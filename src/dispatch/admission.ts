/**
 * Admission (bw-szyr.2, decision "Accuracy over precision", docs/design/runtime-performance.md "Admission"):
 * one answer to "may one more piece of heavy work start now", shared by session starts (the wait queue), verify
 * runs and merge reruns (the merge queue). Starts are adaptive only: no fixed rhythm, just measured headroom.
 *
 * Headroom is the host's own recent event-loop lag (`EventLoopRecorder.recentLagMs`) and the last `bd` call
 * latencies (`metrics/bdLatency.ts`, fed by `execBd`), against the thresholds in `ADMISSION`. What is already in
 * flight counts too: a start is never admitted beside a verify or rerun, and a verify or rerun is never admitted
 * beside a start. Pure apart from the injected signals and clock; no `vscode` import.
 */

/** Thresholds, named on docs/design/runtime-performance.md "Admission". */
export const ADMISSION = {
  /** The host's event-loop delay p99 above this (ms) means the cockpit is lagging: no heavy work starts. A healthy host sits near the 10 ms sampling resolution. */
  lagP99Ms: 200,
  /** The median of the last `bdSamples` bd calls above this (ms) means the store is slow: no heavy work starts. A healthy call is about 165 ms on Windows. */
  bdMedianMs: 2000,
  /** How many of the latest bd calls the median is taken over; fewer recorded means no verdict (admit). */
  bdSamples: 5,
  /** A denied pass or a wait for admission looks again after this long (ms). */
  recheckMs: 2000,
  /** One reading of the signals is reused this long (ms), so several askers in one tick do not each reset the lag window. */
  readingCacheMs: 1000,
  /** A verify or rerun that has waited this long (ms) goes ahead anyway: a merge must not wait forever on a host that never recovers. */
  mergeMaxWaitMs: 10 * 60 * 1000,
} as const;

/** The kinds of heavy work sharing the budget. */
export type WorkKind = 'start' | 'verify' | 'rerun';

export type DenyReason = 'lag' | 'bd-slow' | 'start-in-progress' | 'verify-in-flight' | 'rerun-in-flight';

export type AdmissionDecision = { ok: true } | { ok: false; reason: DenyReason; message: string };

/** What admission reads. Either may be unknown (no reading yet, a test host): unknown admits. */
export interface HeadroomSignals {
  /** The event-loop delay p99 (ms) over the most recent window, or undefined with no reading. */
  lagMs(): number | undefined;
  /** The latencies (ms) of the most recent bd calls, oldest first. */
  bdLatenciesMs(): readonly number[];
}

/** What the wait queue and the merge queue need of admission. */
export interface AdmissionPort {
  /** Admit `kind` now, or say why not. An admitted piece of work is in flight until `release`. */
  tryBegin(kind: WorkKind): ({ ok: true; release(): void }) | { ok: false; reason: DenyReason; message: string };
  /** Wait until `kind` is admitted (looking again every `recheckMs`), then hold it until `release`. */
  acquire(kind: WorkKind): Promise<() => void>;
  /** The wait queue says whether queued beads are waiting for headroom; the row reads it. */
  setWaiting(waiting: boolean): void;
  isWaiting(): boolean;
}

export interface AdmissionOptions {
  clock?: () => number;
  /** Resolves after `ms`; tests drive it. */
  sleep?: (ms: number) => Promise<void>;
  /** Overrides `ADMISSION.readingCacheMs`. */
  cacheMs?: number;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export class Admission implements AdmissionPort {
  private readonly inFlight: Record<WorkKind, number> = { start: 0, verify: 0, rerun: 0 };
  private reading: { at: number; lag: number | undefined; bd: readonly number[] } | undefined;
  private waiting = false;
  private readonly listeners: Array<() => void> = [];
  private readonly clock: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly cacheMs: number;

  constructor(
    private readonly signals: HeadroomSignals,
    opts: AdmissionOptions = {},
  ) {
    this.clock = opts.clock ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()));
    this.cacheMs = opts.cacheMs ?? ADMISSION.readingCacheMs;
  }

  /** May `kind` begin now? Does not take it; see `tryBegin`. */
  check(kind: WorkKind): AdmissionDecision {
    if (kind === 'start') {
      if (this.inFlight.rerun > 0) {
        return { ok: false, reason: 'rerun-in-flight', message: 'a merge rerun is running' };
      }
      if (this.inFlight.verify > 0) {
        return { ok: false, reason: 'verify-in-flight', message: 'a verify run is running' };
      }
      if (this.inFlight.start > 0) {
        return { ok: false, reason: 'start-in-progress', message: 'a session start is in progress' };
      }
    } else if (this.inFlight.start > 0) {
      return { ok: false, reason: 'start-in-progress', message: 'a session start is in progress' };
    }
    const r = this.read();
    if (r.lag !== undefined && r.lag > ADMISSION.lagP99Ms) {
      return { ok: false, reason: 'lag', message: `the cockpit is lagging (event loop p99 ${Math.round(r.lag)} ms, over ${ADMISSION.lagP99Ms} ms)` };
    }
    const recent = r.bd.slice(-ADMISSION.bdSamples);
    if (recent.length >= ADMISSION.bdSamples && median(recent) > ADMISSION.bdMedianMs) {
      return { ok: false, reason: 'bd-slow', message: `bd is slow (median of the last ${ADMISSION.bdSamples} calls ${Math.round(median(recent))} ms, over ${ADMISSION.bdMedianMs} ms)` };
    }
    return { ok: true };
  }

  tryBegin(kind: WorkKind): ({ ok: true; release(): void }) | { ok: false; reason: DenyReason; message: string } {
    const d = this.check(kind);
    if (!d.ok) {
      return d;
    }
    this.inFlight[kind]++;
    let released = false;
    return {
      ok: true,
      release: () => {
        if (!released) {
          released = true;
          this.inFlight[kind]--;
        }
      },
    };
  }

  async acquire(kind: WorkKind): Promise<() => void> {
    const began = this.clock();
    for (;;) {
      const t = this.tryBegin(kind);
      if (t.ok) {
        return t.release;
      }
      if (this.clock() - began >= ADMISSION.mergeMaxWaitMs) {
        this.inFlight[kind]++;
        let released = false;
        return () => {
          if (!released) {
            released = true;
            this.inFlight[kind]--;
          }
        };
      }
      await this.sleep(ADMISSION.recheckMs);
    }
  }

  setWaiting(waiting: boolean): void {
    if (this.waiting !== waiting) {
      this.waiting = waiting;
      for (const l of [...this.listeners]) {
        l();
      }
    }
  }

  isWaiting(): boolean {
    return this.waiting;
  }

  /** Told when `isWaiting` changes (the cockpit re-derives the queued rows). */
  onWaitingChange(listener: () => void): { dispose(): void } {
    this.listeners.push(listener);
    return { dispose: () => void this.listeners.splice(this.listeners.indexOf(listener) >>> 0, 1) };
  }

  private read(): { lag: number | undefined; bd: readonly number[] } {
    const now = this.clock();
    if (!this.reading || now - this.reading.at >= this.cacheMs) {
      this.reading = { at: now, lag: this.signals.lagMs(), bd: this.signals.bdLatenciesMs() };
    }
    return this.reading;
  }
}
