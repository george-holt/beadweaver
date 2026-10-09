/**
 * The Reconciler (docs/design/conventions.md#reconcile-lite): the runner around `reconcileBead`. It reads
 * the bead store, tracks how long each running bead has been without a live session, and applies the
 * proposals marked `auto`. No `vscode` import: every effect is a port.
 *
 * One pass at a time with one trailing pass (the MergeWatch pattern, mergeWatcher.ts). Each apply re-reads
 * the bead first, because the pass's snapshot may be stale, and a failed apply backs off per bead.
 */

import { Issue } from '../backend/types';
import { LABEL_RETRYING, LABEL_RUNNING } from './conventions';
import { Proposal, reconcileBead } from './reconcile';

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

export interface ReconcilerPorts {
  list(): Promise<readonly Issue[]>;
  show(id: string): Promise<Issue>;
  /** The ids with a live session now (terminals plus Claude Code's session files). */
  live(issues: readonly Issue[]): ReadonlySet<string>;
  isInFlight(id: string): boolean;
  /** The session-end path: push, then verify. Resolves when it is done; failures are the caller's to surface. */
  endSession(id: string): Promise<void>;
  setStatus(id: string, status: string): Promise<void>;
  appendNotes(id: string, text: string): Promise<void>;
  log(line: string): void;
  now(): number;
  graceMs(): number;
  /** Called when the set of offered beads changes (`offers()`), so the cockpit re-derives (bw-rzuv.3). */
  onOffersChanged?(): void;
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

interface Backoff {
  failures: number;
  nextAtMs: number;
  /** The bead as it was when the apply failed: any change to labels or metadata resets the backoff. */
  signature: string;
}

const signatureOf = (i: Issue): string => JSON.stringify([i.status, [...(i.labels ?? [])].sort(), i.metadata ?? {}]);

export class Reconciler {
  private running: Promise<void> | undefined;
  private trailing = false;
  private passed = false;
  private pollHandle: unknown;
  private readonly notLiveSince = new Map<string, number>();
  private readonly lastProposal = new Map<string, string>();
  private readonly backoff = new Map<string, Backoff>();
  private offered = new Map<string, string>();

  constructor(
    private readonly ports: ReconcilerPorts,
    private readonly timers: ReconcilerTimers = defaultTimers,
  ) {}

  start(ms: number): void {
    if (this.pollHandle === undefined) {
      this.pollHandle = this.timers.setInterval(() => void this.check(), ms);
    }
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
    return run;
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
    const now = this.ports.now();
    const live = this.ports.live(issues);
    const present = new Set(issues.map((i) => i.id));
    for (const map of [this.notLiveSince, this.lastProposal, this.backoff] as Map<string, unknown>[]) {
      for (const id of [...map.keys()]) {
        if (!present.has(id)) {
          map.delete(id);
        }
      }
    }

    // First sighting of every running bead as not live is recorded before anything is evaluated, so activation counts as one.
    for (const i of issues) {
      const held = (i.labels ?? []).includes(LABEL_RUNNING) || (i.labels ?? []).includes(LABEL_RETRYING);
      if (i.status !== 'closed' && held && !live.has(i.id)) {
        if (!this.notLiveSince.has(i.id)) {
          this.notLiveSince.set(i.id, now);
        }
      } else {
        this.notLiveSince.delete(i.id);
      }
    }

    const offers = new Map<string, string>();
    for (const issue of issues) {
      const proposal = this.propose(issue, live, now);
      this.report(issue.id, proposal);
      if (proposal.mode === 'offer') {
        offers.set(issue.id, proposal.reason);
      }
      if (proposal.mode === 'auto') {
        await this.apply(issue, proposal, issues);
      }
    }
    this.setOffers(offers);
  }

  private setOffers(next: Map<string, string>): void {
    const same = next.size === this.offered.size && [...next.keys()].every((id) => this.offered.has(id));
    this.offered = next;
    if (!same) {
      this.ports.onOffersChanged?.();
    }
  }

  private propose(issue: Issue, live: ReadonlySet<string>, now: number): Proposal {
    return reconcileBead(issue, {
      live: live.has(issue.id),
      verifyInFlight: this.ports.isInFlight(issue.id),
      notLiveSinceMs: this.notLiveSince.get(issue.id),
      now,
      graceMs: this.ports.graceMs(),
    });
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
    const again = this.propose(fresh, this.ports.live(issues.map((i) => (i.id === id ? fresh : i))), this.ports.now());
    if (again.mode !== 'auto' || again.kind !== proposal.kind) {
      this.ports.log(`${id}: ${proposal.kind} not applied: on re-read it is ${again.kind} | ${again.mode} | ${again.reason}`);
      return;
    }

    this.ports.log(`${id}: applying ${proposal.kind}`);
    try {
      if (proposal.kind === 'verify-lost-session') {
        await this.ports.endSession(id);
        const after = await this.ports.show(id);
        if ((after.labels ?? []).includes(LABEL_RUNNING)) {
          this.fail(after, 'the session end left it dispatch-running (verify did not run or did not finish)');
          return;
        }
      } else {
        await this.ports.setStatus(id, 'in_progress');
      }
    } catch (err) {
      this.fail(fresh, (err as Error).message);
      return;
    }
    this.backoff.delete(id);
    this.ports.log(`${id}: ${proposal.kind} applied`);
    try {
      await this.ports.appendNotes(id, `Reconciler ${new Date(this.ports.now()).toISOString()}: ${proposal.kind} - ${proposal.reason}`);
    } catch (err) {
      this.ports.log(`${id}: applied, but the note was not written: ${(err as Error).message}`);
    }
  }

  private fail(issue: Issue, why: string): void {
    const failures = (this.backoff.get(issue.id)?.failures ?? 0) + 1;
    const delay = Math.min(BACKOFF_FIRST_MS * 2 ** (failures - 1), BACKOFF_MAX_MS);
    this.backoff.set(issue.id, { failures, nextAtMs: this.ports.now() + delay, signature: signatureOf(issue) });
    this.ports.log(`${issue.id}: apply failed (attempt ${failures}, next in ${Math.round(delay / 1000)}s): ${why}`);
  }
}
