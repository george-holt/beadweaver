/**
 * DispatchStore (docs/design/dispatch-views.md §9): the latest `DispatchModel` plus the UI state
 * every surface shares (the selected bead, the focused epic), behind one change event. Views read the model from
 * here and never derive it themselves, so the trees, QuickPicks and panels cannot disagree.
 * No `vscode` import: the source and the session list are ports.
 */

import { BackendChoice } from '../backend/backendSelection';
import { BeadComment, Issue } from '../backend/types';
import { traceAsync, traceSync } from '../metrics/trace';
import { PlanningModel, derivePlanning } from './model/planning';
import { CapacityReading, CapacityUnavailable } from './capacity';
import { attributeSessions, ClaudeSession } from './claudeSessions';
import { BridgeUserBackend, META_BW_ORIGIN, returnHandoff, shouldCopyHandoff } from './cityBridge';
import { liveSessionIds } from './slots';
import { isDispatchLabel, LABEL_MERGING, LABEL_NEEDS_MERGE, LABEL_QUEUED, LABEL_RETRYING, LABEL_RUNNING, LABEL_VERIFYING, LABEL_WAITING, waitingLabelOf } from './conventions';
import { sessionNeverStarted, TranscriptCheck } from './sessionStarted';
import { eventsFromComments, StoredEvent } from './events';
import { HELD_STATE, STOPPED_STATE } from './pendingActions';
import type { PendingActionKind, PendingActions } from './pendingActions';
import type { VerifyNowFacts } from './verifyNow';
import { DispatchModel, DispatchPrefs, DispatchSnapshot, TestProgress, deriveDispatch, startGraceLeftMs } from './model/dispatch';
import { liveTranscriptPaths, SessionActivity } from './sessionActivity';
import type { SessionObservation } from './sessionEvents';
import { RunawayAlert } from './stall';
import { claudeConfigDir } from './claudeConfigDir';
import { sessionAskedFromDisk } from './sessionAsked';

/** Labels a bead's current phase/step events (bw-ajwn.6) are worth reading for: a live session reporting its own
 * phase, or the system observing a verify/merge step -- the rest never carry either kind today. */
const EVENT_LABELS: ReadonlySet<string> =new Set([LABEL_RUNNING, LABEL_RETRYING, LABEL_VERIFYING, LABEL_MERGING]);

/**
 * How often the store re-derives while any bead carries an `EVENT_LABELS` label (bw-ajwn.9). A phase report is a bead
 * comment, which changes nothing the snapshot watches, so without this the card kept the phase it had at the last
 * unrelated refresh (seen frozen on "Scope · 0m" while the session went on to hand off) and its age never ticked.
 */
export const EVENT_REFRESH_MS = 5000;

/**
 * Longest gap between `bd comments` reads of a bead with a live-event label whose comment count has not moved (bw-szyr.3,
 * superseding the per-tick poll and bw-rxfv's growing backoff): progress may lag this long, and it bounds the spawns to one
 * a minute per bead.
 */
export const EVENT_FALLBACK_MS = 60000;

export interface Unsubscribe {
  dispose(): void;
}

/** The shared snapshot (`SnapshotSource` satisfies it). */
export interface StoreSource {
  get(): Promise<readonly Issue[]>;
  /** The closed beads `get()` leaves out, for Landed alone (bw-mmqk). Absent: `get()` is all there is. */
  getClosed?(): Promise<readonly Issue[]>;
  /** When (ms, wall clock) the bd read behind `get()`'s current answer began (bw-gyke.3). Absent: unknown. */
  readStartedAt?(): number | undefined;
  onDidChange(cb: () => void): Unsubscribe;
}

/** The live `bead ‹id›` terminals (`SessionRegistry` satisfies it). */
export interface StoreSessions {
  liveSessions(): string[];
  /** Beads with a live registered terminal; absent: none. */
  terminalSessions?(): string[];
  onDidChange(cb: () => void): void;
}

/** Claude Code's session files (`ClaudeSessionReader` satisfies it). */
export interface StoreClaudeSessions {
  sessions(): readonly ClaudeSession[];
  onDidChange(cb: () => void): void;
}

