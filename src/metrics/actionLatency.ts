/**
 * Action latency samples (bw-pjwd.1, docs/design/action-latency.md): from a `beadweaver.*` command handler
 * being invoked to every visible view showing the action's real result.
 *
 * `begin()` starts a sample with, per view, expectations: predicates over the content that view reports it
 * rendered, each tagged `optimistic` or `confirmed`. A paint ack (src/metrics/paintTrace.ts) carries a content
 * digest the view supplies; `onPaint()` hands it to every open sample, and a view arrives only when the content
 * satisfies one of its expectations (a skeleton or spinner satisfies none). Two clocks run: PERCEIVED (an
 * optimistic or confirmed expectation satisfied) and ACTUAL (a confirmed one). The overall time is the slowest
 * visible view; every view's own time is kept so the slow one is named. A hidden view arrives when the update is
 * in its model (`onModelUpdate()`, `arrival: 'model'`); nothing here asks a view to paint.
 *
 * Outcomes: ok | failed | timeout | reverted | abandoned. ONE timeout, `ACTION_TIMEOUT_MS`, is a runaway guard
 * and a timed-out sample is recorded with its elapsed time. Samples are appended asynchronously, serially, to
 * `<home>/metrics/latency/YYYY-MM-DD.jsonl`; files older than `RETENTION_DAYS` are pruned; a write failure is
 * reported through `onError` and never thrown. No `vscode` import: clock, timers, and files are injectable.
 */

import * as fs from 'fs';
import * as path from 'path';
import { BuildIdentity, buildIdentity, WriterIdentity } from './deployLog';
import { reasonOf } from './reason';
import { beginRoot, endRoot, restartRoot, runInRoot, type Phase, type PhaseRoot } from './tracing';

/** The single runaway guard for every sample (2 hours). Budgets judge slowness; this only bounds open state. */
export const ACTION_TIMEOUT_MS = 2 * 60 * 60 * 1000;
export const RETENTION_DAYS = 14;

export type ExpectationTag = 'optimistic' | 'confirmed';
export type LatencyOutcome = 'ok' | 'failed' | 'timeout' | 'reverted' | 'abandoned';
export type Arrival = 'paint' | 'model';

export interface ViewExpectation {
  tag: ExpectationTag;
  /** True when `content` (the digest the view reported) is the action's real content, not a skeleton or spinner. */
  matches(content: unknown): boolean;
}

export interface ViewSpec {
  view: string;
  expect: ViewExpectation[];
  /** Evaluated when an update arrives; false means the update counts at the view's model. Default visible. */
  visible?: () => boolean;
  /** The arrival is an indirect signal (a native tree row fetch), not a painted frame. */
  proxy?: boolean;
}

export interface BeginOptions {
  action: string;
  beadId?: string;
  views: ViewSpec[];
  /** Hold the sample open until `responsive()` is called (closed by the webview responsive probe). */
  awaitResponsive?: boolean;
  /** Hold the sample open until `completed()` (long-running actions: Merge -> Merged). */
  awaitCompleted?: boolean;
  /** e.g. 'external' for actions that open an editor or terminal. */
  class?: string;
}

export interface ViewSample {
  view: string;
  arrival?: Arrival;
  perceivedMs?: number;
  actualMs?: number;
  responsiveMs?: number;
  proxy?: boolean;
}

export interface LatencySample {
  v: 1;
  at: string;
  action: string;
  beadId?: string;
  class?: string;
  outcome: LatencyOutcome;
  reason?: string;
  /** Why it failed, in one word (bw-xydt, src/metrics/reason.ts); set whenever `outcome` is `failed`. The free-text `reason` stays local. */
  reasonCode?: string;
  elapsedMs: number;
  marks: {
    perceived: { shownMs?: number };
    actual: { shownMs?: number; responsiveMs?: number; completedMs?: number; failedMs?: number; contradictedMs?: number };
  };
  views: ViewSample[];
  slowestView?: string;
  proxy: boolean;
  /** The sample's trace (bw-thum): the bd, git, store and refresh calls under it are `phases`, longest first, at most 20. */
  traceId?: string;
  phases?: Phase[];
  commit?: string;
  dirty?: boolean;
  /** The writing window's `vscode.env.sessionId` (bw-eguh). */
  session?: string;
  /** The writing extension's package.json version (bw-eguh). */
  version?: string;
}

export interface LatencySink {
  append(sample: LatencySample): void;
  flush(): Promise<void>;
}

export interface ActionLatencyOptions {
  sink: LatencySink;
  /** Monotonic milliseconds. */
  now?: () => number;
  /** Wall clock, for the sample's `at`. */
  wall?: () => Date;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  build?: BuildIdentity;
  /** The window and extension version writing the samples (bw-eguh); omitted, the lines carry neither. */
  instance?: WriterIdentity;
}

