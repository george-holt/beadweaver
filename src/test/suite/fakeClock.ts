/**
 * A controllable clock for timing tests (bw-jztx.15): time moves only when the test calls `advance`, so a
 * debounce, a quiet window or a poll gives the same answer on a loaded machine as on an idle one.
 *
 * `advance(ms)` fires every timer that falls due, in time order (a timer scheduled by a fired timer fires in the
 * same pass if it is due), and after each one lets pending promise continuations run, so an `await`ing read
 * started by a timer has finished -- or parked on another fake timer -- before the next timer fires.
 */
export interface FakeTimer {
  readonly id: number;
}

interface Entry {
  id: number;
  at: number;
  fn: () => void;
  every?: number;
}

export class FakeClock {
  private t = 0;
  private nextId = 1;
  private entries: Entry[] = [];

  /** Current fake time, in ms since the clock was made. */
  now = (): number => this.t;

  setTimeout = (fn: () => void, ms: number): FakeTimer => this.add(fn, ms);
  setInterval = (fn: () => void, ms: number): FakeTimer => this.add(fn, ms, ms);
  clearTimeout = (h: FakeTimer | undefined): void => this.remove(h);
  clearInterval = (h: FakeTimer | undefined): void => this.remove(h);

  /** Timers not yet fired or cleared. */
  get pending(): number {
    return this.entries.length;
  }

  /** A promise that resolves when fake time reaches `ms` from now (the fake counterpart of `sleep`). */
  sleep = (ms: number): Promise<void> => new Promise((resolve) => void this.add(resolve, ms));

  /** Let already-resolved promise continuations run (no fake time passes). */
  async flush(): Promise<void> {
    for (let i = 0; i < 20; i++) {
      await new Promise<void>((r) => setImmediate(r));
    }
  }

  /** Move time forward by `ms`, firing what falls due in order. */
  async advance(ms: number): Promise<void> {
    const target = this.t + ms;
    await this.flush();
    for (;;) {
      const due = this.entries.filter((e) => e.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) {
        break;
      }
      this.t = Math.max(this.t, due.at);
      if (due.every !== undefined) {
        due.at = this.t + Math.max(1, due.every);
      } else {
        this.entries = this.entries.filter((e) => e !== due);
      }
      due.fn();
      await this.flush();
    }
    this.t = target;
  }

  private add(fn: () => void, ms: number, every?: number): FakeTimer {
    const id = this.nextId++;
    this.entries.push({ id, at: this.t + Math.max(0, ms), fn, every });
    return { id };
  }

  private remove(h: FakeTimer | undefined): void {
    if (h) {
      this.entries = this.entries.filter((e) => e.id !== h.id);
    }
  }
}