/** The session activity tail (bw-jzjz.1, `SessionActivityWatcher` satisfies it): `sync` is called every
 * refresh with the live dispatched beads' transcript paths, and `snapshot()` is read into the same pass. */
export interface StoreSessionActivity {
  sync(live: ReadonlyMap<string, string>): void;
  snapshot(): ReadonlyMap<string, SessionActivity>;
  onDidChange(cb: () => void): void;
}

export class DispatchStore {
  /** Unset until the first successful read, and again while the last read has failed (see `error`). */
  model: DispatchModel | undefined;
  /** Derived from the same snapshot as `model`, in the same refresh; unset exactly when `model` is. */
  planning: PlanningModel | undefined;
  /** When the read behind `model` began (ms, wall clock): a read begun before an action's write came back is older than what the action's result already told Beadweaver (bw-gyke.3). */
  modelReadStartedAt: number | undefined;
  /** Why the last read failed; unset when it succeeded. */
  error: unknown;
  selectedBeadId: string | undefined;

  /** Each epic's priority as first observed this session: Reset to suggested (bw-1wr.8) undoes picker moves back to this. */
  private readonly epicBaseline = new Map<string, number>();
  /** City bead ids the return copy has already been applied to (bw-hs8.14): never re-applied, even though a still-closed `C` keeps satisfying `shouldCopyHandoff`. */
  private readonly handoffsReturned = new Set<string>();
  private readonly listeners: Array<() => void> = [];
  private readonly subscription: Unsubscribe;
  private seq = 0;
  /** The last read, before any pending Start is overlaid on it (bw-gyke.1). */
  private baseSnapshot: DispatchSnapshot | undefined;
  private pendingStarts: PendingActions | undefined;
  /** The beads the model currently shows as started only because a Start is pending. */
  private shownStarts: ReadonlySet<string> = new Set();
  /** The beads the model shows as waiting on the user only because their Start failed (bw-gyke.4). */
  private shownFailedStarts: ReadonlySet<string> = new Set();
  /** Every failed action the model shows, by bead id, with the text it carries. */
  private shownFailures: ReadonlyMap<string, string> = new Map();
  /** The beads the model currently shows as merging only because a Merge is pending (bw-gyke.8). */
  private shownMerges: ReadonlySet<string> = new Set();
  /** The beads the model currently shows as closed only because a Close is pending (bw-gyke.7). */
  private shownCloses: ReadonlySet<string> = new Set();
  /** The beads the model currently shows as verifying only because a Verify now is pending (bw-gyke.9), and the model before that overlay. */
  private shownVerifies: ReadonlySet<string> = new Set();
  private plainModel: DispatchModel | undefined;
  private disposed = false;
  private graceTimer: Unsubscribe | undefined;
  private eventTimer: Unsubscribe | undefined;