interface ViewState {
  spec: ViewSpec;
  arrival?: Arrival;
  perceivedMs?: number;
  actualMs?: number;
  responsiveMs?: number;
}

/** One open sample. All methods are no-ops once it has been recorded. */
export class ActionSample {
  private readonly views: ViewState[];
  private startMs: number;
  private timer: unknown;
  private done = false;
  private completedMs?: number;
  private readonly root: PhaseRoot;

  /** @internal use `ActionLatency.begin`. */
  constructor(
    private readonly owner: ActionLatency,
    readonly options: BeginOptions,
    startMs: number,
  ) {
    this.startMs = startMs;
    this.views = options.views.map((spec) => ({ spec }));
    this.root = beginRoot(options.action, { beadId: options.beadId });
    this.timer = owner.timers.set(() => this.close('timeout'), ACTION_TIMEOUT_MS);
  }

  get open(): boolean {
    return !this.done;
  }

  /** Runs `fn` inside this sample's trace: the bd, git and store calls it makes, across awaits, become its phases. */
  run<T>(fn: () => T): T {
    return runInRoot(this.root, fn);
  }

  /** The clock starts again now: what came before was the user answering a prompt, not the action. */
  restart(): void {
    if (!this.done) {
      this.startMs = this.owner.clock();
      restartRoot(this.root);
    }
  }

  /** Ends the sample and records nothing: the user backed out before the action started. */
  discard(): void {
    if (!this.done) {
      this.done = true;
      this.owner.timers.clear(this.timer);
      endRoot(this.root);
      this.owner.finished(this);
    }
  }

  /** @internal */
  get beadId(): string | undefined {
    return this.options.beadId;
  }

  /** A view reported it rendered `content`. A view arrives only if the content satisfies an expectation of it. */
  painted(view: string, content: unknown): void {
    this.arrive(view, content, 'paint');
  }

  /**
   * The update reached `view`'s model. Counts only for a view that is not visible; nothing is forced to paint. When the
   * model's `content` is given it must satisfy a confirmed expectation (an update that does not yet hold the action's
   * result is not an arrival); without it any update counts (the native trees, bw-pjwd.3).
   */
  modelUpdated(view: string, content?: unknown): void {
    const state = this.views.find((v) => v.spec.view === view);
    if (!this.done && state && state.spec.visible?.() === false) {
      if (content === undefined || state.spec.expect.some((e) => e.tag === 'confirmed' && safe(() => e.matches(content)))) {
        this.arrive(view, content, 'model');
      }
    }
  }

  /**
   * The update reached `view`'s model and the view's content did not change, so what it already shows is the result
   * (a strip whose counts are the same, a page whose HTML is identical). Arrives at the model whether or not the view is
   * visible, but only when the model's `content` satisfies a confirmed expectation. Nothing is painted or asked to paint.
   */
  unchanged(view: string, content: unknown): void {
    const state = this.views.find((v) => v.spec.view === view);
    if (!this.done && state && state.spec.expect.some((e) => e.tag === 'confirmed' && safe(() => e.matches(content)))) {
      this.arrive(view, content, 'model');
    }
  }

  /** The views that have not yet shown the real result: what an open sample is waiting on. */
  get waitingOn(): string[] {
    return this.views.filter((v) => v.actualMs === undefined).map((v) => v.spec.view);
  }

  /** Some view has shown the action's content (optimistic or not) and the sample is not yet complete: what a contradicting snapshot reverts. */
  get shownSomewhere(): boolean {
    return !this.done && this.views.some((v) => v.perceivedMs !== undefined);
  }

  /**
   * `view`'s webview has been quiet and has no data request pending (bw-pjwd.2). Counts only once the view has
   * shown the real result (a report for an earlier skeleton paint is ignored). Without `view`, every webview
   * that has arrived is marked. The overall time is the slowest visible view.
   */
  responsive(view?: string): void {
    if (this.done) {
      return;
    }
    const at = this.elapsed();
    for (const v of this.views) {
      if ((view === undefined || v.spec.view === view) && v.actualMs !== undefined && v.arrival !== 'model') {
        v.responsiveMs ??= at;
      }
    }
    this.maybeClose();
  }

  /** @internal Still holding the sample open for a `completed()` that has not come. */
  get awaitingCompleted(): boolean {
    return this.options.awaitCompleted === true && this.completedMs === undefined;
  }

  private get responsiveMs(): number | undefined {
    const shown = this.views.filter((v) => v.arrival !== 'model');
    return shown.length > 0 && shown.every((v) => v.responsiveMs !== undefined) ? Math.max(...shown.map((v) => v.responsiveMs as number)) : undefined;
  }

