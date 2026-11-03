/**
 * Wall-clock tracer for the extension host (bw-dkuz): subprocess and state-derivation spans written as
 * Chrome Trace Event JSON, which opens in ui.perfetto.dev, chrome://tracing and speedscope. A CPU profile
 * cannot answer "where does the cockpit's time go": time spent waiting on `bd` shows there as idle.
 *
 * Off by default. `configureTrace(path)` turns it on (the `beadweaver.trace.path` setting or the
 * `BEADWEAVER_TRACE` environment variable names the output file); `configureTrace(undefined)` turns it off.
 * While off every helper only calls through to its function: no clock read, no allocation of events, no I/O.
 *
 * Async spans (`ph: 'b'/'e'`) carry a unique `id`, so two overlapping `bd` calls render as two overlapping
 * bars rather than as bogus nesting; synchronous spans are complete events (`ph: 'X'`) on one thread.
 * The file is a JSON array that is left unterminated while tracing: Perfetto and chrome://tracing accept
 * that, and it means a crashed host still leaves a loadable file. No `vscode` import: the sink is injected.
 */

import * as fs from 'fs';

export interface TraceEvent {
  name: string;
  cat: string;
  ph: 'b' | 'e' | 'X' | 'i';
  /** Microseconds on the monotonic clock, relative to when tracing was configured. */
  ts: number;
  pid: number;
  tid: number;
  id?: string;
  dur?: number;
  s?: 't';
  args?: Record<string, unknown>;
}

/** Where events go. The default appends to a file; tests pass a collector. */
export interface TraceSink {
  write(event: TraceEvent): void;
}

export type TraceArgs = Record<string, unknown>;

let sink: TraceSink | undefined;
let origin = 0;
let nextId = 0;
const SYNC_TID = 1;
const ASYNC_TID = 2;

/** Microseconds since tracing was configured. */
const nowUs = (): number => Math.round((performance.now() - origin) * 1000);

/** Appends each event to `file` as one more element of an unterminated JSON array. */
export function fileSink(file: string): TraceSink {
  fs.writeFileSync(file, '[\n');
  return { write: (e) => fs.appendFileSync(file, `${JSON.stringify(e)},\n`) };
}

/**
 * Turns tracing on (a file path, or a sink in tests) or off (`undefined`/empty). Reconfiguring starts a
 * fresh trace. A path that cannot be written leaves tracing off rather than breaking the extension.
 */
export function configureTrace(target: string | TraceSink | undefined): void {
  sink = undefined;
  if (!target) {
    return;
  }
  try {
    sink = typeof target === 'string' ? fileSink(target) : target;
  } catch {
    return;
  }
  origin = performance.now();
  nextId = 0;
}

export function isTracing(): boolean {
  return sink !== undefined;
}

function emit(e: Omit<TraceEvent, 'pid'>): void {
  try {
    sink?.write({ ...e, pid: process.pid });
  } catch {
    // A full disk must not take a refresh down with it.
  }
}

/** An instant marker, e.g. what triggered a refresh. */
export function traceInstant(name: string, cat: string, args?: TraceArgs): void {
  if (!sink) {
    return;
  }
  emit({ name, cat, ph: 'i', ts: nowUs(), tid: SYNC_TID, s: 't', args });
}

/** Wraps an async function in an async span. Concurrent calls get distinct ids, so they overlap in the viewer. */
export function traceAsync<T>(name: string, cat: string, args: TraceArgs | undefined, fn: () => Promise<T>): Promise<T> {
  if (!sink) {
    return fn();
  }
  const id = String(++nextId);
  emit({ name, cat, ph: 'b', ts: nowUs(), tid: ASYNC_TID, id, args });
  const end = (extra?: TraceArgs) => emit({ name, cat, ph: 'e', ts: nowUs(), tid: ASYNC_TID, id, args: extra });
  return fn().then(
    (v) => {
      end();
      return v;
    },
    (err) => {
      end({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    },
  );
}

/**
 * Opens an async span that the caller ends later (bw-tqzp: a webview paint ack closes it). Returns
 * `undefined` while tracing is off, so callers hold nothing and do no work. `end` is idempotent.
 */
export function beginAsync(name: string, cat: string, args?: TraceArgs): ((extra?: TraceArgs) => void) | undefined {
  if (!sink) {
    return undefined;
  }
  const id = String(++nextId);
  emit({ name, cat, ph: 'b', ts: nowUs(), tid: ASYNC_TID, id, args });
  let ended = false;
  return (extra) => {
    if (!ended) {
      ended = true;
      emit({ name, cat, ph: 'e', ts: nowUs(), tid: ASYNC_TID, id, args: extra });
    }
  };
}

/** Wraps a synchronous function in a complete event. */
export function traceSync<T>(name: string, cat: string, args: TraceArgs | undefined, fn: () => T): T {
  if (!sink) {
    return fn();
  }
  const start = nowUs();
  try {
    return fn();
  } finally {
    emit({ name, cat, ph: 'X', ts: start, dur: nowUs() - start, tid: SYNC_TID, args });
  }
}
