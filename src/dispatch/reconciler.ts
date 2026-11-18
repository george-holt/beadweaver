/**
 * The Reconciler (docs/design/conventions.md#reconcile-lite): the runner around `reconcileBead`. It reads
 * the bead store, tracks how long each running bead has been without a live session, and applies the
 * proposals marked `auto`. No `vscode` import: every effect is a port.
 *
 * One pass at a time with one trailing pass (the MergeWatch pattern, mergeWatcher.ts). Each apply re-reads
 * the bead first, because the pass's snapshot may be stale, and a failed apply backs off per bead.
 */

import { Issue } from '../backend/types';
import { CleanupTerminalError, LABEL_CLEANUP_PENDING, LABEL_MERGING, LABEL_PARKED, LABEL_RETRYING, LABEL_RUNNING } from './conventions';
import type { EventSink } from './events';
import type { LandedPass } from './landedRef';
import { QueueOutcome } from './mergeQueue';
import { EnqueueRepair, enqueueRepairs, repairKey } from './enqueue';
import { HumanRevertReturn, humanRevertReturns, Proposal, reconcileBead, RevertReturn, revertReturns, verifyOwed } from './reconcile';

/**
 * One in-flight session-end per bead id, shared by every path that ends a session (the terminal
 * exit, Hand back to system, the reconciler): a second end for an id already running is dropped.
 */
export class InFlightGuard {
  private readonly ids = new Set<string>();

  constructor(private readonly log: (line: string) => void) {}

  has(id: string): boolean {
    return this.ids.has(id);
  }

  /** Every id with a session end in flight right now (bw-nagq): DispatchStore reads this each refresh so a
   * not-live dispatch-running bead with a verify already in flight shows `verifying`, not `session-lost`,
   * until the real label swap lands. */
  all(): ReadonlySet<string> {
    return this.ids;
  }

  /** Runs `fn` unless `id` is already in flight. Resolves true if it ran, false if it was dropped. */
  async run(id: string, fn: () => Promise<void>): Promise<boolean> {
    if (this.ids.has(id)) {
      this.log(`${id}: session end already in flight; second one dropped`);
      return false;
    }
    this.ids.add(id);
    try {
      await fn();
      return true;
    } finally {
      this.ids.delete(id);
    }
  }
}

/** The merge queue as the reconciler sees it (bw-rzuv.4); `MergeQueue` satisfies it. */
export interface ReconcileQueue {
  busy(): boolean;
  process(issues: readonly Issue[]): Promise<QueueOutcome[]>;
  cleanupFacts(issue: Issue, pass?: LandedPass): Promise<{ mergedOnMain: boolean; worktreeDirty: boolean }>;
  retryCleanup(id: string): Promise<void>;
  /** bw-mjzh.5 (R9): records the reason a cleanup job ended terminal (`cleanup_terminal`); the label stays. */
  markCleanupTerminal?(id: string, reason: string): Promise<void>;
  /** bw-ftbk: facts for R3b (`markCleanupPendingRule`), a closed bead not yet `dispatch-cleanup-pending`. */
  unlabeledCleanupFacts(issue: Issue, branches?: ReadonlySet<string>, pass?: LandedPass): Promise<{ hasLeftover: boolean; commit?: string; worktreeDirty: boolean }>;
  /** bw-zfmf: every local bead branch in one git spawn, read once per pass and handed to each `unlabeledCleanupFacts`. */
  localBeadBranches?(): Promise<ReadonlySet<string> | undefined>;
  /** bw-ftbk: applies R3b's `mark-cleanup-pending` proposal. */
  markUnlabeledCleanupPending(id: string, pass?: LandedPass): Promise<void>;
}