  /** The long-running action reached its final outcome. */
  completed(): void {
    if (!this.done && this.completedMs === undefined) {
      this.completedMs = this.elapsed();
      this.maybeClose();
    }
  }

  /** An error was shown with `reason`; `err`, when the caller has it, supplies the reason code (otherwise `unknown`). */
  fail(reason: string, err?: unknown): void {
    this.close('failed', reason, reasonOf(err));
  }

  /** The optimistic state was contradicted by the confirmed one. Both times are kept. */
  contradicted(reason?: string): void {
    this.close('reverted', reason);
  }

  abandon(reason: string): void {
    this.close('abandoned', reason);
  }

  /** A view was disposed: a sample still waiting on it is abandoned. */
  viewDisposed(view: string): void {
    const state = this.views.find((v) => v.spec.view === view);
    if (!this.done && state && state.actualMs === undefined) {
      this.close('abandoned', `view disposed: ${view}`);
    }
  }

  private elapsed(): number {
    return Math.max(0, this.owner.clock() - this.startMs);
  }

  private arrive(view: string, content: unknown, arrival: Arrival): void {
    const state = this.views.find((v) => v.spec.view === view);
    if (this.done || !state) {
      return;
    }
    const hit = (tag?: ExpectationTag) => state.spec.expect.some((e) => (tag === undefined || e.tag === tag) && safe(() => e.matches(content)));
    const at = this.elapsed();
    if (arrival === 'model') {
      // The model holds the final state; hidden views arrive on both clocks at once.
      state.arrival ??= 'model';
      state.perceivedMs ??= at;
      state.actualMs ??= at;
    } else {
      if (state.perceivedMs === undefined && hit()) {
        state.perceivedMs = at;
        state.arrival ??= 'paint';
      }
      if (state.actualMs === undefined && hit('confirmed')) {
        state.actualMs = at;
        state.perceivedMs ??= at;
        state.arrival ??= 'paint';
      }
    }
    this.maybeClose();
  }

  private maybeClose(): void {
    if (!this.views.every((v) => v.actualMs !== undefined)) {
      return;
    }
    const hasWebview = this.views.some((v) => v.arrival !== 'model');
    if ((this.options.awaitResponsive && hasWebview && this.responsiveMs === undefined) || (this.options.awaitCompleted && this.completedMs === undefined)) {
      return;
    }
    this.close('ok');
  }

  private close(outcome: LatencyOutcome, reason?: string, reasonCode?: string): void {
    if (this.done) {
      return;
    }
    this.done = true;
    this.owner.timers.clear(this.timer);
    const phases = endRoot(this.root);
    const elapsedMs = outcome === 'timeout' ? ACTION_TIMEOUT_MS : this.elapsed();
    const maxOf = (pick: (v: ViewState) => number | undefined): number | undefined => {
      const all = this.views.map(pick);
      return all.length > 0 && all.every((n) => n !== undefined) ? Math.max(...(all as number[])) : undefined;
    };
    const slowest = this.views.reduce<ViewState | undefined>((a, v) => {
      const t = v.actualMs ?? v.perceivedMs;
      return t !== undefined && (a === undefined || t > (a.actualMs ?? a.perceivedMs ?? -1)) ? v : a;
    }, undefined);
    const sample: LatencySample = {
      v: 1,
      at: this.owner.wall().toISOString(),
      action: this.options.action,
      beadId: this.options.beadId,
      class: this.options.class,
      outcome,
      reason,
      ...(reasonCode !== undefined ? { reasonCode } : {}),
      elapsedMs,
      marks: {
        perceived: { shownMs: maxOf((v) => v.perceivedMs) },
        actual: {
          shownMs: maxOf((v) => v.actualMs),
          responsiveMs: this.responsiveMs,
          completedMs: this.completedMs,
          failedMs: outcome === 'failed' ? elapsedMs : undefined,
          contradictedMs: outcome === 'reverted' ? elapsedMs : undefined,
        },
      },
      views: this.views.map((v) => ({
        view: v.spec.view,
        arrival: v.arrival,
        perceivedMs: v.perceivedMs,
        actualMs: v.actualMs,
        responsiveMs: v.responsiveMs,
        proxy: v.spec.proxy || undefined,
      })),
      slowestView: slowest?.spec.view,
      proxy: this.views.some((v) => v.spec.proxy),
      traceId: this.root.traceId,
      ...(phases.length > 0 ? { phases } : {}),
      commit: this.owner.build?.commit,
      dirty: this.owner.build?.dirty,
      session: this.owner.instance?.session,
      version: this.owner.instance?.version,
    };
    this.owner.finished(this, sample);
  }
}

