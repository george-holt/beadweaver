/**
 * Sling, Hold and Release hold are timed until every visible view shows the bead's new state (bw-pjwd.5,
 * docs/design/action-latency.md "State actions"). Budget class `bd write`.
 *
 * Every view reports the state it shows of a bead as a `StateDigest`: `{states: {<beadId>: {state, held, pending?}}}`.
 * A webview's paint ack carries it (the host stamps it on the message it posts, `PaintChannel.post(message, digest)`,
 * or on the page it sets, `setHtml(build, digest)`); a native tree's fetched row carries it (`LatencyTreeProvider`'s
 * digest). A digest holds only the beads with an open sample (`stateDigestFor`), so with no action running there is
 * nothing to compute, and no view is ever asked to paint or to render more than it would.
 *
 * Expectations per action (the same for every view): Sling is confirmed once the bead is no longer startable
 * (ready/waiting); Hold once `held` is true; Release hold once `held` is false. Sling also has an optimistic one: a
 * view showing the bead as `pending: 'sling'` ("Starting…") closes the perceived clock only. A view that is not showing
 * (background tab, row outside the rendered range, collapsed parent) arrives at its model update, content-checked.
 * Start and Start & show also get the `completed` mark when the launch has returned and a session is running, so the
 * sample's phases hold the launch's steps (bw-zytd). A bd failure shown ends the sample `failed`; a
 * snapshot that contradicts what a view showed ends it `reverted`. No `vscode` import.
 */

import type { ActionLatency, ActionSample, ViewSpec } from './actionLatency';

export const BD_WRITE_CLASS = 'bd write';

export type StateAction = 'sling' | 'startSession' | 'hold' | 'releaseHold';

/** Start and Start & show (bw-zytd): one launch, timed alike; only the command differs. */
export const isStart = (action: StateAction): boolean => action === 'sling' || action === 'startSession';

export const STATE_ACTION_COMMAND: Record<StateAction, string> = {
  sling: 'beadweaver.launchBead',
  startSession: 'beadweaver.startSessionBead',
  hold: 'beadweaver.holdBead',
  releaseHold: 'beadweaver.releaseHoldBead',
};

/** What a view shows of one bead. */
export interface BeadViewState {
  state?: string;
  held?: boolean;
  /** The action a pending mark ("Starting…") names, when the view shows one. */
  pending?: string;
}

export interface StateDigest {
  states: Record<string, BeadViewState>;
}

/** The dispatch states Sling starts from: once the bead is in any other, the sling has landed. */
const STARTABLE: readonly string[] = ['ready', 'waiting'];
/** The states in which a session is running: Sling's completed mark. */
const SESSION_RUNNING: readonly string[] = ['in-session', 'retrying'];

export const confirms = (action: StateAction, s: BeadViewState | undefined): boolean => {
  if (!s) {
    return false;
  }
  switch (action) {
    case 'sling':
    case 'startSession':
      return s.state !== undefined && !STARTABLE.includes(s.state);
    case 'hold':
      return s.held === true;
    case 'releaseHold':
      return s.held === false;
  }
};

/** One view that can show a bead's state. */
export interface StateViewRegistration {
  view: string;
  /** The arrival is an indirect signal (a native tree's row fetch). */
  proxy?: boolean;
  /** Is this view showing, or about to show, the bead for `action`? A closed panel, or a tree that does not list the bead, is not a view of it. */
  shows(beadId: string, action: StateAction): boolean;
  /** Do painted frames reach the bead's row now? False for a background tab, a row outside the rendered range, a collapsed parent: the view then arrives at its model update. */
  rendered(beadId: string): boolean;
}

export type StateReader = (beadId: string) => BeadViewState | undefined;

/** The reader over a dispatch model's items (and pending marks, when the view shows them). */
export function modelReader(
  items: readonly { id: string; state: string; onHold?: boolean }[] | undefined,
  pending?: { get(id: string): { action: string } | undefined },
): StateReader {
  return (id) => {
    const item = items?.find((i) => i.id === id);
    return item ? { state: item.state, held: Boolean(item.onHold), ...(pending?.get(id) ? { pending: pending.get(id)!.action } : {}) } : undefined;
  };
}

/** The digest string a paint ack carries back, parsed; undefined when it is not a state digest. */
export function parseStateDigest(raw: unknown): StateDigest | undefined {
  let v = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  const states = (v as Partial<StateDigest> | null | undefined)?.states;
  return states && typeof states === 'object' ? { states } : undefined;
}

/** The part of a state sample the commands drive. */
export class StateSample {
  private settled = false;
  /** When the write came back ok (ms, wall clock). */
  private settledAt = 0;
  /** A snapshot showed the session running: a Start is complete once its launch has come back too. */
  private running = false;

  /** @internal */
  constructor(
    readonly action: StateAction,
    readonly beadId: string,
    readonly sample: ActionSample,
  ) {}

  /** Runs `fn` inside the sample's trace, so its bd and git calls are the sample's phases. */
  run<T>(fn: () => T): T {
    return this.sample.run(fn);
  }

  /** The write came back: `ok`, or the error that was shown. */
  finish(ok: boolean, reason?: string): void {
    if (ok) {
      this.settled = true;
      this.settledAt = Date.now();
      this.completeIfRunning();
    } else {
      this.sample.fail(reason ?? 'failed');
    }
  }

  /** @internal A snapshot holds a running session. */
  sessionRunning(): void {
    this.running = true;
    this.completeIfRunning();
  }

