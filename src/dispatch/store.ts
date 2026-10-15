/**
 * DispatchStore (docs/design/dispatch-views.md §9): the latest `DispatchModel` plus the UI state
 * every surface shares (the selected bead, the focused epic), behind one change event. Views read the model from
 * here and never derive it themselves, so the trees, QuickPicks and panels cannot disagree.
 * No `vscode` import: the source and the session list are ports.
 */

import { Issue } from '../backend/types';
import { PlanningModel, derivePlanning } from '../views/planningModel';
import { CapacityReading } from './capacity';
import { attributeSessions, ClaudeSession } from './claudeSessions';
import { DispatchModel, DispatchPrefs, deriveDispatch, startGraceLeftMs } from './model/dispatch';

export interface Unsubscribe {
  dispose(): void;
}

/** The shared snapshot (`SnapshotSource` satisfies it). */
export interface StoreSource {
  get(): Promise<readonly Issue[]>;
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

export class DispatchStore {
  /** Unset until the first successful read, and again while the last read has failed (see `error`). */
  model: DispatchModel | undefined;
  /** Derived from the same snapshot as `model`, in the same refresh; unset exactly when `model` is. */
  planning: PlanningModel | undefined;
  /** Why the last read failed; unset when it succeeded. */
  error: unknown;
  selectedBeadId: string | undefined;
  /** The epic the cockpit is focused on (Focus Epic…); unset shows every epic. */
  focusEpicId: string | undefined;

  /** Each epic's priority as first observed this session: Reset to suggested (bw-1wr.8) undoes picker moves back to this. */
  private readonly epicBaseline = new Map<string, number>();
  private readonly listeners: Array<() => void> = [];
  private readonly subscription: Unsubscribe;
  private seq = 0;
  private disposed = false;
  private graceTimer: Unsubscribe | undefined;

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
  ) {
    this.subscription = source.onDidChange(() => void this.refresh());
    sessions.onDidChange(() => void this.refresh());
    claude?.onDidChange(() => void this.refresh());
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
  async refresh(): Promise<void> {
    const seq = ++this.seq;
    let model: DispatchModel | undefined;
    let planning: PlanningModel | undefined;
    let error: unknown;
    let graceLeft = Infinity;
    try {
      const issues = await this.source.get();
      const files = attributeSessions(this.claude?.sessions() ?? [], issues);
      const liveSessions = new Set([...this.sessions.liveSessions(), ...files.live]);
      const snapshot = {
        issues,
        liveSessions,
        workingSessions: files.working,
        terminalSessions: new Set(this.sessions.terminalSessions?.() ?? []),
        sessionShown: files.shown,
        stalledIds: this.stalledIds(),
        reconcileOffers: this.reconcileOffers(),
        capacity: this.capacity(),
        now: this.now(),
      };
      model = deriveDispatch(snapshot, this.prefs());
      planning = derivePlanning(snapshot, model);
      graceLeft = Math.min(...issues.map((i) => startGraceLeftMs(i, liveSessions, snapshot.now)).filter((ms) => ms > 0));
    } catch (err) {
      error = err;
    }
    if (seq !== this.seq || this.disposed) {
      return;
    }
    this.model = model;
    this.planning = planning;
    this.error = error;
    // A bead inside its start grace shows in-session; re-derive when the window ends so a lost session surfaces (bw-aakp).
    this.graceTimer?.dispose();
    this.graceTimer = Number.isFinite(graceLeft) ? this.schedule(() => void this.refresh(), graceLeft + 1) : undefined;
    if (model) {
      for (const e of model.epics) {
        if (!this.epicBaseline.has(e.id)) {
          this.epicBaseline.set(e.id, e.priority);
        }
      }
    }
    this.fire();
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

  focusEpic(id: string | undefined): void {
    if (id !== this.focusEpicId) {
      this.focusEpicId = id;
      this.fire();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.graceTimer?.dispose();
    this.subscription.dispose();
    this.listeners.length = 0;
  }

  private fire(): void {
    [...this.listeners].forEach((l) => l());
  }
}
