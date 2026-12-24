import type { BeadComment, Issue, IssueBackend } from '../backend/types';
import { META_FAILURE_REASON, META_SLING, META_WAITING_REASON, LABEL_MERGING, LABEL_PARKED } from './conventions';
import { applyEnqueueRepair } from './enqueue';
import { eventsFromComments, type StoredEvent } from './events';
import { HOT_WINDOW_DAYS } from './hotspots';
import { transition } from './lifecycle';
import type { QueueOutcome } from './mergeQueue';
import { applyHumanRevertReturn, applyRevertReturn } from './reconcile';
import { Reconciler, type ReconcileQueue, type ReconcilerPorts, type ReconcilerTimers } from './reconciler';

/** The slice of the merge queue the controller drives (`MergeQueue` satisfies it): the reconciler's port plus `busy`. */
export type ControlledQueue = ReconcileQueue;

/** What the controller needs of the bead store. */
export type ControllerBackend = IssueBackend;

/** Ports the controller does not own: everything the reconciler reads or acts on that is not queue, backend or store-change wiring. */
export type MergeQueueControllerPorts = Omit<ReconcilerPorts, 'queue' | 'relabel' | 'unpark' | 'repairEnqueue' | 'returnReverted' | 'markRevertLanded' | 'show'>;

export interface MergeQueueControllerDeps {
  /** The real bead store right now, or undefined when none is open (it can come and go with the workspace). */
  backend(): ControllerBackend | undefined;
  /** Subscribes to snapshot-source changes (the dispatch store's); returns what stops the subscription. */
  onDidChange(listener: () => void): { dispose(): void };
  /** Asks the snapshot source to re-read after the controller wrote to the store. */
  requestRefresh(): void;
  /** The milliseconds clock; also drives the conflict-events cache. */
  clock(): number;
  /** How often the reconciler polls. */
  pollMs: number;
  /** The rest of the reconciler's ports. */
  ports: MergeQueueControllerPorts;
  /** Overrides the reconciler's interval timers (tests). */
  timers?: ReconcilerTimers;
}

/** How long one read of every recent bead's conflict events is reused. */
export const CONFLICT_CACHE_MS = 60_000;

/**
 * The merge-queue/reconciler wiring that lived in `activate()` (bw-ugnd): the reconciler, the queue it reaches (set once
 * the queue exists), the offers set the store reads, the conflict-events cache, and the store-change subscription that
 * schedules the next poll. Disposable. Label changes go through `transition()`. Slice 1 of the controller pattern in
 * docs/design/architecture.md: a class whose constructor takes its dependencies.
 */
export class MergeQueueController {
  private queue: ControlledQueue | undefined;
  private conflictCache: { at: number; events: StoredEvent[] } | undefined;
  private readonly subscription: { dispose(): void };
  readonly reconciler: Reconciler;

  constructor(private readonly deps: MergeQueueControllerDeps) {
    const needBackend = (): ControllerBackend => {
      const backend = deps.backend();
      if (!backend) {
        throw new Error('no bead store is open');
      }
      return backend;
    };
    const refreshAfter = async (write: (backend: ControllerBackend) => Promise<unknown>): Promise<void> => {
      await write(needBackend());
      deps.requestRefresh();
    };
    this.reconciler = new Reconciler(
      {
        ...deps.ports,
        queue: this.queuePort(),
        show: async (id) => needBackend().show(id),
        relabel: (id, relabel) =>
          refreshAfter((backend) =>
            transition(backend, id, {
              from: relabel.from,
              to: relabel.to,
              metadata: {
                ...(relabel.failureReason !== undefined ? { [META_FAILURE_REASON]: relabel.failureReason } : {}),
                ...(relabel.waitingReason !== undefined ? { [META_WAITING_REASON]: relabel.waitingReason } : {}),
              },
            }),
          ),
        // bw-eptd.9: un-parks a dispatch-parked bead once main moves on from the sha it was parked against.
        unpark: (id) => refreshAfter((backend) => transition(backend, id, { from: LABEL_PARKED, to: LABEL_MERGING })),
        // bw-pbhb (R13): finish an epic enqueue a restart cut short, or clear a wait reason left with no label.
        repairEnqueue: (r) => refreshAfter((backend) => applyEnqueueRepair(backend, r)),
        // bw-zwmx.4: a merged revert bead returns its culprit to its agent and closes the red-main bead.
        returnReverted: (r, culprit) => refreshAfter((backend) => applyRevertReturn(backend, culprit, r)),
        // bw-jktu: a merged revert bead the human asked for records reverted_by on the reopened bead.
        markRevertLanded: (r) => refreshAfter((backend) => applyHumanRevertReturn(backend, r)),
      },
      deps.timers,
    );
    // bw-mjzh.5: a store change schedules the next poll's pass; it never runs one.
    this.subscription = deps.onDidChange(() => this.reconciler.schedule());
  }

