/**
 * The one shared read of the bead store (docs/design/dispatch-views.md §13). Every surface (the
 * Issues tree and list, Inbox, Drafts, Queue, Graph, bead tabs, the stall monitor) pulls from a
 * `SnapshotSource` instead of spawning `bd` itself, so a change costs one read, not one per panel.
 *
 * The source sits behind `SnapshotReader`, so the read path (today: spawned `bd list --json`) can
 * be swapped without touching a consumer.
 */

import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { BackendError, Issue, IssueBackend } from '../backend/types';

/**
 * What the source reads through; `IssueBackend` already satisfies it. `listAndClosed`, when the reader
 * has it (`SnapshotFileReader`), also hands over the closed beads its `list()` leaves out, for Landed alone (bw-mmqk).
 */
export type SnapshotReader = Pick<IssueBackend, 'list' | 'ready'> & {
  listAndClosed?(): Promise<{ issues: Issue[]; closed: Issue[] }>;
  /** Where the last read came from (`SnapshotFileReader`): `'snapshot'` is a read of the JSONL, which touches nothing in `.beads`. */
  readonly lastSource?: string;
};

export interface SnapshotTiming {
  /** Wait this long after a file event before reading, so one bd write becomes one read. */
  debounceMs: number;
  /** File events this long after our own read are probably its footprint (bd read commands touch .beads internals): confirm them with one read after the window instead of reading at once. */
  quietMs: number;
}

/** The time source `SnapshotSource` schedules with; the real one unless a test injects a fake (bw-jztx.15). */
export interface SnapshotClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

/** How long after a quiet window the late check for a dropped event reads (bw-qkja): well inside the 5 s a row may lag. */
const LATE_CHECK_MS = 1000;

const realClock: SnapshotClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

type State = { ok: true; issues: Issue[]; closed: Issue[] } | { ok: false; error: unknown };

const digest = (value: string): string => crypto.createHash('sha1').update(value).digest('hex');