export interface ReconcilerPorts {
  /** Absent: the system-owned dead ends are not reconciled. */
  queue?: ReconcileQueue;
  list(): Promise<readonly Issue[]>;
  show(id: string): Promise<Issue>;
  /** The ids with a live session now (terminals plus Claude Code's session files). */
  live(issues: readonly Issue[]): ReadonlySet<string>;
  /**
   * Of those, the ids whose session reports it is waiting on the human, and the ids mid-turn (bw-eptd.3: R8 moves a
   * bead between `dispatch-running` and `dispatch-waiting` on them). Absent: R8 never fires.
   */
  sessionStatus?(issues: readonly Issue[]): { waiting: ReadonlySet<string>; working: ReadonlySet<string>; stopped?: ReadonlySet<string>; deadTurn?: ReadonlySet<string> };
  /**
   * The text of the bead's session's last reply (bw-cbqz.4), asked only for a bead R8b would move; undefined when it cannot be
   * read. Best-effort. `stopped` above (idle for the whole grace) is what makes R8b fire.
   */
  lastReply?(issue: Issue): string | undefined;
  /**
   * Applies a proposal's `relabel` (bw-eptd.3: R7 and R8): writes `waiting_reason` when given, then adds `to` and
   * removes each of `from` in one write (bw-yyag); R11 (bw-xncg.2) also gives `failureReason`, written first. Absent: those
   * proposals fail and back off.
   */
  relabel?(id: string, relabel: { to: string; from: readonly string[]; waitingReason?: string; failureReason?: string }): Promise<void>;
  isInFlight(id: string): boolean;
  /** The session-end path: push, then verify. Resolves when it is done; failures are the caller's to surface. */
  endSession(id: string): Promise<void>;
  setStatus(id: string, status: string): Promise<void>;
  appendNotes(id: string, text: string): Promise<void>;
  log(line: string): void;
  now(): number;
  graceMs(): number;
  /** This window's id (bw-xncg.2), matched against a bead's `verify_claim`. Absent: every claim is another window's. */
  windowId?(): string;
  /** `beadweaver.lite.verifyStartSeconds` in ms (bw-xncg.2), read each pass. Absent: `verify_claim` is not honoured. */
  verifyStartMs?(): number;
  /** The bead's verify claim, read from its machine-local file (bw-akqa), only for a bead owed a verify. Absent: no claims. */
  verifyClaim?(id: string): { window: string; atMs: number } | undefined;
  /** Longest `queue.retryCleanup` may run before the apply gives up on it and backs off (bw-ajmk: a worktree
   * removal stuck on a locked file must not stall every other bead's reconcile in the same pass). Default
   * `DEFAULT_RETRY_CLEANUP_TIMEOUT_MS`. */
  retryCleanupTimeoutMs?(): number;
  /** Called when the set of offered beads changes (`offers()`), so the cockpit re-derives (bw-rzuv.3). */
  onOffersChanged?(): void;
  /** The cockpit event log (bw-vayz.3): a `reconcile` event for each repair applied. */
  events?: EventSink;
  /** Origin main's current sha, fetched fresh (bw-eptd.9): gathered only when a `dispatch-parked` bead is
   * present this pass, to un-park it once main moves on. Absent: parked beads are never un-parked. */
  mainSha?(): Promise<string>;
  /** Swaps `dispatch-parked` for `dispatch-merging` (bw-eptd.9): add before remove, so the bead is never
   * outside a held state. Required whenever `mainSha` is provided. */
  unpark?(id: string): Promise<void>;
  /** R12 (bw-zwmx.4): applies a `RevertReturn` (`applyRevertReturn`) to the store; `culprit` is the bead as this pass read it. Absent: reverts are never returned. */
  returnReverted?(r: RevertReturn, culprit: Issue | undefined): Promise<void>;
  /** R12b (bw-jktu): records `reverted_by` on a bead the human reverted (Revert…) once its revert bead has merged (`applyHumanRevertReturn`). Absent: never recorded. */
  markRevertLanded?(r: HumanRevertReturn): Promise<void>;
  /**
   * R13 (bw-pbhb): applies an `EnqueueRepair` -- finishes an epic enqueue a restart cut short, or clears a wait reason left
   * with no label. Idempotent; the reconciler re-reads and waits out `graceMs` first. Absent: never repaired.
   */
  repairEnqueue?(r: EnqueueRepair): Promise<void>;
}

export interface ReconcilerTimers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const defaultTimers: ReconcilerTimers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

const BACKOFF_FIRST_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;
/** Default bound for `ReconcilerPorts.retryCleanupTimeoutMs` (bw-ajmk). */
const DEFAULT_RETRY_CLEANUP_TIMEOUT_MS = 2 * 60_000;