  /** The merge queue is built later (it needs the bead backend helpers); the reconciler reaches it through here. */
  setQueue(queue: ControlledQueue): void {
    this.queue = queue;
  }

  /** The beads the reconciler offers a human but will not apply: what the dispatch store reads for Needs You. */
  offers(): ReadonlySet<string> {
    return new Set(this.reconciler.offers().keys());
  }

  /** Starts the poll and runs the first pass. */
  start(): void {
    this.reconciler.start(this.deps.pollMs);
    void this.reconciler.check();
  }

  /** Conflict events across recently touched beads, cached briefly so one pass does not re-read every bead's comments. */
  async conflictEvents(): Promise<StoredEvent[]> {
    if (this.conflictCache && this.deps.clock() - this.conflictCache.at < CONFLICT_CACHE_MS) {
      return this.conflictCache.events;
    }
    const backend = this.deps.backend();
    if (!backend) {
      throw new Error('no bead store is open');
    }
    const since = this.deps.clock() - HOT_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const issues = await backend.list();
    const recent = issues.filter((i: Issue) => i.metadata?.[META_SLING] !== undefined && Date.parse(i.updatedAt ?? '') >= since);
    // bw-pytc: one read for all of them. A `bd comments` per bead starts over a thousand processes in one tick, and each
    // start blocks the extension host. A failed read only costs the overlap preference its hot files, never the pass.
    const comments = await backend.storeCommentsByBead().catch((e: unknown) => {
      this.deps.ports.log(`could not read conflict events: ${e instanceof Error ? e.message : String(e)}`);
      return new Map<string, BeadComment[]>();
    });
    const events = recent.flatMap((i) => eventsFromComments(comments.get(i.id) ?? []));
    this.conflictCache = { at: this.deps.clock(), events };
    return events;
  }

  dispose(): void {
    this.subscription.dispose();
    this.reconciler.stop();
  }

  private queuePort(): ReconcileQueue {
    const q = (): ControlledQueue => {
      if (!this.queue) {
        throw new Error('the merge queue is not ready');
      }
      return this.queue;
    };
    return {
      busy: () => this.queue?.busy() ?? true,
      process: async (issues): Promise<QueueOutcome[]> => {
        const outcomes = await q().process(issues);
        if (outcomes.length > 0) {
          this.deps.requestRefresh();
        }
        return outcomes;
      },
      cleanupFacts: (issue, pass) => q().cleanupFacts(issue, pass),
      retryCleanup: async (id) => {
        await q().retryCleanup(id);
        this.deps.requestRefresh();
      },
      markCleanupTerminal: async (id, reason) => {
        await q().markCleanupTerminal?.(id, reason);
        this.deps.requestRefresh();
      },
      unlabeledCleanupFacts: (issue, branches, pass) => q().unlabeledCleanupFacts(issue, branches, pass),
      localBeadBranches: async () => q().localBeadBranches?.(),
      markUnlabeledCleanupPending: async (id, pass) => {
        await q().markUnlabeledCleanupPending(id, pass);
        this.deps.requestRefresh();
      },
    };
  }
}