  /**
   * Both halves, never the snapshot alone (bw-zytd): a pending Start reads as running from the click (the store's
   * overlay), and a sample closed then holds none of the launch's steps as phases.
   */
  private completeIfRunning(): void {
    if (this.running && this.settled) {
      this.sample.completed();
    }
  }

  /** @internal The write has come back ok and so the next snapshot is the confirmation. */
  get awaitingSnapshot(): boolean {
    return this.settled && this.sample.open;
  }

  /** @internal A read that began before the write came back is older than the action's result: it never overrules it (bw-gyke.3). */
  olderThanResult(readStartedAt: number | undefined): boolean {
    return readStartedAt !== undefined && readStartedAt < this.settledAt;
  }
}

export class StateLatency {
  private readonly samples = new Set<StateSample>();

  constructor(
    private readonly latency: ActionLatency,
    private readonly views: () => readonly StateViewRegistration[],
  ) {}

  /** The clock starts now: `action` was invoked for `beadId`. */
  begin(action: StateAction, beadId: string): StateSample {
    const specs: ViewSpec[] = this.views()
      .filter((v) => v.shows(beadId, action))
      .map((v) => ({
        view: v.view,
        proxy: v.proxy,
        visible: () => v.rendered(beadId),
        expect: [
          ...(isStart(action) ? [{ tag: 'optimistic' as const, matches: (c: unknown) => stateOf(c, beadId)?.pending === 'sling' }] : []),
          { tag: 'confirmed' as const, matches: (c: unknown) => confirms(action, stateOf(c, beadId)) },
        ],
      }));
    const sample = this.latency.begin({ action: STATE_ACTION_COMMAND[action], beadId, class: BD_WRITE_CLASS, views: specs, ...(isStart(action) ? { awaitCompleted: true } : {}) });
    const tracked = new StateSample(action, beadId, sample);
    this.samples.add(tracked);
    return tracked;
  }

  /** The beads with an open sample: the only ones a digest names. */
  watched(): string[] {
    const ids = new Set<string>();
    for (const s of [...this.samples]) {
      if (s.sample.open) {
        ids.add(s.beadId);
      } else {
        this.samples.delete(s);
      }
    }
    return [...ids];
  }

  /** The digest of what a view shows, for the beads being watched; undefined when none is. */
  digestFor(read: StateReader): StateDigest | undefined {
    const ids = this.watched();
    if (ids.length === 0) {
      return undefined;
    }
    const states: Record<string, BeadViewState> = {};
    for (const id of ids) {
      const s = read(id);
      if (s) {
        states[id] = s;
      }
    }
    return { states };
  }

  /** A view's paint ack carried `digest`. */
  onPaint(view: string, digest: unknown): void {
    const d = parseStateDigest(digest);
    if (d) {
      this.latency.onPaint(view, d);
    }
  }

  /** A view's model took an update (it may not be painting it). */
  onModelUpdate(view: string, read: StateReader): void {
    const d = this.digestFor(read);
    if (d) {
      this.latency.onModelUpdate(view, d);
    }
  }

  /** A view's model took an update that left what it shows unchanged: it already shows the result if its model holds it. */
  onUnchanged(view: string, read: StateReader): void {
    const d = this.digestFor(read);
    if (d) {
      this.latency.onUnchanged(view, d);
    }
  }

  /**
   * A bd snapshot arrived. A sample whose write came back ok, and which some view already showed, is contradicted when
   * this snapshot does not hold the action's result: the optimistic state was wrong (`reverted`). A Sling whose snapshot
   * shows a running session gets its completed mark.
   */
  snapshot(read: StateReader, readStartedAt?: number): void {
    for (const s of [...this.samples]) {
      // The rule (bw-gyke.3): only the action's own result or failure ends a pending state. A bd read that began before the
      // write came back is older than what Beadweaver already knows, so it cannot contradict it; the next read can.
      if (s.awaitingSnapshot && !s.olderThanResult(readStartedAt) && s.sample.shownSomewhere && !confirms(s.action, read(s.beadId))) {
        s.sample.contradicted(`the snapshot after ${s.action} does not hold the new state`);
      }
    }
    this.sessionRunning(read);
  }

  /** The long-running half of a Start: the session is running and the launch has returned. Start samples are held open for it. */
  private sessionRunning(read: StateReader): void {
    for (const s of [...this.samples]) {
      if (isStart(s.action) && s.sample.open && SESSION_RUNNING.includes(read(s.beadId)?.state ?? '')) {
        s.sessionRunning();
      }
    }
  }
}

const stateOf = (content: unknown, beadId: string): BeadViewState | undefined => (content as Partial<StateDigest> | undefined)?.states?.[beadId];

let active: StateLatency | undefined;

/** `activate` wires the one recorder; a test wires its own. Pass `undefined` to turn it off. */
export function setStateLatency(s: StateLatency | undefined): void {
  active = s;
}

/** For a panel: the digest of what it is about to show, or undefined when no state action is open (the common case). */
export function stateDigestFor(read: StateReader): StateDigest | undefined {
  return active?.digestFor(read);
}

/** For a panel: its model took an update that changed nothing it shows (only when no earlier post is still unpainted). */
export function stateUnchanged(view: string, read: StateReader): void {
  active?.onUnchanged(view, read);
}

/** For a panel: its model took an update. */
export function stateModelUpdate(view: string, read: StateReader): void {
  active?.onModelUpdate(view, read);
}