  /** @param prefs read at each derivation, so a settings change applies on the next refresh */
  constructor(
    private readonly source: StoreSource,
    private readonly sessions: StoreSessions,
    private readonly prefs: () => DispatchPrefs,
    private readonly now: () => number = Date.now,
    /** Optional: without it, or with no readable files, liveness is the terminals alone. */
    private readonly claude?: StoreClaudeSessions,
    /** The StallMonitor's current answer, read fresh at each refresh. Absent means none stalled. */
    private readonly stalledIds: () => ReadonlySet<string> = () => new Set(),
    private readonly schedule: (fn: () => void, ms: number) => Unsubscribe = (fn, ms) => {
      const h = setTimeout(fn, ms);
      return { dispose: () => clearTimeout(h) };
    },
    /** The Reconciler's current offers, read fresh at each refresh (bw-rzuv.3). Absent means none. */
    private readonly reconcileOffers: () => ReadonlySet<string> = () => new Set(),
    /** The `CapacityStore`'s latest reading, read fresh at each refresh (bw-hjrn.1). Absent means none yet. */
    private readonly capacity: () => CapacityReading | undefined = () => undefined,
    /**
     * `CityStore.status()` (bw-hs8.14, gas-city-bridge.md section 5 items 1-3), read fresh at each
     * refresh: a returned `undefined` means no city is configured right now, same as a Lite-only
     * setup -- no `snapshot.city`, no return-copy pass. A rejection is caught here, not thrown: it
     * is treated as nothing new this pass, so a slow or failed city read never delays or breaks the
     * Lite part of the refresh.
     */
    private readonly cityStatus: () => Promise<readonly Issue[]> | undefined = () => undefined,
    /**
     * The configured city's own supervisor reachability this pass (bw-hs8.14: a probe over the
     * `/v0` session route, backendSelection.ts's `CityProbe` shape -- distinct from `cityStatus`,
     * which reads city beads straight from its store and keeps working even while the supervisor
     * itself is down). `undefined` means no city is configured (`unreachableBackends` stays unset,
     * same as Lite-only); `false` or a rejection both mark `gasCity` unreachable.
     */
    private readonly cityReachable: () => Promise<boolean> | undefined = () => undefined,
    /**
     * Where the return copy (cityBridge.ts's `returnHandoff`) writes `U` (bw-hs8.14): absent means
     * it is never applied. Writes are tracked per city bead id so a given closed `C` triggers the
     * copy exactly once per store instance, even though `shouldCopyHandoff` keeps saying yes.
     */
    private readonly cityUser?: BridgeUserBackend,
    /**
     * `SessionEndChain.inFlightIds()` (bw-nagq), read fresh at each refresh: the ids whose session-end
     * verify is running right now, so a not-live `dispatch-running` bead with one in flight reads as
     * `verifying` instead of `session-lost` until the real label swap lands. Absent means none in flight.
     */
    private readonly verifyInFlight: () => ReadonlySet<string> = () => new Set(),
    /** The session activity tail (bw-jzjz.1). Absent: no `sessionActivity` on the snapshot, so no item carries it. */
    private readonly sessionActivity?: StoreSessionActivity,
    /**
     * `IssueBackend.comments` (bw-ajwn.6, docs/design/progress.md): read fresh each refresh for every open bead
     * carrying an `EVENT_LABELS` label, and parsed with `eventsFromComments` into the snapshot's `events` map.
     * Absent means no `events` on the snapshot, so no item carries a `currentPhase` -- same as before this bead.
     * A failed read for one bead is caught per-id (below), not here: it must not cost every other bead its events.
     */
    private readonly comments?: (id: string) => Promise<BeadComment[]>,
    /** Session events (bw-sheg, `SessionEventTracker` satisfies it): handed each refresh's live set and activity tail. Absent: none written. */
    private readonly sessionEvents?: { observe(o: SessionObservation): Promise<void> },
    /** The StallMonitor's runaway alerts (bw-jbnb.8), read fresh at each refresh. Absent means none. */
    private readonly runaway: () => ReadonlyMap<string, RunawayAlert> = () => new Map(),
    /** `CapacityStore.unavailable()` (bw-hjrn.15), read fresh at each refresh. Absent means the cause is never known. */
    private readonly capacityUnavailable: () => CapacityUnavailable | undefined = () => undefined,
    /** Live test-run progress by bead id (bw-awcj, `readTestProgress`), read fresh each refresh. Absent means none. */
    private readonly testProgress: () => ReadonlyMap<string, TestProgress> = () => new Map(),
    /** Whether a recorded session wrote a transcript (bw-jrmm, sessionStarted.ts): feeds the snapshot's `neverStarted`. Default: assume so. */
    private readonly hasTranscript: TranscriptCheck = () => true,
    /** `Admission.isWaiting` (bw-szyr.2), read fresh each refresh: queued beads wait for headroom. Absent: no. */
    private readonly headroomWait: () => boolean = () => false,
    /** `CapacityStore.history()` (bw-stxq.3), read fresh each refresh: the weekly statement is built from it. Absent: no statement. */
    private readonly capacityReadings: () => readonly CapacityReading[] = () => [],
    /** The live run's step per bead id (bw-wrwc, "step 2 of 3: npm test"), read fresh each refresh. Absent: none. */
    private readonly runSteps: () => Promise<ReadonlyMap<string, string>> | ReadonlyMap<string, string> = () => new Map(),
    /** How many of the agent's own runs are going, by bead id (bw-dnek, `liveAgentRuns`), read fresh each refresh. Absent means none. */
    private readonly sessionRuns: () => ReadonlyMap<string, number> = () => new Map(),
    /** `StartupWatch.current()` (bw-jaqs): when each bead's session that has not started its first turn was launched. */
    private readonly startups: () => Promise<ReadonlyMap<string, number>> = async () => new Map(),
  ) {
    this.subscription = source.onDidChange(() => void this.refresh('issues changed'));
    sessions.onDidChange(() => void this.refresh('sessions changed'));
    claude?.onDidChange(() => void this.refresh('claude sessions changed'));
    sessionActivity?.onDidChange(() => void this.refresh('session activity changed'));
  }