/**
 * Races `promise` against a timer; on timeout rejects with `message` without abandoning `promise` — it is
 * still awaited internally, so a late settle is handled, not an unhandled rejection (bw-ajmk: bounds a
 * cleanup call whose underlying `fs` removal can hang indefinitely, so one stuck bead never stalls the pass).
 */
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

interface Backoff {
  failures: number;
  nextAtMs: number;
  /** The bead as it was when the apply failed: any change to labels or metadata resets the backoff. */
  signature: string;
}

const signatureOf = (i: Issue): string => JSON.stringify([i.status, [...(i.labels ?? [])].sort(), i.metadata ?? {}]);

export class Reconciler {
  /** When each outstanding enqueue repair was first seen this session (R13). */
  private readonly repairSince = new Map<string, number>();
  private running: Promise<void> | undefined;
  private trailing = false;
  /** The merge-queue run in flight, beside the pass (bw-yjdk.2). */
  private queueRun: Promise<void> | undefined;
  private afterQueue = false;
  /** The landed-ref memo of the pass in progress (bw-ygrr); replaced at the start of every `check()`. */
  private landedPass: LandedPass = {};
  private passed = false;
  private scheduled = false;
  private pollHandle: unknown;
  private readonly notLiveSince = new Map<string, number>();
  private readonly lastProposal = new Map<string, string>();
  private readonly backoff = new Map<string, Backoff>();
  private offered = new Map<string, string>();
  private readonly lastOutcome = new Map<string, string>();

  constructor(
    private readonly ports: ReconcilerPorts,
    private readonly timers: ReconcilerTimers = defaultTimers,
  ) {}

  start(ms: number): void {
    if (this.pollHandle === undefined) {
      this.pollHandle = this.timers.setInterval(() => {
        this.scheduled = false; // this pass reads whatever changed since the last one
        void this.check();
      }, ms);
    }
  }

  /**
   * A store change calls this instead of `check()` (bw-mjzh.5, docs/design/main-authority.md 4.7): the change is read
   * by the next poll's pass, which the 60 s poll starts, never by a pass of its own. Any number of calls between two
   * polls coalesce into that one pass. Returns whether a pass was already scheduled.
   */
  schedule(): boolean {
    const was = this.scheduled;
    this.scheduled = true;
    return was;
  }

  /** Whether a store change is waiting for the next poll's pass. */
  isScheduled(): boolean {
    return this.scheduled;
  }

  stop(): void {
    if (this.pollHandle !== undefined) {
      this.timers.clearInterval(this.pollHandle);
      this.pollHandle = undefined;
    }
  }

  /** The beads the reconciler found a reason to offer a human but will not apply: id to reason. A fresh copy. */
  offers(): ReadonlyMap<string, string> {
    return new Map(this.offered);
  }