export class SnapshotSource implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  /** Fires only when a read's output differs from the one before it (or a read starts or stops failing). */
  readonly onDidChange = this.changed.event;

  private state: State | undefined;
  private stateHash: string | undefined;
  /** When the read that produced `state` began (wall clock, bw-gyke.3): `get()` after a write may still serve a read older than the write. */
  private stateReadStartedAt: number | undefined;
  /** Bumped on every change; a lazily read ready set is only valid for the version it was read at. */
  private version = 0;
  private ready: { version: number; promise: Promise<Issue[]> } | undefined;
  private inflight: Promise<void> | undefined;
  private trailing = false;
  /** Every request that set `trailing` for the next pass was a file event (no explicit refresh()): that pass is a confirming read. */
  private trailingByEvent = false;
  private quietUntil = 0;
  /** The next read was scheduled by an event that landed inside a quiet window (set when scheduled, consumed by the read). */
  private confirmingNext = false;
  /** The last read was such a confirmation and found nothing new: its own footprint must not schedule another. */
  private confirmedNothing = false;
  /** An event was dropped in a quiet window and its one late check is scheduled or has run (bw-qkja). */
  private lateCheckArmed = false;
  private pending: unknown;
  private poll: unknown;
  private disposed = false;

  constructor(
    private readonly getReader: () => SnapshotReader | undefined,
    private readonly timing: SnapshotTiming = { debounceMs: 300, quietMs: 1500 },
    /** Time source; tests inject a fake one (bw-jztx.15). Defaults to the real clock. */
    private readonly clock: SnapshotClock = realClock,
  ) {}

  /** Whether there is anything to read (a folder is open). */
  available(): boolean {
    return this.getReader() !== undefined;
  }

  /** When the read behind the current snapshot began (ms, wall clock); undefined before the first read. */
  readStartedAt(): number | undefined {
    return this.stateReadStartedAt;
  }

  /** The beads of the snapshot already read, without reading: empty before the first read or after a failed one. */
  current(): readonly Issue[] {
    return this.state?.ok ? this.state.issues : [];
  }

  /** The latest snapshot's beads; the first pull reads, later pulls are free. Rejects with the last read's error. */
  async get(): Promise<Issue[]> {
    if (!this.state) {
      await this.firstState();
    }
    // firstState() can return with no state if the read it joined was cut short by invalidate(): read again rather than dereference undefined (bw-qgee).
    if (!this.state) {
      await this.refresh();
    }
    const state = this.state;
    if (!state) {
      throw new BackendError('command-failed','The bead store could not be read');
    }
    if (!state.ok) {
      throw state.error;
    }
    return state.issues;
  }

  /**
   * The closed beads the same read's `get()` leaves out (bw-mmqk), for the landed model only: empty when the reader
   * has no `listAndClosed`, or when `get()` came from `bd list --all` and already carries them.
   */
  async getClosed(): Promise<Issue[]> {
    await this.get();
    return this.state?.ok ? this.state.closed : [];
  }

  /**
   * Every bead the latest read saw, open and closed, whichever path served it (bw-apqe): for the reconciler, whose
   * closed-bead rules (R3, R3b) would otherwise run only on `bd list --all` fallback reads. `get()` stays open beads
   * on the file path (bw-mmqk).
   */
  async getAll(): Promise<Issue[]> {
    return [...(await this.get()), ...(await this.getClosed())];
  }

  /**
   * Resolves once a read has landed, not once the read loop has drained: a bd read touches `.beads`, and the watcher's
   * event during the next read keeps the loop going, so waiting for `inflight` to finish may never return (bw-rzuv.1).
   * Joins a read under way; refresh() would queue another.
   */
  private firstState(): Promise<void> {
    return new Promise((resolve) => {
      const landed = this.changed.event(() => {
        // notify() fires `changed` with no read behind it (the stall monitor and others do at activation): that is a
        // redraw, not the first snapshot, so only an event with a state behind it counts as a read having landed (bw-qgee).
        if (this.state === undefined) {
          return;
        }
        landed.dispose();
        resolve();
      });
      const done = () => {
        landed.dispose();
        resolve();
      };
      (this.inflight ?? this.refresh()).then(done, done);
    });
  }

  /** `bd ready` for the current snapshot, read once on first ask and kept until the snapshot changes. */
  async getReady(): Promise<Issue[]> {
    await this.get();
    if (this.ready?.version !== this.version) {
      const reader = this.getReader();
      if (!reader) {
        throw new BackendError('no-workspace', 'No folder is open');
      }
      const version = this.version;
      const promise = reader.ready();
      this.ready = { version, promise };
      promise.catch(() => {
        if (this.ready?.promise === promise) {
          this.ready = undefined; // a failed read is not kept: the next ask retries
        }
      });
    }
    return this.ready!.promise;
  }

  /**
   * Read now. A call during a read joins it and schedules exactly one trailing read after it, so
   * a burst never queues more than one extra read; resolves once the state reflects the burst.
   */
  refresh(): Promise<void> {
    if (this.inflight) {
      this.trailing = true;
      this.trailingByEvent = false;
      return this.inflight;
    }
    const run = (async () => {
      try {
        do {
          if (this.trailing && this.trailingByEvent) {
            this.confirmingNext = true;
          }
          this.trailing = false;
          this.trailingByEvent = false;
          await this.readOnce();
          // Events during a confirming read that found nothing new are its own footprint (bw-qrwj).
          if (this.confirmedNothing && this.trailingByEvent) {
            this.trailing = false;
          }
        } while (this.trailing && !this.disposed);
      } finally {
        this.inflight = undefined;
      }
    })();
    this.inflight = run;
    return run;
  }

  /** Something derived from the beads changed (the stalled set), not the beads: redraw from the cached snapshot, no read. */
  notify(): void {
    if (!this.disposed) {
      this.changed.fire();
    }
  }

  /** Forget the snapshot (a different folder, say) and read again; the result always counts as a change. */
  invalidate(): Promise<void> {
    this.state = undefined;
    this.stateHash = undefined;
    return this.refresh();
  }

  /**
   * A `.beads` file changed. Never dropped: during a read it becomes the one trailing read; inside
   * the quiet window after a read it becomes one confirming read when the window ends. The one
   * exception breaks the loop a spawned read would otherwise start: events inside the window after
   * a confirming read that found nothing new are that read's own footprint.
   */
  requestRefresh(): void {
    if (this.inflight) {
      if (!this.trailing) {
        this.trailingByEvent = true;
      }
      this.trailing = true;
      return;
    }
    const quiet = this.clock.now() < this.quietUntil;
    if (quiet && this.confirmedNothing) {
      // Dropped, because it is probably the confirming read's own footprint. But a real write landing here is dropped too
      // and would wait for the 60 s safety poll (a merged bead's Done row kept "Closed now", bw-qkja): one late check.
      this.armLateCheck();
      return;
    }
    this.lateCheckArmed = false;
    this.clock.clearTimeout(this.pending);
    this.confirmingNext = quiet;
    this.pending = this.clock.setTimeout(
      () => {
        this.pending = undefined;
        void this.refresh();
      },
      Math.max(this.timing.debounceMs, this.quietUntil - this.clock.now()),
    );
  }

  /**
   * One read, LATE_CHECK_MS after the quiet window, for events dropped inside it (bw-qkja). It is a confirming read: if it
   * finds nothing new its own footprint is dropped without arming another (`lateCheckArmed` stays set until a read changes
   * something or an event arrives outside a quiet window), so an idle workspace reads once, not in a loop (bw-qrwj).
   */
  private armLateCheck(): void {
    if (this.lateCheckArmed || this.disposed || this.pending !== undefined) {
      return; // a read is already coming, or this window's check is: nothing more to arm
    }
    this.lateCheckArmed = true;
    this.pending = this.clock.setTimeout(() => {
      this.pending = undefined;
      this.confirmingNext = true;
      void this.refresh();
    }, Math.max(0, this.quietUntil - this.clock.now()) + LATE_CHECK_MS);
  }

  /** A slow re-read for changes the file watcher missed; also keeps the stall monitor's view fresh. */
  startSafetyPoll(ms: number): void {
    if (this.poll === undefined) {
      this.poll = this.clock.setInterval(() => void this.refresh(), ms);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clock.clearTimeout(this.pending);
    this.clock.clearInterval(this.poll);
    this.poll = undefined;
    this.changed.dispose();
  }

  private closedMemo: { closed: readonly Issue[]; parts: Array<[string, string]> } | undefined;
  /** Each closed bead's id and JSON, made once per closed array (the same array while the export file is the same). */
  private closedParts(closed: Issue[]): Array<[string, string]> {
    if (this.closedMemo?.closed !== closed) {
      this.closedMemo = { closed, parts: closed.map((i): [string, string] => [i.id, JSON.stringify(i)]) };
    }
    return this.closedMemo.parts;
  }

  private async readOnce(): Promise<void> {
    const confirming = this.confirmingNext;
    this.confirmingNext = false;
    const startedAt = Date.now();
    let next: State;
    let nextHash: string;
    let reader: SnapshotReader | undefined;
    try {
      reader = this.getReader();
      if (!reader) {
        throw new BackendError('no-workspace', 'No folder is open');
      }
      const { issues, closed } = reader.listAndClosed ? await reader.listAndClosed() : { issues: await reader.list(), closed: [] };
      next = { ok: true, issues, closed };
      // Over open and closed together, by id: the file path splits them and `bd list --all` does not, and the same
      // beads read through either must not look like a change (a flip between the two re-ran every refresh).
      // The closed array is the same object while the export file is (SnapshotFileReader), so its digest is made once, not per read (bw-szyr.3).
      // Still one hash over both by id (see above): only the closed beads' JSON is kept between reads.
      const parts = [...issues.map((i): [string, string] => [i.id, JSON.stringify(i)]), ...this.closedParts(closed)].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      nextHash = 'ok:' + digest('[' + parts.map((p) => p[1]).join(',') + ']');
    } catch (err) {
      next = { ok: false, error: err };
      nextHash = 'error:' + (err instanceof BackendError ? err.kind + ':' : '') + (err instanceof Error ? err.message : String(err));
    } finally {
      this.quietUntil = this.clock.now() + this.timing.quietMs;
    }
    // A read of the export file leaves no footprint in `.beads`, so an event after it is another process's write, never this read's own: it must not be dropped (bw-vxgp).
    const leftFootprint = reader?.lastSource !== 'snapshot';
    this.confirmedNothing = confirming && nextHash === this.stateHash && leftFootprint;
    if (nextHash === this.stateHash) {
      // Same content, later read: a read that began after the write confirms what it holds, so the stamp moves up.
      this.stateReadStartedAt = startedAt;
      return;
    }
    this.stateReadStartedAt = startedAt;
    this.lateCheckArmed = false; // something changed: a later dropped event may need its own check
    this.state = next;
    this.stateHash = nextHash;
    this.version++;
    if (!this.disposed) {
      this.changed.fire();
    }
  }
}