  onDidChange(cb: () => void): Unsubscribe {
    this.listeners.push(cb);
    return {
      dispose: () => {
        const at = this.listeners.indexOf(cb);
        if (at >= 0) {
          this.listeners.splice(at, 1);
        }
      },
    };
  }

  /** Re-derive from the snapshot as it is now. A slower, older refresh never overwrites a newer one. */
  refresh(trigger = 'direct call'): Promise<void> {
    if (!this.running) {
      return this.start(trigger);
    }
    // Coalesced (bw-caec): at most one pass running plus one queued, so a burst of triggers costs two passes, not N.
    // The queued pass starts after the running one lands and reads the source as it is then, so every caller waiting on
    // it gets a result at least as new as its own request.
    this.queued ??= this.running.catch(() => undefined).then(() => {
      this.queued = undefined;
      return this.start(trigger);
    });
    return this.queued;
  }

  private running: Promise<void> | undefined;
  private queued: Promise<void> | undefined;

  private start(trigger: string): Promise<void> {
    const pass: Promise<void> = traceAsync('refresh', 'refresh', { trigger }, () => this.doRefresh()).then(
      () => {
        if (this.running === pass) {
          this.running = undefined;
        }
      },
      (err) => {
        if (this.running === pass) {
          this.running = undefined;
        }
        throw err;
      },
    );
    this.running = pass;
    return pass;
  }

