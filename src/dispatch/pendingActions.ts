/**
 * Pending actions (bw-tjvp): the host-side registry of in-flight state-changing actions, shared by every
 * command, tree and webview so a bead's row is acknowledged at once wherever it is drawn, generalizing
 * bw-xuhh's sling-only in-flight `Set` (`src/views/dispatchCommands.ts`) into one map keyed by bead id, each
 * entry naming which action is running and (once known) its phase. Never written to the store
 * (docs/design/dispatch-views.md "Pending actions"). A pending Start moves the bead to Working on every view
 * at once (bw-gyke.1): `DispatchStore.attachPending` derives the model as if the bead were already running,
 * and a view reads this registry only for the word ("Starting…").
 */

import { boundReason } from './events';
import type { BeadEvent, EventSink, StoredEvent } from './events';

export type PendingActionKind = 'sling' | 'merge' | 'verify' | 'retry' | 'sort' | 'close' | 'setAside' | 'release' | 'relaunch' | 'retryCleanup' | 'deleteBranch';

/**
 * The registry key of a Sort by score (bw-gyke.2): it acts on a list, not one bead, so its mark is keyed by the
 * scope it sorts -- `sort:epics` for the epics themselves, `sort:<epic id>` for one epic's beads. A bead id never
 * starts with `sort:`, so the two key spaces cannot meet.
 */
export const sortScopeKey = (scope?: string): string => `sort:${scope ?? 'epics'}`;

export interface PendingActionEntry {
  readonly action: PendingActionKind;
  readonly startedAt: number;
  readonly phase?: string;
  /** When the action last reported (its start, or its latest phase): the clock `PENDING_LIMIT_MS` is measured from (bw-gyke.6). */
  readonly reportedAt?: number;
}

/**
 * How long a pending action may go without reporting (its start or a phase) before it is taken to have never
 * finished (bw-gyke.6). Not a measured p95: the latency log held no completed-duration distribution for these
 * kinds, only an outlier (a Start open for 2 hours, bw-qwwa). Each is set well above the slowest honest run of
 * that kind (sling: worktree creation and a dependency repair; merge and verify: a check run), so a limit only
 * fires on an action that has stopped, and a phase report restarts it.
 */
export const PENDING_LIMIT_MS: Record<PendingActionKind, number> = {
  sling: 3 * 60_000,
  merge: 10 * 60_000,
  verify: 15 * 60_000,
  retry: 3 * 60_000,
  sort: 2 * 60_000,
  // bw-gyke.10: each is one bd write or one git cleanup; a minute or two covers the slowest recorded (Close 6.9 s), a hung one still surfaces.
  close: 2 * 60_000,
  setAside: 2 * 60_000,
  release: 3 * 60_000, // may run a verify when the hold is released
  relaunch: 3 * 60_000,
  retryCleanup: 3 * 60_000,
  deleteBranch: 3 * 60_000,
};

/** An action that exceeded its limit: shown under Needs you, saying it did not finish. */
export interface TimedOutAction {
  readonly action: PendingActionKind;
  readonly message: string;
}

/** The word shown on a pending row (the Active Beads/All Issues table's own state words, reused so "Merging"
 * and "Verifying" read the same mid-action as they do once the state itself says so). */
export const PENDING_WORD: Record<PendingActionKind, string> = {
  sling: 'Starting',
  merge: 'Merging',
  verify: 'Verifying',
  retry: 'Running',
  sort: 'Sorting',
  close: 'Closing',
  setAside: 'Setting aside',
  release: 'Releasing',
  relaunch: 'Relaunching',
  retryCleanup: 'Cleaning up',
  deleteBranch: 'Deleting branch',
};

/** The one state `release` (Release hold) is pending from: `DispatchStore.observedState` answers it for that action only,
 * since a hold is an overlay on a bead's state, not a state of its own. */
export const HELD_STATE = 'held';

/** An `in-session` bead whose session stopped (bw-cymg), as `DispatchStore.observedState` names it for Set aside and
 * Relaunch: Relaunch leaves the bead `in-session`, so the state alone would never resolve its mark. */
export const STOPPED_STATE = 'stopped';

/** Every state a bead can be in while open: what Close is pending from (a closed bead is not listed, or only as `cleanup-pending`).
 * Spelled out here, not derived from `STATES`, because the webview bundle imports this module (`PENDING_FROM_STATES.sling`);
 * a test pins it to `STATES` (bw-gyke.10). */
