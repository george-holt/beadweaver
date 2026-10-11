import * as fs from 'fs';
import * as path from 'path';
import { format } from 'util';
import Mocha from 'mocha';

/**
 * bw-qhru.3: mocha's spec output plus what a slow run needs. Mocha prints a test only when it
 * finishes, so a 15 s test looks like a stall; this reporter prefixes every line with elapsed
 * seconds, prints "still running: <title> (Ns)" every 5 s for a test past 5 s, ends with a summary
 * (time to first test, total test time, slowest suites and tests) and writes timings.json.
 * The clock, output and file writer are injectable (reporterOptions) so tests need not wait.
 */

export interface Clock {
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface TimingReporterOptions {
  clock?: Clock;
  /** Epoch ms the run started at; time to first test is measured from here. Defaults to construction. */
  startedAt?: number;
  out?: (line: string) => void;
  writeFile?: (file: string, text: string) => void;
  outFile?: string;
}

export const HEARTBEAT_AFTER_MS = 5000;
export const HEARTBEAT_EVERY_MS = 5000;
const TICK_MS = 1000;
const TOP_N = 10;

const realClock: Clock = {
  now: () => Date.now(),
  setInterval: (fn, ms) => {
    const handle = setInterval(fn, ms);
    handle.unref();
    return handle;
  },
  clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
};

export interface TestTiming {
  title: string;
  suite: string;
  durationMs: number;
  state: 'passed' | 'failed';
}

export interface SuiteTiming {
  name: string;
  totalMs: number;
  tests: number;
}

export interface Timings {
  tests: TestTiming[];
  suites: SuiteTiming[];
  phases: { timeToFirstTestMs: number; totalTestMs: number; runMs: number };
}

/** Pure: which "still running" lines are due at `now` for the single running test. */
export class Heartbeat {
  private running: { title: string; startedAt: number; lastBeat: number } | undefined;

  testStarted(title: string, now: number): void {
    this.running = { title, startedAt: now, lastBeat: now };
  }

  testEnded(): void {
    this.running = undefined;
  }

  due(now: number): string[] {
    const r = this.running;
    if (!r || now - r.startedAt < HEARTBEAT_AFTER_MS || now - r.lastBeat < HEARTBEAT_EVERY_MS) {
      return [];
    }
    r.lastBeat = now;
    return [`still running: ${r.title} (${Math.round((now - r.startedAt) / 1000)}s)`];
  }
}

export function buildTimings(tests: TestTiming[], phases: Timings['phases']): Timings {
  const bySuite = new Map<string, SuiteTiming>();
  for (const t of tests) {
    const s = bySuite.get(t.suite) ?? { name: t.suite, totalMs: 0, tests: 0 };
    s.totalMs += t.durationMs;
    s.tests += 1;
    bySuite.set(t.suite, s);
  }
  const suites = [...bySuite.values()].sort((a, b) => b.totalMs - a.totalMs);
  return { tests, suites, phases };
}

export function summaryLines(timings: Timings): string[] {
  const secs = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
  const lines = [
    '== Timing summary ==',
    `Time to first test: ${secs(timings.phases.timeToFirstTestMs)}`,
    `Total test time:    ${secs(timings.phases.totalTestMs)}`,
    `Slowest suites (of ${timings.suites.length}, by total):`,
  ];
  for (const s of timings.suites.slice(0, TOP_N)) {
    lines.push(`  ${String(s.totalMs).padStart(7)} ms  ${s.name} (${s.tests} tests)`);
  }
  lines.push('Slowest tests:');
  const slowest = [...timings.tests].sort((a, b) => b.durationMs - a.durationMs).slice(0, TOP_N);
  for (const t of slowest) {
    lines.push(`  ${String(t.durationMs).padStart(7)} ms  ${t.title}`);
  }
  return lines;
}

interface SuiteLike {
  title: string;
  root?: boolean;
  parent?: SuiteLike;
}

function topLevelSuiteName(suite: SuiteLike | undefined): string {
  let s = suite;
  while (s?.parent && !s.parent.root) {
    s = s.parent;
  }
  return s?.title ?? '(no suite)';
}

export class TimingReporter extends Mocha.reporters.Spec {
  constructor(runner: Mocha.Runner, options: Mocha.MochaOptions & { reporterOptions?: TimingReporterOptions }) {
    super(runner, options);
    const opts: TimingReporterOptions = options?.reporterOptions ?? {};
    const clock = opts.clock ?? realClock;
    const startedAt = opts.startedAt ?? clock.now();
    const out = opts.out ?? ((line: string) => process.stdout.write(`${line}\n`));
    const writeFile =
      opts.writeFile ??
      ((file: string, text: string) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
      });
    const base = Mocha.reporters.Base as unknown as { consoleLog: (...args: unknown[]) => void };
    const originalLog = base.consoleLog;
    const heartbeat = new Heartbeat();
    const tests: TestTiming[] = [];
    let firstTestAt: number | undefined;
    let current: { startedAt: number } | undefined;

    const emit = (text: string): void => {
      if (text === '') {
        out('');
        return;
      }
      const elapsed = ((clock.now() - startedAt) / 1000).toFixed(1).padStart(6);
      out(`[${elapsed}s] ${text}`);
    };
    base.consoleLog = (...args: unknown[]) => emit(args.length === 0 ? '' : format(...(args as [string])));

    let timer: unknown;
    runner.on('start', () => {
      timer = clock.setInterval(() => {
        for (const line of heartbeat.due(clock.now())) {
          emit(line);
        }
      }, TICK_MS);
    });
    runner.on('test', (test: Mocha.Test) => {
      const now = clock.now();
      firstTestAt ??= now;
      current = { startedAt: now };
      heartbeat.testStarted(test.fullTitle(), now);
    });
    const record = (state: TestTiming['state']) => (test: Mocha.Test) => {
      heartbeat.testEnded();
      tests.push({
        title: test.fullTitle(),
        suite: topLevelSuiteName(test.parent as SuiteLike | undefined),
        durationMs: test.duration ?? clock.now() - (current?.startedAt ?? clock.now()),
        state,
      });
    };
    runner.on('pass', record('passed'));
    runner.on('fail', record('failed'));
    runner.on('pending', () => heartbeat.testEnded());
    runner.once('end', () => {
      if (timer !== undefined) {
        clock.clearInterval(timer);
      }
      const end = clock.now();
      const timings = buildTimings(tests, {
        timeToFirstTestMs: (firstTestAt ?? end) - startedAt,
        totalTestMs: tests.reduce((sum, t) => sum + t.durationMs, 0),
        runMs: end - startedAt,
      });
      emit('');
      for (const line of summaryLines(timings)) {
        emit(line);
      }
      if (opts.outFile) {
        writeFile(opts.outFile, `${JSON.stringify(timings, null, 2)}\n`);
      }
      base.consoleLog = originalLog;
    });
  }
}