/**
 * What every consumer is handed in place of the real backend: reads come from the snapshot and a
 * write refreshes it before resolving, so a view re-rendering after its own write sees the write.
 * `show` of a bead the snapshot lacks (closed beads are not in `bd list`) asks the real backend.
 */
export function snapshotBackend(source: SnapshotSource, real: IssueBackend | undefined): IssueBackend | undefined {
  if (!real) {
    return undefined;
  }
  const then = async <T>(write: Promise<T>): Promise<T> => {
    const result = await write;
    await source.refresh();
    return result;
  };
  return {
    list: () => source.get(),
    ready: () => source.getReady(),
    show: async (id) => (await source.get()).find((i) => i.id === id) ?? real.show(id),
    create: (input) => then(real.create(input)),
    addLabel: (id, label) => then(real.addLabel(id, label)),
    removeLabel: (id, label) => then(real.removeLabel(id, label)),
    relabel: (id, add, remove) => then(real.relabel(id, add, remove)),
    setMetadata: (id, key, value) => then(real.setMetadata(id, key, value)),
    update: (id, changes) => then(real.update(id, changes)),
    unsetMetadata: (id, key) => then(real.unsetMetadata(id, key)),
    setStatus: (id, status) => then(real.setStatus(id, status)),
    defer: (id, until) => then(real.defer(id, until)),
    undefer: (id) => then(real.undefer(id)),
    reopen: (id) => then(real.reopen(id)),
    setPriority: (id, priority) => then(real.setPriority(id, priority)),
    setIssueType: (id, issueType) => then(real.setIssueType(id, issueType)),
    setAssignee: (id, assignee) => then(real.setAssignee(id, assignee)),
    setParent: (id, parent) => then(real.setParent(id, parent)),
    addDependency: (id, dependsOnId, type) => then(real.addDependency(id, dependsOnId, type)),
    removeDependency: (id, dependsOnId) => then(real.removeDependency(id, dependsOnId)),
    appendNotes: (id, text) => then(real.appendNotes(id, text)),
    updateText: (id, field, value) => then(real.updateText(id, field, value)),
    close: (id, reason) => then(real.close(id, reason)),
    // A comment is not in the issue list the snapshot caches, so there is nothing to refresh (and an event must not delay its action).
    addComment: (id, text) => real.addComment(id, text),
    comments: (id) => real.comments(id),
    storeCommentsByBead: () => real.storeCommentsByBead(),
    dependents: (id) => real.dependents(id),
    delete: (id) => then(real.delete(id)),
  };
}
