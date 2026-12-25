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
import { context, trace, ROOT_CONTEXT, SpanStatusCode, type Attributes, type AttributeValue, type Span, type Tracer } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace-base';
import { reasonOf } from './reason';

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
  /** The span that was active when this one started (bw-qvwf): what issued it. Absent for a root. */
  parentId?: string;
  parentName?: string;
}

/** A span's args with the span that issued it, so a trace answers "what called this" (bw-qvwf). */
function withParent(s: SpanState): TraceArgs | undefined {
  return s.parentId === undefined ? s.args : { ...s.args, parent: s.parentId, parentName: s.parentName };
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
      this.emit({ name: s.name, cat: s.cat, ph: 'b', ts: s.startUs, tid: ASYNC_TID, id: span.spanContext().spanId, args: withParent(s) });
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
      this.emit({ name: s.name, cat: s.cat, ph: 'X', ts: s.startUs, dur: nowUs() - s.startUs, tid: SYNC_TID, args: withParent(s) });
    } else {
      this.emit({ name: s.name, cat: s.cat, ph: 'i', ts: s.startUs, tid: SYNC_TID, s: 't', args: withParent(s) });
    }
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

/** One phase of a latency sample: a span under (or, for a refresh, overlapping) the sample's root. */
export interface Phase {
  name: string;
  /** Start offset from the sample's start, in ms. */
  startMs: number;
  durationMs: number;
  result: 'ok' | 'error';
  /** Present when the phase was attributed by time overlap rather than by async context. */
  via?: 'refresh';
}

/** How many phases a sample carries; the longest ones. */
export const MAX_PHASES = 20;
/** While a sample is open its phases are trimmed to the longest `MAX_PHASES` whenever they pass this, so an open sample's memory is bounded. */
const TRIM_AT = 2 * MAX_PHASES;

interface RootState {
  traceId: string;
  startAbs: number;
  phases: Phase[];
}

const longestFirst = (phases: Phase[]): Phase[] => phases.sort((a, b) => b.durationMs - a.durationMs || a.startMs - b.startMs);

/**
 * Collects, for each open latency sample (a "root"), the spans that run under it. A span with no open root is
 * dropped here, so an idle host retains nothing for this processor.
 */
class PhaseProcessor implements SpanProcessor {
  readonly roots = new Map<string, RootState>();
  /** Refresh traces started while a root was open: their spans join those roots, marked `via: 'refresh'`. */
  readonly joined = new Map<string, { spanId: string; roots: RootState[] }>();
  private readonly started = new WeakMap<object, number>();

  begin(span: Span, s: SpanState): void {
    const now = performance.now();
    this.started.set(span, now);
    if (s.cat === 'refresh' && this.roots.size > 0 && !this.roots.has(span.spanContext().traceId)) {
      this.joined.set(span.spanContext().traceId, { spanId: span.spanContext().spanId, roots: [...this.roots.values()].filter((r) => r.startAbs <= now) });
    }
  }

  onStart(): void {}

  onEnd(span: ReadableSpan): void {
    const startAbs = this.started.get(span);
    if (startAbs === undefined) {
      return;
    }
    const traceId = span.spanContext().traceId;
    const own = this.roots.get(traceId);
    const targets = own ? [own] : this.joined.get(traceId)?.roots;
    if (!targets || (own && span.parentSpanContext === undefined)) {
      // No open sample wants it, or it is the root span itself.
      this.settleJoin(span, traceId);
      return;
    }
    const kind = states.get(span)?.kind;
    if (kind !== 'instant') {
      const endAbs = performance.now();
      for (const r of targets) {
        this.add(r, { name: span.name, startMs: Math.max(0, startAbs - r.startAbs), durationMs: endAbs - startAbs, result: span.status.code === SpanStatusCode.ERROR ? 'error' : 'ok', ...(own ? {} : { via: 'refresh' as const }) });
      }
    }
    this.settleJoin(span, traceId);
  }

  /** The refresh span that opened a joined trace has ended: nothing more joins. */
  private settleJoin(span: ReadableSpan, traceId: string): void {
    if (this.joined.get(traceId)?.spanId === span.spanContext().spanId) {
      this.joined.delete(traceId);
    }
  }

  private add(r: RootState, p: Phase): void {
    r.phases.push(p);
    if (r.phases.length > TRIM_AT) {
      r.phases = longestFirst(r.phases).slice(0, MAX_PHASES);
    }
  }