  /** Runs a pass, or queues one trailing pass behind the one running. Resolves when the pass (and its trailing one) is done. */
  check(): Promise<void> {
    if (this.running) {
      this.trailing = true;
      return this.running;
    }
    const run = (async () => {
      try {
        do {
          this.trailing = false;
          try {
            await this.pass();
          } catch (err) {
            // check() is fired with `void`: an exception escaping here would vanish and leave the output channel silent
            this.ports.log(`reconcile: pass failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        } while (this.trailing);
      } finally {
        this.running = undefined;
      }
    })();
    this.running = run;
    // Resolves when the queue run this pass started (and the pass after it) is done too, but `running` does not wait for
    // it: a check() while the queue runs gets its own pass.
    return run.then(() => this.queueRun);
  }

  private async pass(): Promise<void> {
    let issues: readonly Issue[];
    try {
      issues = await this.ports.list();
    } catch (err) {
      this.ports.log(`reconcile: could not read the bead store: ${(err as Error).message}`);
      return;
    }
    if (!this.passed) {
      this.passed = true;
      this.ports.log(`reconcile: first pass over ${issues.length} beads`);
    }
    // bw-yjdk.2: the queue runs beside the pass, never in front of it. A queue run can take minutes; awaiting it here
    // held every other rule (session-waiting, lost-session, verify) until it finished. While it runs, a bead it is
    // working on (`dispatch-merging`) is left alone by this pass, and a pass that follows the queue's run does not
    // start another one (that would loop on a bead whose outcome is an error).
    if (this.afterQueue) {
      this.afterQueue = false;
    } else {
      this.startQueue(issues);
    }
    const now = this.ports.now();
    const live = this.ports.live(issues);
    const status = this.ports.sessionStatus?.(issues);
    this.landedPass = {}; // bw-ygrr: one landed-ref resolution for this pass, its per-bead re-reads in apply() included
    const cleanup = await this.cleanupFactsFor(issues);
    const unlabeledCleanup = await this.unlabeledCleanupFactsFor(issues);
    const mainSha = await this.mainShaIfNeeded(issues);
    const present = new Set(issues.map((i) => i.id));
    // lastProposal is not pruned (bw-apqe): it only dedupes the log, and a bead missing from one read and back in
    // the next has not changed its proposal, so dropping it would log every such bead again.
    for (const map of [this.notLiveSince, this.backoff] as Map<string, unknown>[]) {
      for (const id of [...map.keys()]) {
        if (!present.has(id)) {
          map.delete(id);
        }
      }
    }

    // First sighting of every running bead as not live, and of every bead owed a verify (bw-eptd.6: a fresh handoff or
    // an unfinished verify, live or not), is recorded before anything is evaluated, so activation counts as one.
    for (const i of issues) {
      const labels = i.labels ?? [];
      const held = labels.includes(LABEL_RUNNING) || labels.includes(LABEL_RETRYING);
      if (i.status !== 'closed' && ((held && !live.has(i.id)) || verifyOwed(i))) {
        if (!this.notLiveSince.has(i.id)) {
          this.notLiveSince.set(i.id, now);
        }
      } else {
        this.notLiveSince.delete(i.id);
      }
    }

    const offers = new Map<string, string>();
    for (const issue of issues) {
      if (this.queueHolds(issue)) {
        continue;
      }
      const proposal = this.propose(issue, live, now, cleanup.get(issue.id), mainSha, unlabeledCleanup.get(issue.id), status);
      this.report(issue.id, proposal);
      if (proposal.mode === 'offer') {
        offers.set(issue.id, proposal.reason);
      }
      if (proposal.mode === 'auto') {
        await this.apply(issue, proposal, issues);
      }
    }
    this.setOffers(offers);
    await this.returnReverts(issues);
    await this.repairEnqueues(issues);
  }

  /**
   * R13 (bw-pbhb): what an interrupted epic enqueue, or the old multi-write enqueue, left behind (`enqueueRepairs`). A
   * repair is applied once it has been seen for the grace, so a write still landing is not raced; it is re-derived from a
   * fresh read before the write, and a failure is logged and tried again on the next pass (every step is idempotent).
   */
  private async repairEnqueues(issues: readonly Issue[]): Promise<void> {
    if (!this.ports.repairEnqueue) {
      return;
    }
    const now = this.ports.now();
    const found = enqueueRepairs(issues, now);
    const keys = new Set(found.map(repairKey));
    for (const k of [...this.repairSince.keys()]) {
      if (!keys.has(k)) {
        this.repairSince.delete(k);
      }
    }
    for (const r of found) {
      const key = repairKey(r);
      const since = this.repairSince.get(key) ?? now;
      this.repairSince.set(key, since);
      if (now - since < this.ports.graceMs()) {
        continue;
      }
      try {
        const again = enqueueRepairs(await this.ports.list(), now).find((x) => repairKey(x) === key);
        if (!again) {
          continue;
        }
        await this.ports.repairEnqueue(again);
        const ids = again.kind === 'finish-enqueue' ? again.ids : [again.id];
        this.ports.log(`${ids.join(', ')}: ${again.kind === 'finish-enqueue' ? 'queued, finishing an epic enqueue a restart cut short' : 'leftover dispatch_wait_reason cleared (open, no dispatch label)'}`);
        for (const id of ids) {
          await this.ports.events?.record(id, { kind: 'reconcile', rule: again.kind });
        }
        this.repairSince.delete(key);
      } catch (err) {
        this.ports.log(`enqueue repair ${key}: ${(err as Error).message}`);
      }
    }
  }

  /**
   * R12 (bw-zwmx.4): a merged revert bead returns its culprit to its agent and closes the red-main bead. Cross-bead, so
   * it is not a `reconcileBead` proposal; it re-reads the revert bead's facts from the store before writing, and a failed
   * write is logged and tried again on the next pass (every step is idempotent on re-read).
   */
  private async returnReverts(issues: readonly Issue[]): Promise<void> {
    await this.markHumanReverts(issues);
    if (!this.ports.returnReverted) {
      return;
    }
    for (const r of revertReturns(issues)) {
      try {
        const fresh = await this.ports.list();
        const again = revertReturns(fresh).find((x) => x.revertId === r.revertId);
        if (!again) {
          continue;
        }
        this.ports.log(`${again.culpritId}: returning to its agent after ${again.revertId}'s revert`);
        await this.ports.returnReverted(again, fresh.find((i) => i.id === again.culpritId));
        this.ports.log(`${again.culpritId}: returned to its agent`);
        await this.ports.events?.record(again.culpritId, { kind: 'reconcile', rule: 'return-reverted' });
      } catch (err) {
        this.ports.log(`${r.revertId}: could not return ${r.culpritId} to its agent: ${(err as Error).message}`);
      }
    }
  }

  /** R12b (bw-jktu): a merged revert bead the human asked for makes the reopened bead's `reverted_by` durable; re-read before writing, retried next pass on failure. */
  private async markHumanReverts(issues: readonly Issue[]): Promise<void> {
    if (!this.ports.markRevertLanded) {
      return;
    }
    for (const r of humanRevertReturns(issues)) {
      try {
        const again = humanRevertReturns(await this.ports.list()).find((x) => x.originalId === r.originalId && x.revertId === r.revertId);
        if (!again) {
          continue;
        }
        await this.ports.markRevertLanded(again);
        this.ports.log(`${again.originalId}: ${again.revertId} landed; ready to be redone`);
        await this.ports.events?.record(again.originalId, { kind: 'reconcile', rule: 'return-reverted' });
      } catch (err) {
        this.ports.log(`${r.originalId}: could not record ${r.revertId} landing: ${(err as Error).message}`);
      }
    }
  }

  /** Origin main's current sha (bw-eptd.9), fetched only when a `dispatch-parked` bead is actually present
   * this pass -- otherwise every tick would fetch for nothing. A fetch failure is logged and read as absent,
   * same as `cleanupFactsFor`'s per-bead failures: a parked bead just stays parked until it succeeds. */
  private async mainShaIfNeeded(issues: readonly Issue[]): Promise<string | undefined> {
    if (!this.ports.mainSha || !issues.some((i) => i.status !== 'closed' && (i.labels ?? []).includes(LABEL_PARKED))) {
      return undefined;
    }
    try {
      return await this.ports.mainSha();
    } catch (err) {
      this.ports.log(`reconcile: could not read main's sha: ${(err as Error).message}`);
      return undefined;
    }
  }

  /**
   * Hand the snapshot to the merge queue when a bead is `dispatch-merging` (bw-rzuv.4): a pass that threw keeps the
   * label and nothing else retries it between snapshot changes. The queue serialises itself and recovers from
   * `merged_commit`. Each outcome is logged once per change. Returns the snapshot to evaluate (re-read if the queue acted).
   */
  private startQueue(issues: readonly Issue[]): void {
    if (this.queueRun || !this.ports.queue || !issues.some((i) => i.status !== 'closed' && (i.labels ?? []).includes(LABEL_MERGING))) {
      if (!this.queueRun && !issues.some((i) => i.status !== 'closed' && (i.labels ?? []).includes(LABEL_MERGING))) {
        this.lastOutcome.clear();
      }
      return;
    }
    const run: Promise<void> = this.runQueue(issues)
      .then(async (acted) => {
        this.queueRun = undefined;
        if (acted) {
          // what the queue left (closed + cleanup-pending, a new label) is reconciled now, from a fresh read
          this.afterQueue = true;
          await this.check();
        }
      })
      .catch((err) => {
        this.queueRun = undefined;
        this.ports.log(`reconcile: after the merge queue: ${err instanceof Error ? err.message : String(err)}`);
      });
    this.queueRun = run;
  }

  /** A bead the merge queue is working on right now: no rule acts on it until the queue's run is over. */
  private queueHolds(issue: Pick<Issue, 'status' | 'labels'>): boolean {
    return this.queueRun !== undefined && issue.status !== 'closed' && (issue.labels ?? []).includes(LABEL_MERGING);
  }

  /** Resolves true when the queue acted on a bead (the store changed). */
  private async runQueue(issues: readonly Issue[]): Promise<boolean> {
    const queue = this.ports.queue as ReconcileQueue;
    let outcomes: QueueOutcome[];
    try {
      outcomes = await queue.process(issues);
    } catch (err) {
      this.ports.log(`reconcile: merge queue pass failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
    const seen = new Map<string, string>();
    for (const o of outcomes) {
      const key = JSON.stringify(o);
      seen.set(o.id, key);
      if (this.lastOutcome.get(o.id) !== key) {
        this.ports.log(`${o.id}: merge queue: ${o.kind}${'message' in o ? ` - ${o.message}` : 'reason' in o ? ` - ${o.reason}` : ''}`);
      }
    }
    this.lastOutcome.clear();
    for (const [id, key] of seen) {
      this.lastOutcome.set(id, key);
    }
    return outcomes.length > 0;
  }

  /** Git facts for each closed `dispatch-cleanup-pending` bead; a bead whose facts cannot be read is left out (the rule skips it). */
  private async cleanupFactsFor(issues: readonly Issue[]): Promise<Map<string, { mergedOnMain: boolean; worktreeDirty: boolean }>> {
    const out = new Map<string, { mergedOnMain: boolean; worktreeDirty: boolean }>();
    const queue = this.ports.queue;
    if (!queue) {
      return out;
    }
    for (const i of issues) {
      if (i.status === 'closed' && (i.labels ?? []).includes(LABEL_CLEANUP_PENDING)) {
        try {
          out.set(i.id, await queue.cleanupFacts(i, this.landedPass));
        } catch (err) {
          this.ports.log(`${i.id}: could not read cleanup facts: ${(err as Error).message}`);
        }
      }
    }
    return out;
  }

  /**
   * R3b facts (bw-ftbk): for each CLOSED bead that is NOT already `dispatch-cleanup-pending` but
   * recorded a workspace (`git_worktree_path` or `git_branch` metadata -- every bead the dispatch
   * system ever gave a worktree carries one of these forever, even long after a normal cleanup
   * already removed it), whether it still has a leftover worth marking. `queue.unlabeledCleanupFacts`
   * itself does the cheap, local existence pre-check first, so the common case (cleaned up ages ago)
   * costs one local git call, not a fetch -- a bead whose facts cannot be read is left out (the rule
   * then falls through to the ordinary `skip('none', 'closed')`, same as having no recorded
   * workspace at all).
   */
  private async unlabeledCleanupFactsFor(issues: readonly Issue[]): Promise<Map<string, { hasLeftover: boolean; commit?: string; worktreeDirty: boolean }>> {
    const out = new Map<string, { hasLeftover: boolean; commit?: string; worktreeDirty: boolean }>();
    const queue = this.ports.queue;
    if (!queue) {
      return out;
    }
    const landedPass = this.landedPass;
    const candidates = issues.filter((i) => {
      if (i.status !== 'closed' || (i.labels ?? []).includes(LABEL_CLEANUP_PENDING)) {
        return false;
      }
      const meta = i.metadata ?? {};
      return (typeof meta.git_worktree_path === 'string' && meta.git_worktree_path !== '') || (typeof meta.git_branch === 'string' && meta.git_branch !== '');
    });
    if (candidates.length === 0) {
      return out;
    }
    // bw-zfmf: one spawn for the whole pass, not one `rev-parse` per closed bead; unreadable falls back to per-bead.
    let branches: ReadonlySet<string> | undefined;
    try {
      // A single candidate (the act-time freshness re-check) is one `rev-parse`; listing would not save anything.
      branches = candidates.length > 1 ? await queue.localBeadBranches?.() : undefined;
    } catch (err) {
      this.ports.log(`could not list local bead branches: ${(err as Error).message}`);
    }
    for (const i of candidates) {
      try {
        out.set(i.id, await queue.unlabeledCleanupFacts(i, branches, landedPass));
      } catch (err) {
        this.ports.log(`${i.id}: could not read unlabeled cleanup facts: ${(err as Error).message}`);
      }
    }
    return out;
  }

  private setOffers(next: Map<string, string>): void {
    const same = next.size === this.offered.size && [...next.keys()].every((id) => this.offered.has(id));
    this.offered = next;
    if (!same) {
      this.ports.onOffersChanged?.();
    }
  }

  private propose(
    issue: Issue,
    live: ReadonlySet<string>,
    now: number,
    cleanup?: { mergedOnMain: boolean; worktreeDirty: boolean },
    mainSha?: string,
    unlabeledCleanup?: { hasLeftover: boolean; commit?: string; worktreeDirty: boolean },
    status?: { waiting: ReadonlySet<string>; working: ReadonlySet<string>; stopped?: ReadonlySet<string>; deadTurn?: ReadonlySet<string> },
  ): Proposal {
    // Only a merge-fix bead can be moved by R8b, so only then is the transcript read.
    const stopped = (status?.stopped?.has(issue.id) ?? false) && Number(issue.metadata?.merge_fix_count ?? 0) > 0;
    return reconcileBead(issue, {
      sessionStatus: status?.waiting.has(issue.id) ? 'waiting' : status?.working.has(issue.id) ? 'busy' : undefined,
      ...(stopped ? { sessionStopped: true, lastReply: this.lastReplyOf(issue) } : {}),
      ...(status?.deadTurn?.has(issue.id) ? { sessionDeadTurn: true } : {}),
      mergedOnMain: cleanup?.mergedOnMain,
      worktreeDirty: cleanup?.worktreeDirty,
      queueBusy: this.ports.queue?.busy() ?? false,
      live: live.has(issue.id),
      verifyInFlight: this.ports.isInFlight(issue.id),
      notLiveSinceMs: this.notLiveSince.get(issue.id),
      now,
      graceMs: this.ports.graceMs(),
      windowId: this.ports.windowId?.(),
      verifyStartMs: this.ports.verifyStartMs?.(),
      verifyClaim: verifyOwed(issue) ? this.ports.verifyClaim?.(issue.id) : undefined,
      mainSha,
      unlabeledHasLeftover: unlabeledCleanup?.hasLeftover,
      unlabeledCommit: unlabeledCleanup?.commit,
      unlabeledWorktreeDirty: unlabeledCleanup?.worktreeDirty,
    });
  }

  private lastReplyOf(issue: Issue): string | undefined {
    try {
      return this.ports.lastReply?.(issue);
    } catch {
      return undefined;
    }
  }

  /** One line per bead when its (kind, mode, reason) changes; a bead with nothing to propose is silent. */
  private report(id: string, p: Proposal): void {
    const key = p.kind === 'none' ? '' : `${p.kind} | ${p.mode} | ${p.reason}`;
    const before = this.lastProposal.get(id) ?? '';
    if (key === before) {
      return;
    }
    if (key === '') {
      this.lastProposal.delete(id);
      this.ports.log(`${id}: nothing proposed any more`);
    } else {
      this.lastProposal.set(id, key);
      this.ports.log(`${id}: ${key}`);
    }
  }

  private async apply(seen: Issue, proposal: Proposal, issues: readonly Issue[]): Promise<void> {
    const id = seen.id;
    const now = this.ports.now();
    const held = this.backoff.get(id);
    if (held && signatureOf(seen) !== held.signature) {
      this.backoff.delete(id); // the bead changed since the failure: try afresh
    } else if (held && now < held.nextAtMs) {
      return;
    }

    // The pass's snapshot may be stale: decide again on the bead as it is now, then write.
    let fresh: Issue;
    try {
      fresh = await this.ports.show(id);
    } catch (err) {
      this.fail(seen, `could not re-read: ${(err as Error).message}`);
      return;
    }
    const freshCleanup = (await this.cleanupFactsFor([fresh])).get(id);
    const freshUnlabeledCleanup = (await this.unlabeledCleanupFactsFor([fresh])).get(id);
    const freshMainSha = proposal.kind === 'un-park' ? await this.mainShaIfNeeded([fresh]) : undefined;
    if (this.queueHolds(fresh)) {
      this.ports.log(`${id}: ${proposal.kind} not applied: the merge queue is working on it`);
      return;
    }
    const freshIssues = issues.map((i) => (i.id === id ? fresh : i));
    const again = this.propose(fresh, this.ports.live(freshIssues), this.ports.now(), freshCleanup, freshMainSha, freshUnlabeledCleanup, this.ports.sessionStatus?.(freshIssues));
    if (again.mode !== 'auto' || again.kind !== proposal.kind) {
      this.ports.log(`${id}: ${proposal.kind} not applied: on re-read it is ${again.kind} | ${again.mode} | ${again.reason}`);
      return;
    }

    this.ports.log(`${id}: applying ${proposal.kind}`);
    try {
      if (proposal.kind === 'verify-handoff') {
        await this.ports.endSession(id);
        const after = await this.ports.show(id);
        if (verifyOwed(after)) {
          this.fail(after, 'the verify left it still owed one (verify did not run or did not finish)');
          return;
        }
      } else if (proposal.kind === 'retry-cleanup') {
        const queue = this.ports.queue;
        if (queue) {
          const timeoutMs = this.ports.retryCleanupTimeoutMs?.() ?? DEFAULT_RETRY_CLEANUP_TIMEOUT_MS;
          await withTimeout(queue.retryCleanup(id), timeoutMs, `${id}: retry-cleanup did not finish within ${Math.round(timeoutMs / 1000)}s`);
        }
      } else if (proposal.kind === 'mark-cleanup-pending') {
        await this.ports.queue?.markUnlabeledCleanupPending(id, this.landedPass);
      } else if (proposal.kind === 'un-park') {
        await this.ports.unpark?.(id);
      } else if (again.relabel) {
        if (!this.ports.relabel) {
          throw new Error('no relabel port');
        }
        await this.ports.relabel(id, again.relabel);
      } else {
        await this.ports.setStatus(id, 'in_progress');
      }
    } catch (err) {
      if (err instanceof CleanupTerminalError) {
        // bw-mjzh.5 (R9): no retry can change this, so it is recorded and left, not backed off and tried again.
        await this.endTerminal(fresh, err.message);
        return;
      }
      this.fail(fresh, (err as Error).message);
      return;
    }
    this.backoff.delete(id);
    this.ports.log(`${id}: ${proposal.kind} applied`);
    await this.ports.events?.record(id, { kind: 'reconcile', rule: proposal.kind });
    try {
      await this.ports.appendNotes(id, `Reconciler ${new Date(this.ports.now()).toISOString()}: ${proposal.kind} - ${proposal.reason}`);
    } catch (err) {
      this.ports.log(`${id}: applied, but the note was not written: ${(err as Error).message}`);
    }
  }

  private async endTerminal(issue: Issue, reason: string): Promise<void> {
    this.backoff.delete(issue.id);
    try {
      const mark = this.ports.queue?.markCleanupTerminal;
      if (!mark) {
        throw new Error('no markCleanupTerminal port');
      }
      await mark.call(this.ports.queue, issue.id, reason);
    } catch (err) {
      this.fail(issue, `cleanup is terminal (${reason}) but the reason was not written: ${(err as Error).message}`);
      return;
    }
    this.ports.log(`${issue.id}: cleanup ended, not retried: ${reason}`);
    await this.ports.events?.record(issue.id, { kind: 'reconcile', rule: 'retry-cleanup' });
  }

  private fail(issue: Issue, why: string): void {
    const failures = (this.backoff.get(issue.id)?.failures ?? 0) + 1;
    const delay = Math.min(BACKOFF_FIRST_MS * 2 ** (failures - 1), BACKOFF_MAX_MS);
    this.backoff.set(issue.id, { failures, nextAtMs: this.ports.now() + delay, signature: signatureOf(issue) });
    this.ports.log(`${issue.id}: apply failed (attempt ${failures}, next in ${Math.round(delay / 1000)}s): ${why}`);
  }
}
