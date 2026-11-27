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

export type PendingActionKind = 'sling' | 'merge' | 'verify' | 'retry' | 'sort';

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
}

/** The word shown on a pending row (the Active Beads/All Issues table's own state words, reused so "Merging"
 * and "Verifying" read the same mid-action as they do once the state itself says so). */
export const PENDING_WORD: Record<PendingActionKind, string> = {
  sling: 'Starting',
  merge: 'Merging',
  verify: 'Verifying',
  retry: 'Retrying',
  sort: 'Sorting',
};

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
};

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
  private readonly failures = new Map<string, string>();
  private readonly listeners = new Set<() => void>();

  /** `events`: where a request and its result are journaled (never the bead). Unset, nothing is written. */
  constructor(private readonly events?: EventSink) {}

  /** Restores actions a reload interrupted, from `pendingFromJournal`, without writing a second request line. */
  restore(open: readonly { id: string; action: PendingActionKind; at: string }[]): void {
    let changed = false;
    for (const { id, action, at } of open) {
      if (!this.entries.has(id)) {
        this.entries.set(id, { action, startedAt: Date.parse(at) || Date.now() });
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
    this.entries.set(id, { action, startedAt: Date.now() });
    this.failures.delete(id);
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
    this.entries.set(id, { ...entry, phase });
    this.fire();
  }

  /** A sort that succeeded: its own command clears the mark once the new order is read back (see `resolveAgainst`). */
  finish(id: string): void {
    if (this.entries.delete(id)) {
      this.fire();
    }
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
    return this.failures.get(id);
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
    this.failures.set(id, message);
    const reason = boundReason(message);
    this.journal(id, { kind: 'result', action: entry.action, ok: false, ...(reason ? { reason } : {}) });
    this.fire();
  }

  /**
   * AC4: resolves every pending mark whose bead a freshly read model no longer shows in its own action's
   * "from" state (or does not list at all) -- the observed state change that is the only thing allowed to
   * clear a success. Also drops an inline failure for a bead the model no longer lists. Called once per
   * model refresh (`extension.ts`), not by commands themselves.
   */
  resolveAgainst(stateOf: (id: string) => string | undefined): void {
    let changed = false;
    for (const [id, entry] of this.entries) {
      if (entry.action === 'sort') {
        continue; // a list-wide mark with no bead behind it: a refresh mid-sort must not clear it
      }
      const state = stateOf(id);
      if (state === undefined || !PENDING_FROM_STATES[entry.action].includes(state)) {
        this.entries.delete(id);
        this.journal(id, { kind: 'result', action: entry.action, ok: true });
        changed = true;
      }
    }
    for (const id of this.failures.keys()) {
      if (stateOf(id) === undefined && !id.startsWith('sort:')) {
        this.failures.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.fire();
    }
  }
}
