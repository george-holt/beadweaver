/**
 * OpenTelemetry core for the extension host (bw-rsyh, epic bw-drwg): the one module that configures a
 * tracer provider. OpenTelemetry imports stay inside src/metrics/ (docs/decisions.md, "OpenTelemetry is the
 * tracing API"); the rest of the host calls the wrappers in trace.ts.
 *
 * Context follows `await` through an AsyncLocalStorage context manager, so a span started inside another
 * span's async function has the outer span's traceId and its spanId as parent; two spans started
 * independently get distinct traceIds and no parent.
 *
 * Off costs nothing: until `startTracing` runs no provider or context manager is registered, so
 * `isTracing()` is false and trace.ts calls straight through to the wrapped function.
 *
 * Two outputs, both local: a Chrome Trace Event JSON writer (the format trace.ts always wrote, so files
 * open in ui.perfetto.dev and chrome://tracing) and an in-memory exporter for tests.
 */

import * as fs from 'fs';
import { context, trace, SpanStatusCode, type Attributes, type AttributeValue, type Span, type Tracer } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace-base';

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

/** Where Chrome Trace events go. The default appends to a file; tests pass a collector. */
export interface TraceSink {
  write(event: TraceEvent): void;
}

export type TraceArgs = Record<string, unknown>;

/** How a span renders in the Chrome trace: async `b`/`e` pair, complete `X` event, or instant `i`. */
export type SpanKind = 'async' | 'sync' | 'instant';

interface SpanState {
  kind: SpanKind;
  name: string;
  cat: string;
  args?: TraceArgs;
  endArgs?: TraceArgs;
  startUs: number;
}

const SYNC_TID = 1;
const ASYNC_TID = 2;
const states = new WeakMap<object, SpanState>();

let tracer: Tracer | undefined;
let chrome: ChromeTraceProcessor | undefined;
let origin = 0;
/** The in-memory exporter of the current configuration, if `startTracing` was given `memory: true`. */
let memory: InMemorySpanExporter | undefined;

/** Microseconds since tracing was configured. */
const nowUs = (): number => Math.round((performance.now() - origin) * 1000);

/** Appends each event to `file` as one more element of an unterminated JSON array (a crashed host still leaves a loadable file). */
export function fileSink(file: string): TraceSink {
  fs.writeFileSync(file, '[\n');
  return { write: (e) => fs.appendFileSync(file, `${JSON.stringify(e)},\n`) };
}

/** Turns span lifecycle into Chrome Trace events on `sink`. Async spans emit `b` at start and `e` at end, as before. */
class ChromeTraceProcessor implements SpanProcessor {
  constructor(private readonly sink: TraceSink) {}

  private emit(e: Omit<TraceEvent, 'pid'>): void {
    try {
      this.sink.write({ ...e, pid: process.pid });
    } catch {
      // A full disk must not take a refresh down with it.
    }
  }

  /** Called by `startSpan` once the span's state is recorded (the SDK's own onStart runs before that). */
  begin(span: Span, s: SpanState): void {
    if (s.kind === 'async') {
      this.emit({ name: s.name, cat: s.cat, ph: 'b', ts: s.startUs, tid: ASYNC_TID, id: span.spanContext().spanId, args: s.args });
    }
  }

  onStart(): void {}

  onEnd(span: ReadableSpan): void {
    const s = states.get(span);
    if (!s) {
      return;
    }
    states.delete(span);
    if (s.kind === 'async') {
      this.emit({ name: s.name, cat: s.cat, ph: 'e', ts: nowUs(), tid: ASYNC_TID, id: span.spanContext().spanId, args: s.endArgs });
    } else if (s.kind === 'sync') {
      this.emit({ name: s.name, cat: s.cat, ph: 'X', ts: s.startUs, dur: nowUs() - s.startUs, tid: SYNC_TID, args: s.args });
    } else {
      this.emit({ name: s.name, cat: s.cat, ph: 'i', ts: s.startUs, tid: SYNC_TID, s: 't', args: s.args });
    }
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

export interface TracingOptions {
  /** Chrome Trace Event destination: a file path, or a sink (tests). */
  sink?: string | TraceSink;
  /** Also record finished spans in memory; read them with `memorySpans()`. */
  memory?: boolean;
}

/**
 * Registers the provider and the async context manager. Reconfiguring starts a fresh trace. A path that
 * cannot be written leaves tracing off rather than breaking the extension. Returns whether tracing is on.
 */
export function startTracing(opts: TracingOptions): boolean {
  stopTracing();
  const processors: SpanProcessor[] = [];
  try {
    if (opts.sink) {
      chrome = new ChromeTraceProcessor(typeof opts.sink === 'string' ? fileSink(opts.sink) : opts.sink);
      processors.push(chrome);
    }
  } catch {
    return false;
  }
  if (opts.memory) {
    memory = new InMemorySpanExporter();
    processors.push(new SimpleSpanProcessor(memory));
  }
  if (processors.length === 0) {
    return false;
  }
  origin = performance.now();
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  const provider = new BasicTracerProvider({ spanProcessors: processors });
  trace.setGlobalTracerProvider(provider);
  tracer = trace.getTracer('beadweaver');
  return true;
}

/** Unregisters everything: no provider, no context manager, every span the API hands out is a no-op. */
export function stopTracing(): void {
  tracer = undefined;
  chrome = undefined;
  memory = undefined;
  trace.disable();
  context.disable();
}

export function isTracing(): boolean {
  return tracer !== undefined;
}

/** Finished spans recorded by the in-memory exporter (empty when tracing is off or `memory` was not asked for). */
export function memorySpans(): ReadableSpan[] {
  return memory?.getFinishedSpans() ?? [];
}

/** OpenTelemetry attributes hold primitives and arrays of primitives; anything else is stringified. */
function toAttributes(cat: string, args: TraceArgs | undefined): Attributes {
  const out: Attributes = { 'bw.cat': cat };
  for (const [k, v] of Object.entries(args ?? {})) {
    if (v === undefined || v === null) {
      continue;
    }
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[`bw.${k}`] = v;
    } else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) {
      out[`bw.${k}`] = v as string[];
    } else {
      out[`bw.${k}`] = safeJson(v) as AttributeValue;
    }
  }
  return out;
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

/** Starts a span as a child of whatever span is active, or as a new root. Caller must have checked `isTracing()`. */
export function startSpan(name: string, cat: string, args: TraceArgs | undefined, kind: SpanKind): Span {
  const span = tracer!.startSpan(name, { attributes: toAttributes(cat, args) }, context.active());
  const s: SpanState = { kind, name, cat, args, startUs: nowUs() };
  states.set(span, s);
  chrome?.begin(span, s);
  return span;
}

/** Runs `fn` with `span` as the active span, so spans started inside it (across awaits) become its children. */
export function withSpan<T>(span: Span, fn: () => T): T {
  return context.with(trace.setSpan(context.active(), span), fn);
}

/** Ends `span`; `extra` becomes the end event's args, and an error marks the span failed (`error.type`). */
export function endSpan(span: Span, extra?: TraceArgs, err?: unknown): void {
  const s = states.get(span);
  if (s) {
    s.endArgs = extra;
  }
  if (err !== undefined) {
    span.setAttribute('error.type', err instanceof Error ? err.name : typeof err);
    span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
  }
  span.end();
}