  get retained(): number {
    let n = this.joined.size;
    for (const r of this.roots.values()) {
      n += r.phases.length + 1;
    }
    return n;
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

/** `strict` throws on an invalid span (the test host); `warn` reports it once per span name (production). */
export type SpanValidationMode = 'strict' | 'warn';

let validationMode: SpanValidationMode = 'warn';
let validationWarn: (message: string) => void = () => undefined;
const warnedNames = new Set<string>();

/** Sets how an invalid span is handled, and where a warning goes. The extension host picks `strict` under test (src/extension.ts). */
export function setSpanValidation(mode: SpanValidationMode, warn?: (message: string) => void): void {
  validationMode = mode;
  if (warn) {
    validationWarn = warn;
  }
  warnedNames.clear();
}

/**
 * A span that ended failed must say why: `error.type` is set (the AWS Toolkit validateMetricEvent pattern).
 * Strict mode throws; warn mode calls `warn` once per span name.
 */
export function validateSpan(span: ReadableSpan, mode: SpanValidationMode, warn: (message: string) => void): void {
  if (span.status.code !== SpanStatusCode.ERROR || span.attributes['error.type']) {
    return;
  }
  const message = `span "${span.name}" ended failed without error.type; end it with endSpan(span, extra, err) so reasonOf(err) supplies it`;
  if (mode === 'strict') {
    throw new Error(message);
  }
  if (!warnedNames.has(span.name)) {
    warnedNames.add(span.name);
    warn(message);
  }
}

class ValidationProcessor implements SpanProcessor {
  onStart(): void {}

  onEnd(span: ReadableSpan): void {
    validateSpan(span, validationMode, validationWarn);
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

const phases = new PhaseProcessor();
/** Whether `startTracing` configured an output (trace file or memory): the trace is on. A provider can also run for open samples alone. */
let outputs = false;

function register(): void {
  const processors: SpanProcessor[] = [new ValidationProcessor(), phases];
  if (chrome) {
    processors.push(chrome);
  }
  if (memory) {
    processors.push(new SimpleSpanProcessor(memory));
  }
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: processors }));
  tracer = trace.getTracer('beadweaver');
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
  try {
    if (opts.sink) {
      chrome = new ChromeTraceProcessor(typeof opts.sink === 'string' ? fileSink(opts.sink) : opts.sink);
    }
  } catch {
    chrome = undefined;
    return false;
  }
  if (opts.memory) {
    memory = new InMemorySpanExporter();
  }
  if (!chrome && !memory) {
    return false;
  }
  origin = performance.now();
  outputs = true;
  register();
  return true;
}

/** Unregisters everything: no provider, no context manager, every span the API hands out is a no-op. Open samples lose their phases. */
export function stopTracing(): void {
  tracer = undefined;
  chrome = undefined;
  memory = undefined;
  outputs = false;
  phases.roots.clear();
  phases.joined.clear();
  trace.disable();
  context.disable();
}

/** The trace is on (a trace file or memory output was configured). */
export function isTracing(): boolean {
  return outputs;
}

/** Spans are being made: the trace is on, or a latency sample is open. */
export function isRecording(): boolean {
  return tracer !== undefined;
}

/** What is held for spans no one asked for: phases of open samples, plus the in-memory exporter's spans. Zero at rest. */
export function retainedSpanCount(): number {
  return phases.retained + memorySpans().length;
}

/** The root span of one latency sample. */
export interface PhaseRoot {
  readonly span: Span;
  readonly traceId: string;
}

/** Opens a latency sample's root span (a new trace), turning span recording on for as long as it is open. */
export function beginRoot(name: string, args?: TraceArgs): PhaseRoot {
  if (!tracer) {
    origin = performance.now();
    register();
  }
  const span = tracer!.startSpan(name, { attributes: toAttributes('latency', args), root: true }, ROOT_CONTEXT);
  const traceId = span.spanContext().traceId;
  const startAbs = performance.now();
  phases.begin(span, { kind: 'sync', name, cat: 'latency', startUs: nowUs() });
  phases.roots.set(traceId, { traceId, startAbs, phases: [] });
  return { span, traceId };
}

/** The sample's clock starts again now: phases collected so far are dropped and later offsets count from here. */
export function restartRoot(root: PhaseRoot): void {
  const state = phases.roots.get(root.traceId);
  if (state) {
    state.startAbs = performance.now();
    state.phases = [];
  }
}

/** Runs `fn` with the root active, so spans it starts, across awaits, are phases of the sample. */
export function runInRoot<T>(root: PhaseRoot, fn: () => T): T {
  return phases.roots.has(root.traceId) ? withSpan(root.span, fn) : fn();
}

/** Closes the root and returns its phases, longest first, at most `MAX_PHASES`. Turns recording off again when nothing else needs it. */
export function endRoot(root: PhaseRoot): Phase[] {
  const state = phases.roots.get(root.traceId);
  root.span.end();
  phases.roots.delete(root.traceId);
  if (!outputs && phases.roots.size === 0) {
    stopTracing();
  }
  return state ? longestFirst(state.phases).slice(0, MAX_PHASES) : [];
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
  const parent = trace.getSpan(context.active());
  const s: SpanState = { kind, name, cat, args, startUs: nowUs(), parentId: parent?.spanContext().spanId, parentName: parent ? states.get(parent)?.name : undefined };
  states.set(span, s);
  phases.begin(span, s);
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
    span.setAttribute('error.type', reasonOf(err));
    span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
  }
  span.end();
}