  private async doRefresh(): Promise<void> {
    const seq = ++this.seq;
    let readStartedAt: number | undefined;
    let model: DispatchModel | undefined;
    let planning: PlanningModel | undefined;
    let base: DispatchSnapshot | undefined;
    let error: unknown;
    let graceLeft = Infinity;
    let liveEvents = false;
    try {
      const cityRead = this.cityStatus();
      const reachableRead = this.cityReachable();
      // The city read and reachability probe run alongside the Lite read, not after it, and neither's
      // rejection is allowed to reach this Promise.all: a slow or failed city read never delays or
      // breaks the Lite part of the refresh (bw-hs8.14).
      const [issues, closed, cityIssues, reachable] = await Promise.all([
        traceAsync('store read', 'store', undefined, () => this.source.get()),
        this.source.getClosed ? traceAsync('store read closed', 'store', undefined, () => this.source.getClosed!()) : Promise.resolve(undefined),
        cityRead ? cityRead.then((v): readonly Issue[] | undefined => v, () => undefined) : Promise.resolve(undefined),
        reachableRead ? reachableRead.then((v) => v, () => false) : Promise.resolve(undefined),
      ]);
      // `get()` hands back the latest landed read, which may have begun before an action's write (bw-gyke.3): note when.
      readStartedAt = this.source.readStartedAt?.();
      const files = attributeSessions(this.claude?.sessions() ?? [], issues, { now: this.now() }, (s) => sessionAskedFromDisk(s));
      const liveSessions = liveSessionIds(this.sessions.liveSessions(), files.live);
      const city = cityIssues ? { issues: cityIssues, readAt: this.now() } : undefined;
      const unreachableBackends = reachable === false ? new Set<BackendChoice>(['gasCity']) : undefined;
      this.sessionActivity?.sync(liveTranscriptPaths(issues, liveSessions, claudeConfigDir(), this.claude?.sessions() ?? []));
      // Not awaited: event writes are bd calls and must not hold up the redraw; the tracker serializes its own passes.
      void this.sessionEvents?.observe({ issues, live: liveSessions, stopped: files.stopped, activity: this.sessionActivity?.snapshot() ?? new Map(), now: this.now() }).catch(() => undefined);
      const eventIds = this.comments
        ? issues.filter((i) => i.status !== 'closed' && (i.labels ?? []).some((l) => EVENT_LABELS.has(l))).map((i) => i.id)
        : [];
      const testProgress = this.testProgress();
      // A running suite is polled on the same short timer as events: the file changes without any bd or session signal.
      const runSteps = await Promise.resolve(this.runSteps()).catch((): ReadonlyMap<string, string> => new Map());
      const sessionRuns = this.sessionRuns();
      // A process table that cannot be read costs only this signal, never the refresh.
      const stuckStarts = await this.startups().catch((): ReadonlyMap<string, number> => new Map());
      // An agent's run going changes no bd or session signal either: its record file does, so the word is polled while one runs (bw-dnek).
      liveEvents = eventIds.length > 0 || testProgress.size > 0 || runSteps.size > 0 || sessionRuns.size > 0;
      const events = eventIds.length > 0 ? await traceAsync('store read events', 'store', { beads: eventIds.length }, () => this.loadEvents(eventIds, new Map(issues.map((i) => [i.id, i.commentCount])))) : undefined;
      const snapshot = {
        issues,
        closed,
        liveSessions,
        workingSessions: files.working,
        waitingSessions: files.waiting,
        stoppedSessions: files.stopped,
        stuckStarts,
        terminalSessions: new Set(this.sessions.terminalSessions?.() ?? []),
        sessionShown: files.shown,
        stalledIds: this.stalledIds(),
        runaway: this.runaway(),
        reconcileOffers: this.reconcileOffers(),
        verifyInFlight: this.verifyInFlight(),
        headroomWait: this.headroomWait(),
        capacity: this.capacity(),
        capacityReadings: this.capacityReadings(),
        capacityUnavailable: this.capacityUnavailable(),
        unreachableBackends,
        city,
        sessionActivity: this.sessionActivity?.snapshot(),
        // Only a bead waiting on the user is looked up: that is the state that offers Relaunch for it, and it keeps the disk reads to a few.
        neverStarted: new Set(issues.filter((i) => i.status !== 'closed' && waitingLabelOf(i) !== undefined && sessionNeverStarted(i.metadata, this.hasTranscript)).map((i) => i.id)),
        events,
        testProgress,
        runSteps,
        sessionRuns,
        now: this.now(),
      };
      base = snapshot;
      const { shown, model: derived } = this.withPending(snapshot);
      model = derived;
      planning = traceSync('derivePlanning', 'state', undefined, () => derivePlanning(shown, derived));
      // Also re-derive when an idle session's grace ends, so a stopped one surfaces without another file change (bw-dxyw).
      graceLeft = Math.min(files.idleLeftMs, ...issues.map((i) => startGraceLeftMs(i, liveSessions, snapshot.now)).filter((ms) => ms > 0));
      if (city) {
        await this.applyCityHandoffs(city.issues, issues);
      }
    } catch (err) {
      error = err;
    }
    if (seq !== this.seq || this.disposed) {
      return;
    }
    this.model = model;
    this.modelReadStartedAt = readStartedAt;
    this.planning = planning;
    this.baseSnapshot = base;
    this.error = error;
    // A bead inside its start grace shows in-session; re-derive when the window ends so a lost session surfaces (bw-aakp).
    this.graceTimer?.dispose();
    this.graceTimer = Number.isFinite(graceLeft) ? this.schedule(() => void this.refresh(), graceLeft + 1) : undefined;
    this.eventTimer?.dispose();
    this.eventTimer = liveEvents ? this.schedule(() => void this.refresh(), EVENT_REFRESH_MS) : undefined;
    if (model) {
      for (const e of model.epics) {
        if (!this.epicBaseline.has(e.id)) {
          this.epicBaseline.set(e.id, e.priority);
        }
      }
    }
    this.fire();
  }

