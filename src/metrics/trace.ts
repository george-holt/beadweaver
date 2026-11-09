/**
 * Wall-clock tracer for the extension host (bw-dkuz, rebuilt on OpenTelemetry in bw-rsyh): subprocess and
 * state-derivation spans written as Chrome Trace Event JSON, which opens in ui.perfetto.dev,
 * chrome://tracing and speedscope. A CPU profile cannot answer "where does the cockpit's time go": time
 * spent waiting on `bd` shows there as idle.
 *
 * These helpers keep their original signatures and are thin wrappers over OpenTelemetry spans
 * (./tracing.ts), so a span started inside another span, across an await, is its child.
 *
 * Off by default. `configureTrace(path)` turns it on (the `beadweaver.trace.path` setting or the
 * `BEADWEAVER_TRACE` environment variable names the output file); `configureTrace(undefined)` turns it off.
 * While off, and no latency sample is open (bw-thum: an open sample records its phases), no provider is registered
 * and every helper only calls through to its function: no clock read, no span, no I/O.
 *
 * Async spans (`ph: 'b'/'e'`) carry a unique `id`, so two overlapping `bd` calls render as two overlapping
 * bars rather than as bogus nesting; synchronous spans are complete events (`ph: 'X'`) on one thread.
 * The file is a JSON array that is left unterminated while tracing: Perfetto and chrome://tracing accept
 * that, and it means a crashed host still leaves a loadable file. No `vscode` import: the sink is injected.
 */

import { endSpan, fileSink, isRecording, isTracing, startSpan, startTracing, stopTracing, withSpan } from './tracing';
import type { TraceArgs, TraceEvent, TraceSink } from './tracing';

export { fileSink, isTracing };
export type { TraceArgs, TraceEvent, TraceSink };

/**
 * Turns tracing on (a file path, or a sink in tests) or off (`undefined`/empty). Reconfiguring starts a
 * fresh trace. A path that cannot be written leaves tracing off rather than breaking the extension.
 */
export function configureTrace(target: string | TraceSink | undefined): void {
  if (!target) {
    stopTracing();
    return;
  }
  startTracing({ sink: target });
}

/** An instant marker, e.g. what triggered a refresh. */
export function traceInstant(name: string, cat: string, args?: TraceArgs): void {
  if (!isRecording()) {
    return;
  }
  endSpan(startSpan(name, cat, args, 'instant'));
}

/** Wraps an async function in an async span. Concurrent calls get distinct ids, so they overlap in the viewer. */
export function traceAsync<T>(name: string, cat: string, args: TraceArgs | undefined, fn: () => Promise<T>): Promise<T> {
  if (!isRecording()) {
    return fn();
  }
  const span = startSpan(name, cat, args, 'async');
  let running: Promise<T>;
  try {
    running = withSpan(span, fn);
  } catch (err) {
    endSpan(span, { error: err instanceof Error ? err.message : String(err) }, err);
    throw err;
  }
  return running.then(
    (v) => {
      endSpan(span);
      return v;
    },
    (err) => {
      endSpan(span, { error: err instanceof Error ? err.message : String(err) }, err);
      throw err;
    },
  );
}

/**
 * Opens an async span that the caller ends later (bw-tqzp: a webview paint ack closes it). Returns
 * `undefined` while tracing is off, so callers hold nothing and do no work. `end` is idempotent.
 */
export function beginAsync(name: string, cat: string, args?: TraceArgs): ((extra?: TraceArgs) => void) | undefined {
  if (!isTracing()) {
    return undefined;
  }
  const span = startSpan(name, cat, args, 'async');
  let ended = false;
  return (extra) => {
    if (!ended) {
      ended = true;
      endSpan(span, extra);
    }
  };
}

/** Wraps a synchronous function in a complete event. */
export function traceSync<T>(name: string, cat: string, args: TraceArgs | undefined, fn: () => T): T {
  if (!isRecording()) {
    return fn();
  }
  const span = startSpan(name, cat, args, 'sync');
  let failure: unknown;
  let failed = false;
  try {
    return withSpan(span, fn);
  } catch (err) {
    failed = true;
    failure = err;
    throw err;
  } finally {
    if (failed) {
      endSpan(span, undefined, failure);
    } else {
      endSpan(span);
    }
  }
}
