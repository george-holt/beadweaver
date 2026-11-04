/**
 * The catch-up's slow timer (docs/design/main-authority.md 4.4, bw-mjzh.3): one catch-up per `catchUpMinutes`
 * while at least one session is live, none otherwise, none when the setting is 0. It is the only periodic reader
 * of origin; a change in the bead store is deliberately not a trigger (`storeChanged` exists so a test can prove
 * that), and a catch-up still running when the next tick comes is not overlapped.
 *
 * The clock is injected (`FakeClock` in tests, the real timers by default), so the cadence is tested without waiting.
 */

export interface TimerClock {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface CatchUpTimerDeps {
  /** `beadweaver.git.catchUpMinutes`: read at every start and every tick, so a change applies without a reload; 0 is off. */
  minutes: () => number;
  /** Is any session live right now. */
  live: () => boolean;
  catchUp: () => Promise<void>;
  clock?: TimerClock;
}

export const DEFAULT_CATCH_UP_MINUTES = 5;

/** `catchUpMinutes` from a raw setting value: a whole number of minutes, 0 off; anything else the default. */
export function catchUpMinutes(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : DEFAULT_CATCH_UP_MINUTES;
}

export class CatchUpTimer {
  private handle: unknown;
  private running = false;
  private readonly clock: TimerClock;

  constructor(private readonly deps: CatchUpTimerDeps) {
    this.clock = deps.clock ?? { setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (h) => clearInterval(h as NodeJS.Timeout) };
  }

  /** Starts ticking every minute; a tick runs a catch-up only when `catchUpMinutes` have passed since the last one. */
  start(): void {
    this.dispose();
    let sinceLast = 0;
    this.handle = this.clock.setInterval(() => {
      const every = this.deps.minutes();
      if (every <= 0 || !this.deps.live()) {
        sinceLast = 0; // the interval counts from when sessions are live again
        return;
      }
      sinceLast++;
      if (sinceLast < every || this.running) {
        return;
      }
      sinceLast = 0;
      this.running = true;
      void this.deps.catchUp().catch(() => undefined).finally(() => {
        this.running = false;
      });
    }, 60_000);
  }

  /** The bead store changed. Not a trigger: this is a no-op, kept so the rule has one named place. */
  storeChanged(): void {
    // intentionally empty
  }

  dispose(): void {
    if (this.handle !== undefined) {
      this.clock.clearInterval(this.handle);
      this.handle = undefined;
    }
  }
}