  /**
   * A pending Start moves the bead to Working at once (bw-gyke.1, docs/design/dispatch-views.md "Pending actions").
   * The request is a fact Beadweaver holds before the bead store does, so every view reads one model derived as if
   * the bead were already running: the tree, strip, status bar and panel then agree on the group and on every count
   * by construction. Only the action's own result or failure ends it: the registry resolves it against
   * `observedState`, so a read that began before the click never overrules it.
   */
  attachPending(pending: PendingActions): void {
    this.pendingStarts = pending;
    pending.onDidChange(() => {
      // Only a change in which beads are pending a Start, a Merge or a Verify, or in the failures shown, needs a re-derive (bw-gyke.1, .8, .9, .4).
      const same = (now: readonly string[], shown: ReadonlySet<string>) => now.length === shown.size && now.every((id) => shown.has(id));
      if (same(pending.idsOf('sling'), this.shownStarts) && same(pending.idsOf('merge'), this.shownMerges) && same(pending.idsOf('verify'), this.shownVerifies) && same(pending.idsOf('close'), this.shownCloses) && this.failuresUnchanged(pending)) {
        return;
      }
      this.rederive();
    });
  }

  /** Whether the failures the model shows are still the registry's (bw-gyke.4): the ids and their text, in any order. */
  private failuresUnchanged(pending: PendingActions): boolean {
    const ids = pending.failedIds();
    return ids.length === this.shownFailures.size && ids.every((id) => this.shownFailures.get(id) === pending.failedAction(id)?.text);
  }

  /**
   * A pending Verify now reads Verifying (under Working) whatever state the bead started in (bw-gyke.9): the same overlay
   * as a pending Start, so every view agrees. The bead's own facts (its state, a session waiting) are the ones read
   * before the overlay, because `verifyNowDecision` must decide on them, not on the Verifying it was just shown as.
   */
  verifyFactsOf(id: string): VerifyNowFacts | undefined {
    return (this.shownVerifies.has(id) ? this.plainModel : this.model)?.items.find((i) => i.id === id);
  }

  /**
   * The state the bead store itself shows, for the registry to resolve a pending mark against: a bead still shown as
   * starting is "ready" (the state a Start leaves), never the Working the overlay derived for it.
   */
  observedState(id: string, action?: PendingActionKind): string | undefined {
    if (action === 'release') {
      // A hold is an overlay on the bead's state (bw-gyke.10): Release hold is pending until the bead stops carrying it.
      return this.model?.items.find((i) => i.id === id)?.onHold ? HELD_STATE : undefined;
    }
    if (action === 'close') {
      // The store's own read, before the Closed overlay (bw-gyke.7): a pending Close is open until the store says it is closed.
      const issue = this.baseSnapshot?.issues.find((i) => i.id === id);
      return issue && issue.status !== 'closed' ? 'ready' : undefined;
    }
    if ((action === 'relaunch' || action === 'setAside') && this.model?.items.find((i) => i.id === id)?.sessionStopped) {
      return STOPPED_STATE;
    }
    if (this.shownMerges.has(id)) {
      return 'awaiting-merge'; // the state a Merge leaves, never the Merging the overlay derived (bw-gyke.8)
    }
    return this.shownStarts.has(id) || this.shownFailedStarts.has(id) ? 'ready' : this.verifyFactsOf(id)?.state;
  }

  /** The last read with every pending overlay: Starts look started, Verifies look verifying. `plainModel` is the model before the Verifies. */
  private withPending(snapshot: DispatchSnapshot): { shown: DispatchSnapshot; model: DispatchModel } {
    const started = this.withPendingStarts(snapshot);
    const wanted = new Set(this.pendingStarts?.idsOf('verify') ?? []);
    const shownIds = new Set<string>();
    const issues = started.issues.map((i) => {
      if (!wanted.has(i.id) || i.status === 'closed' || (i.labels ?? []).includes(LABEL_VERIFYING)) {
        return i;
      }
      shownIds.add(i.id);
      // Swapped, not added: two dispatch-* labels read as a label conflict (Needs the user), not as Verifying.
      return { ...i, labels: [...(i.labels ?? []).filter((l) => !isDispatchLabel(l)), LABEL_VERIFYING] };
    });
    this.shownVerifies = shownIds;
    this.plainModel = shownIds.size === 0 ? undefined : traceSync('deriveDispatch', 'state', { issues: started.issues.length }, () => deriveDispatch(started, this.prefs()));
    const shown = shownIds.size === 0 ? started : { ...started, issues };
    const model = traceSync('deriveDispatch', 'state', { issues: issues.length }, () => deriveDispatch(shown, this.prefs()));
    this.markStarting(model);
    return { shown, model };
  }