function safe(fn: () => boolean): boolean {
  try {
    return fn();
  } catch {
    return false;
  }
}

export class ActionLatency {
  private readonly open = new Set<ActionSample>();
  readonly clock: () => number;
  readonly wall: () => Date;
  readonly build: BuildIdentity | undefined;
  readonly instance: WriterIdentity | undefined;
  readonly timers: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };

  constructor(private readonly opts: ActionLatencyOptions) {
    this.clock = opts.now ?? (() => performance.now());
    this.wall = opts.wall ?? (() => new Date());
    this.build = opts.build ?? buildIdentity();
    this.instance = opts.instance;
    const set = opts.setTimer ?? ((fn, ms) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return t;
    });
    const clear = opts.clearTimer ?? ((h) => clearTimeout(h as NodeJS.Timeout));
    this.timers = { set, clear };
  }

  /** Starts a sample now. A still-open sample on the same bead is abandoned as superseded. */
  begin(options: BeginOptions): ActionSample {
    if (options.beadId !== undefined) {
      for (const s of [...this.open]) {
        if (s.beadId === options.beadId) {
          s.abandon('superseded');
        }
      }
    }
    const sample = new ActionSample(this, options, this.clock());
    this.open.add(sample);
    return sample;
  }

  /** Paint-ack entry point: a view reported it rendered `content`. */
  onPaint(view: string, content: unknown): void {
    for (const s of [...this.open]) {
      s.painted(view, content);
    }
  }

  /** Responsive-report entry point: `view`'s webview is quiet with its data settled (bw-pjwd.2). */
  onResponsive(view: string): void {
    for (const s of [...this.open]) {
      s.responsive(view);
    }
  }

  onModelUpdate(view: string, content?: unknown): void {
    for (const s of [...this.open]) {
      s.modelUpdated(view, content);
    }
  }

  /** `view` took a model update that left what it shows unchanged (see `ActionSample.unchanged`). */
  onUnchanged(view: string, content: unknown): void {
    for (const s of [...this.open]) {
      s.unchanged(view, content);
    }
  }

  onViewDisposed(view: string): void {
    for (const s of [...this.open]) {
      s.viewDisposed(view);
    }
  }

  /** What each open sample is still waiting on (diagnostics: why a sample has not closed). */
  waiting(): Array<{ action: string; beadId?: string; views: string[]; completed: boolean }> {
    return [...this.open].map((s) => ({ action: s.options.action, beadId: s.beadId, views: s.waitingOn, completed: s.awaitingCompleted }));
  }

  get openCount(): number {
    return this.open.size;
  }

  /** Resolves once every sample recorded so far is on disk (or its write failed). */
  flush(): Promise<void> {
    return this.opts.sink.flush();
  }

  /** @internal */
  finished(sample: ActionSample, record?: LatencySample): void {
    this.open.delete(sample);
    if (!record) {
      return;
    }
    try {
      this.opts.sink.append(record);
    } catch {
      // Recording must never reach the command.
    }
  }
}

/** `<home>/metrics/latency`. */
export function latencyDir(home: string): string {
  return path.join(home, 'metrics', 'latency');
}

const FILE_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** Deletes `YYYY-MM-DD.jsonl` files more than `days` days older than `today`. Never throws. */
export async function pruneLatency(dir: string, today: Date, days = RETENTION_DAYS): Promise<void> {
  try {
    const cutoff = new Date(today.getTime() - days * 86_400_000).toISOString().slice(0, 10);
    for (const name of await fs.promises.readdir(dir)) {
      const m = FILE_RE.exec(name);
      if (m && m[1] < cutoff) {
        await fs.promises.unlink(path.join(dir, name)).catch(() => undefined);
      }
    }
  } catch {
    // A missing directory or an unreadable one: nothing to prune.
  }
}

/** Appends samples asynchronously and in order to the day's file; prunes old files once per day seen. */
export function jsonlSink(home: string, onError: (message: string) => void = () => undefined): LatencySink {
  const dir = latencyDir(home);
  let chain: Promise<void> = Promise.resolve();
  let prunedFor = '';
  return {
    append(sample) {
      const line = `${JSON.stringify(sample)}\n`;
      const day = sample.at.slice(0, 10);
      chain = chain.then(async () => {
        try {
          await fs.promises.mkdir(dir, { recursive: true });
          await fs.promises.appendFile(path.join(dir, `${day}.jsonl`), line);
          if (prunedFor !== day) {
            prunedFor = day;
            await pruneLatency(dir, new Date(sample.at));
          }
        } catch (err) {
          try {
            onError(`action latency: could not record sample: ${err instanceof Error ? err.message : String(err)}`);
          } catch {
            // Logging must not fail either.
          }
        }
      });
    },
    flush: () => chain,
  };
}