export const OPEN_STATES: readonly string[] = [
  'in-session', 'session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'review', 'yours', 'outside', 'queued',
  'retrying', 'verifying', 'merging', 'pr-open', 'parked', 'deferred', 'waiting', 'gated', 'ready',
];

/** The dispatch state(s) an action is "pending from": once a freshly read model shows the bead's state is no
 * longer one of these (or does not list the bead at all), the action's own result is already visible and its
 * pending mark resolves (AC4) -- never a timer, never a guessed future group. */
export const PENDING_FROM_STATES: Record<PendingActionKind, readonly string[]> = {
  sling: ['ready', 'waiting'],
  merge: ['awaiting-merge'],
  verify: ['session-lost', 'retrying'],
  retry: ['failed'],
  // A sort has no bead state to watch: its command clears it (`finish`/`fail`), never a model refresh.
  sort: [],
  close: OPEN_STATES,
  // The states Set aside… is offered in (actionCatalogue.ts); the bead ends deferred or closed, neither of them these.
  setAside: ['session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'retrying', STOPPED_STATE],
  release: [HELD_STATE],
  relaunch: ['session-lost', STOPPED_STATE],
  retryCleanup: ['cleanup-pending'],
  deleteBranch: ['cleanup-pending'],
};

const FAILED_VERB: Record<PendingActionKind, string> = {
  sling: 'Start',
  merge: 'Merge',
  verify: 'Verify now',
  retry: 'Retry',
  sort: 'Sort',
  close: 'Close',
  setAside: 'Set aside',
  release: 'Release hold',
  relaunch: 'Relaunch',
  retryCleanup: 'Retry cleanup',
  deleteBranch: 'Delete origin branch',
};

/** "Start failed: <reason>", the line every surface shows for a bead whose action failed (bw-gyke.4). */
export function failureText(action: PendingActionKind, message: string): string {
  const reason = message.trim();
  return reason === '' ? `${FAILED_VERB[action]} failed` : `${FAILED_VERB[action]} failed: ${reason}`;
}

/**
 * Runs `act` under a pending mark (bw-gyke.10): starts `action` for `id`, and when `act` throws or answers `ok: false` clears
 * the mark with the reason (the row shows it inline). A success is left for `resolveAgainst`, as for every other action.
 * Returns `undefined` without running `act` when `id` already has an action in flight.
 */
export async function withPending<R extends { ok: boolean; message?: string }>(pending: PendingActions, id: string, action: PendingActionKind, act: () => Promise<R>): Promise<R | undefined> {
  if (!pending.start(id, action)) {
    return undefined;
  }
  try {
    const result = await act();
    if (!result.ok) {
      pending.fail(id, result.message ?? '');
    }
    return result;
  } catch (err) {
    pending.fail(id, err instanceof Error ? err.message : String(err));
    throw err;
  }
}

/** "Merging…", or "Merging… <phase>" once a phase is known. */
export function pendingLabel(entry: PendingActionEntry): string {
  const word = `${PENDING_WORD[entry.action]}…`;
  return entry.phase ? `${word} ${entry.phase}` : word;
}

/**
 * The pending actions a bead journal says are still open (bw-gyke.5): the newest `request`/`result` line decides, so
 * a journal that ends in a request is one action the window reload interrupted. `events` is one bead's, any order.
 */
export function pendingFromJournal(events: readonly StoredEvent[]): { action: PendingActionKind; at: string } | undefined {
  const lines = events.filter((e) => e.kind === 'request' || e.kind === 'result').sort((a, b) => a.at.localeCompare(b.at));
  const last = lines[lines.length - 1];
  if (last?.kind !== 'request' || !(last.action in PENDING_WORD)) {
    return undefined;
  }
  return { action: last.action as PendingActionKind, at: last.at };
}

export class PendingActions {
  private readonly entries = new Map<string, PendingActionEntry>();
  /** `state`: the bead-store state seen at the first refresh after the failure; a later change ends the failure. */
  private readonly failures = new Map<string, { action: PendingActionKind; message: string; state?: string }>();
  /** Ids whose action was started by a command in this window (`start`), as opposed to restored from the journal. */
  private readonly running = new Set<string>();
  private readonly timedOutMap = new Map<string, TimedOutAction>();
  private readonly listeners = new Set<() => void>();

  /** `events`: where a request and its result are journaled (never the bead). Unset, nothing is written.
   * `now` and `limits` are for the timeout (bw-gyke.6): a test injects a clock. */
  constructor(
    private readonly events?: EventSink,
    private readonly now: () => number = Date.now,
    private readonly limits: Record<PendingActionKind, number> = PENDING_LIMIT_MS,
  ) {}

  /** Restores actions a reload interrupted, from `pendingFromJournal`, without writing a second request line. */
  restore(open: readonly { id: string; action: PendingActionKind; at: string }[]): void {
    let changed = false;
    for (const { id, action, at } of open) {
      if (!this.entries.has(id)) {
        const startedAt = Date.parse(at) || this.now();
        this.entries.set(id, { action, startedAt, reportedAt: startedAt });
        changed = true;
      }
    }
    if (changed) {
      this.fire();
    }
  }

  private journal(id: string, event: BeadEvent): void {
    if (id.startsWith('sort:')) {
      return; // a list-wide sort mark is no bead's: it has no journal, and nothing to restore after a reload
    }
    void this.events?.record(id, event);
  }

  /** Every action that timed out and has not been superseded by a fresh attempt, with its id. */
  timedOut(): ReadonlyMap<string, TimedOutAction> {
    return this.timedOutMap;
  }

  /**
   * Ends every pending mark whose last report is older than its kind's limit (bw-gyke.6): the mark is dropped and
   * the bead is recorded as timed out, which the Needs you list shows as "did not finish". Called on a timer by
   * the extension; the clock is injected so a test needs no real wait.
   */
  expire(): void {
    const at = this.now();
    let changed = false;
    for (const [id, entry] of this.entries) {
      if (at - (entry.reportedAt ?? entry.startedAt) >= this.limits[entry.action]) {
        this.entries.delete(id);
        this.running.delete(id);
        const message = `${PENDING_WORD[entry.action]} did not finish: no report for ${Math.round(this.limits[entry.action] / 60_000)} minutes`;
        if (entry.action === 'sort') {
          // A list-wide mark has no bead to list under Needs you: it ends as the failure its own control shows.
          this.failures.set(id, { action: entry.action, message });
        } else {
          this.timedOutMap.set(id, { action: entry.action, message });
        }
        // Close the journaled request, or a reload would restore this mark as pending again (bw-gyke.5).
        this.journal(id, { kind: 'result', action: entry.action, ok: false, reason: boundReason(message) ?? message });
        changed = true;
      }
    }
    if (changed) {
      this.fire();
    }
  }

  onDidChange(fn: () => void): { dispose(): void } {
    this.listeners.add(fn);
    return { dispose: () => this.listeners.delete(fn) };
  }

  private fire(): void {
    for (const fn of this.listeners) {
      fn();
    }
  }

  /**
   * The instant a command fires, before any bd/git call (AC3). A bead already pending is left untouched and
   * `false` is returned -- the one enforcement point for AC5's dedup: every caller drops the repeat instead of
   * starting a second run. Clears any stale failure mark for `id`: a fresh attempt supersedes the last one's
   * reason.
   */
  start(id: string, action: PendingActionKind): boolean {
    if (this.entries.has(id)) {
      return false;
    }
    const at = this.now();
    this.entries.set(id, { action, startedAt: at, reportedAt: at });
    this.running.add(id);
    this.failures.delete(id);
    this.timedOutMap.delete(id);
    this.journal(id, { kind: 'request', action });
    this.fire();
    return true;
  }

  /** A phase report from the launcher (or another long-running action) while `id` is pending; ignored for an
   * id this registry does not (or no longer) consider pending. */
  setPhase(id: string, phase: string): void {
    const entry = this.entries.get(id);
    if (!entry) {
      return;
    }
    this.entries.set(id, { ...entry, phase, reportedAt: this.now() });
    this.fire();
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  get(id: string): PendingActionEntry | undefined {
    return this.entries.get(id);
  }

  /** The ids with an action of this kind in flight right now. */
  idsOf(action: PendingActionKind): string[] {
    return [...this.entries].filter(([, e]) => e.action === action).map(([id]) => id);
  }

  failureFor(id: string): string | undefined {
    return this.failures.get(id)?.message;
  }

  /**
   * What the last failed action on `id` was and why (bw-gyke.4): the model puts the bead under Needs you with this
   * until a new attempt or `dismiss`, and every surface reads the same text from the model.
   */
  failedAction(id: string): { action: PendingActionKind; message: string; text: string } | undefined {
    const f = this.failures.get(id);
    return f && { action: f.action, message: f.message, text: failureText(f.action, f.message) };
  }

  /** The ids with a failed action (of any kind) still on them. */
  failedIds(): string[] {
    return [...this.failures.keys()].filter((id) => !id.startsWith('sort:'));
  }

  /** The user sets the failure aside without retrying: the bead goes back to where the bead store has it. */
  dismiss(id: string): void {
    if (this.failures.delete(id)) {
      this.fire();
    }
  }

  /**
   * The user did not go ahead (bw-gyke.7): a mark started at the click, before the command knew whether it would have to ask
   * first, is dropped without a failure. The journal closes the request so a reload does not bring it back. A no-op for an id
   * that is not pending.
   */
  cancel(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) {
      return;
    }
    this.entries.delete(id);
    this.running.delete(id);
    this.journal(id, { kind: 'result', action: entry.action, ok: false, reason: 'not confirmed' });
    this.fire();
  }

  /** AC4/AC6: the action reported failure -- clears the pending mark right away (never waits for a model
   * refresh, since nothing changed) and records the reason for the row to show inline, alongside the
   * existing toast. A no-op for an id that was not pending (defence in depth: a stray call after the mark was
   * already dropped some other way). */
  fail(id: string, message: string): void {
    const entry = this.entries.get(id);
    if (!entry) {
      return;
    }
    this.entries.delete(id);
    this.running.delete(id);
    this.failures.set(id, { action: entry.action, message });
    const reason = boundReason(message);
    this.journal(id, { kind: 'result', action: entry.action, ok: false, ...(reason ? { reason } : {}) });
    this.fire();
  }

  /**
   * The run itself reported: ends a mark `resolveAgainst` leaves to its running command -- a Verify now (bw-gyke.9), or a
   * sort that succeeded, whose command clears it once the new order is read back (a `sort:` mark is never journaled).
   * A no-op for an id that is not pending, or whose mark `fail` already ended.
   */
  finish(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) {
      return;
    }
    this.entries.delete(id);
    this.running.delete(id);
    this.journal(id, { kind: 'result', action: entry.action, ok: true });
    this.fire();
  }

  /**
   * AC4: resolves every pending mark whose bead a freshly read model no longer shows in its own action's
   * "from" state (or does not list at all) -- the observed state change that is the only thing allowed to
   * clear a success. Also drops an inline failure for a bead the model no longer lists. Called once per
   * model refresh (`extension.ts`), not by commands themselves.
   */
  resolveAgainst(stateOf: (id: string, action?: PendingActionKind) => string | undefined): void {
    let changed = false;
    for (const [id, entry] of this.entries) {
      if (entry.action === 'sort') {
        continue; // a list-wide mark with no bead behind it: a refresh mid-sort must not clear it
      }
      // A Verify now this window is running ends on its own result (`finish`/`fail`), never on a state it is offered from:
      // the verb is offered on every bead, so no state list can say when it is done (bw-gyke.9). One a reload restored
      // has no command waiting, so it resolves by state like the rest.
      if (entry.action === 'verify' && this.running.has(id)) {
        continue;
      }
      const state = stateOf(id, entry.action);
      if (state === undefined || !PENDING_FROM_STATES[entry.action].includes(state)) {
        this.entries.delete(id);
        this.journal(id, { kind: 'result', action: entry.action, ok: true });
        changed = true;
      }
    }
    // A failure stays until a new attempt or a dismiss (bw-gyke.4), however many refreshes pass; it goes early only
    // when the bead store itself moved the bead on from where the action started (or no longer lists it). A list-wide
    // sort failure has no bead behind it and stays until its own control clears it.
    for (const [id, f] of this.failures) {
      if (id.startsWith('sort:')) {
        continue;
      }
      const state = stateOf(id);
      if (state === undefined || (f.state !== undefined && f.state !== state)) {
        this.failures.delete(id);
        changed = true;
      } else if (f.state === undefined) {
        f.state = state;
      }
    }
    // A "did not finish" row goes when its bead is gone, or has left the states the action was pending from (bw-wmuy).
    for (const [id, timedOut] of this.timedOutMap) {
      const state = stateOf(id, timedOut.action);
      if (state === undefined || !PENDING_FROM_STATES[timedOut.action].includes(state)) {
        this.timedOutMap.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.fire();
    }
  }
}