  /**
   * The last read, with each pending Start's bead patched to look started (the patched ids land in `shownStarts`), and
   * each bead whose Start failed patched to wait on the user (bw-gyke.4): the bead store still says Ready, but the
   * failure is the user's move again, so it belongs under Needs you, with the reason, until a new attempt or a dismiss.
   */
  private withPendingStarts(snapshot: DispatchSnapshot): DispatchSnapshot {
    const wanted = new Set(this.pendingStarts?.idsOf('sling') ?? []);
    const failedStarts = new Set(this.pendingStarts?.failedIds() ?? []);
    const merging = new Set(this.pendingStarts?.idsOf('merge') ?? []);
    const shown = new Set<string>();
    const shownMerges = new Set<string>();
    const shownFailed = new Set<string>();
    const closing = new Set(this.pendingStarts?.idsOf('close') ?? []);
    const shownCloses = new Set<string>();
    const issues = snapshot.issues.map((i) => {
      const labels = i.labels ?? [];
      if (i.status === 'closed') {
        return i;
      }
      // A pending Close: the bead leaves its group for Done at once, on every view and in every count, as the write will (bw-gyke.7).
      if (closing.has(i.id)) {
        shownCloses.add(i.id);
        return { ...i, status: 'closed' as const, closedAt: new Date(this.now()).toISOString(), labels: labels.filter((l) => !isDispatchLabel(l)) };
      }
      // A pending Merge: the bead leaves Ready to merge for Merging, as the merge queue's own first write will (bw-gyke.8).
      if (merging.has(i.id) && labels.includes(LABEL_NEEDS_MERGE)) {
        shownMerges.add(i.id);
        return { ...i, labels: [...labels.filter((l) => l !== LABEL_NEEDS_MERGE), LABEL_MERGING] };
      }
      // A Start can end running or queued (waiting on a blocker); a bead already carrying either is started, so no overlay (bw-wmuy).
      if (wanted.has(i.id) && !labels.includes(LABEL_RUNNING) && !labels.includes(LABEL_QUEUED)) {
        shown.add(i.id);
        return { ...i, labels: [...labels, LABEL_RUNNING] };
      }
      // A failed action on a bead the store still has with no dispatch label (a Start, or a Verify now on a Ready one) is
      // the user's move again; a bead with a dispatch label is already in the group its own state gives it, and only
      // carries the reason (`markStarting`).
      if (failedStarts.has(i.id) && !wanted.has(i.id) && !labels.some(isDispatchLabel)) {
        shownFailed.add(i.id);
        return { ...i, labels: [...labels, LABEL_WAITING] };
      }
      return i;
    });
    this.shownStarts = shown;
    this.shownMerges = shownMerges;
    this.shownFailedStarts = shownFailed;
    this.shownCloses = shownCloses;
    return shown.size === 0 && shownMerges.size === 0 && shownFailed.size === 0 && shownCloses.size === 0 ? snapshot : { ...snapshot, issues, liveSessions: new Set([...snapshot.liveSessions, ...shown]) };
  }

  /** Re-derives from the last read plus the pending Starts, synchronously: the answer to a click cannot wait for `bd`. */
  private rederive(): void {
    const base = this.baseSnapshot;
    if (!base || this.disposed) {
      return;
    }
    const { shown, model: derived } = this.withPending(base);
    this.model = derived;
    this.planning = derivePlanning(shown, derived);
    this.fire();
  }

  private markStarting(model: DispatchModel): void {
    const failures = new Map<string, string>();
    for (const i of model.items) {
      if (this.shownStarts.has(i.id)) {
        i.starting = true;
      }
      // The reason rides on the item, so the tree, the strip's list, the panel's row and the decision screen all say it (bw-gyke.4).
      const failed = this.pendingStarts?.failedAction(i.id);
      if (failed) {
        i.why = failed.text;
        i.actionFailed = true;
        failures.set(i.id, failed.text);
      }
    }
    this.shownFailures = failures;
  }

  /**
   * One `comments` read per id, in parallel (bw-ajwn.6): a failed read leaves that id out of the map rather
   * than failing the whole refresh, so one unreadable bead's events never cost every other bead its own.
   */
  private async loadEvents(ids: readonly string[], counts: ReadonlyMap<string, number | undefined>): Promise<ReadonlyMap<string, StoredEvent[]>> {
    const map = new Map<string, StoredEvent[]>();
    const keep = new Set(ids);
    for (const id of [...this.eventReads.keys()]) {
      if (!keep.has(id)) {
        this.eventReads.delete(id);
      }
    }
    await Promise.all(
      ids.map(async (id) => {
        try {
          const prior = this.eventReads.get(id);
          const count = counts.get(id);
          // Comments are read on a signal, not on a poll (bw-szyr.3): the bead's own comment count moved (a phase report is
          // a bead comment), or the slow fallback came round (the high-frequency events live in local files that change no
          // count). The 5 s timer still re-derives from the cached events, so ages tick, without spawning `bd comments`.
          if (prior && this.now() < prior.nextAt && (count === undefined || count === prior.count)) {
            map.set(id, prior.events);
            return;
          }
          const comments = await this.commentsOnce(id);
          const sig = JSON.stringify(comments.map((c) => c.text));
          const events = prior !== undefined && prior.sig === sig ? prior.events : eventsFromComments(comments);
          this.eventReads.set(id, { sig, count, nextAt: this.now() + EVENT_FALLBACK_MS, events });
          map.set(id, events);
        } catch {
          // No events for this id this pass; the rest of the refresh (and every other id) carries on.
        }
      }),
    );
    return map;
  }

  /** Per open live-label bead: its last comments, how many reads in a row found them unchanged, and when to read next. */
  private readonly eventReads = new Map<string, { sig: string; count: number | undefined; nextAt: number; events: StoredEvent[] }>();

  /** Overlapping refreshes share one `bd comments` read per id instead of each spawning its own (bw-nave). */
  private readonly commentReads = new Map<string, Promise<BeadComment[]>>();
  private commentsOnce(id: string): Promise<BeadComment[]> {
    let read = this.commentReads.get(id);
    if (!read) {
      read = this.comments!(id);
      this.commentReads.set(id, read);
      const forget = () => void this.commentReads.delete(id);
      read.then(forget, forget);
    }
    return read;
  }

  /**
   * The return copy (bw-hs8.14, gas-city-bridge.md section 2 "The return copy"): a closed city bead
   * whose outcome is ready to copy (`shouldCopyHandoff`) gets its handoff keys written onto the `U`
   * it was slung from, exactly once per store instance -- `handoffsReturned` is checked and set
   * before the write even starts, so a bead already in flight is never picked up twice, and a
   * matching `U` that was itself removed (deleted, or its own pointer field missing) is skipped.
   * A failed copy un-marks the id so the next pass retries it.
   */
  private async applyCityHandoffs(cityIssues: readonly Issue[], userIssues: readonly Issue[]): Promise<void> {
    const user = this.cityUser;
    if (!user) {
      return;
    }
    for (const c of cityIssues) {
      if (this.handoffsReturned.has(c.id) || !shouldCopyHandoff(c)) {
        continue;
      }
      const origin = c.metadata?.[META_BW_ORIGIN];
      const u = typeof origin === 'string' ? userIssues.find((i) => i.id === origin) : undefined;
      if (!u) {
        continue;
      }
      this.handoffsReturned.add(c.id);
      try {
        await returnHandoff(c, u, user);
      } catch {
        this.handoffsReturned.delete(c.id);
      }
    }
  }

  epicBaselineMap(): ReadonlyMap<string, number> {
    return this.epicBaseline;
  }

  select(id: string | undefined): void {
    if (id !== this.selectedBeadId) {
      this.selectedBeadId = id;
      this.fire();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.graceTimer?.dispose();
    this.eventTimer?.dispose();
    this.subscription.dispose();
    this.listeners.length = 0;
  }

  private fire(): void {
    [...this.listeners].forEach((l) => l());
  }
}
