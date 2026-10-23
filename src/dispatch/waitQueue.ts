/**
 * The wait queue (docs/design/conventions.md#lifecycle, bw-hjrn.3): the only thing that starts a
 * `dispatch-queued` bead. Checked on every snapshot change, the same pattern as the merge queue
 * (mergeQueue.ts): a call while a pass runs queues one trailing pass over the newest snapshot, so
 * a slot that frees is never missed, but passes never overlap. Oldest queued first (by when it was
 * slung, `dispatch_sling`'s own time, not when bd last touched the bead); eligibility is re-checked
 * — ignoring the bead's own `dispatch-queued` label, which `checkEligibility` would otherwise always
 * flag — before the launcher is asked to start it, so a bead that stopped being eligible while it
 * waited (acceptance criteria cleared, a draft label added) is skipped, not started.
 */

import { Issue } from '../backend/types';
import { checkEligibility } from './eligibility';
import { effectiveBlockers } from './epicSling';
import { decodeSling, isHeld, LABEL_QUEUED, LABEL_RETRYING, LABEL_RUNNING, META_SLING } from './conventions';
import { StartQueuedResult } from './launcher';

export interface WaitQueueLauncher {
  startQueued(id: string): Promise<StartQueuedResult>;
}

export interface WaitQueueDeps {
  launcher: WaitQueueLauncher;
  /** Read fresh at each pass, like the launcher's own cap check. */
  maxSessions: () => number;
  /**
   * Beads with a live session terminal, read fresh at each pass (bw-eptd.2): a session kept alive after its handoff,
   * idle or waiting on the human, still holds its slot whatever its label says. Absent: labels alone decide.
   */
  liveSessions?: () => ReadonlySet<string>;
  /** Called with a line for each bead the pass started or skipped. */
  report?(message: string): void;
}

export type WaitQueueOutcome =
  | { kind: 'started'; id: string }
  | { kind: 'ineligible'; id: string; reason: string }
  | { kind: 'still-queued'; id: string; reason: string }
  | { kind: 'error'; id: string; message: string };

function usesSlot(b: Issue): boolean {
  return (b.labels ?? []).some((l) => l === LABEL_RUNNING || l === LABEL_RETRYING);
}

/** The `dispatch_sling` time, if present and decodable; else the empty string, which sorts first (oldest-looking) rather than crashing. */
function slungAt(i: Issue): string {
  const raw = i.metadata?.[META_SLING];
  return decodeSling(typeof raw === 'string' ? raw : undefined)?.at ?? '';
}

const byOldestSling = (a: Issue, b: Issue): number => (slungAt(a) < slungAt(b) ? -1 : slungAt(a) > slungAt(b) ? 1 : 0);

export class WaitQueue {
  private running: Promise<WaitQueueOutcome[]> | undefined;
  private trailing: readonly Issue[] | undefined;

  constructor(private readonly deps: WaitQueueDeps) {}

  /**
   * Start as many `dispatch-queued` beads, oldest first, as the free slots allow. A call while a pass runs
   * queues one trailing pass over the newest snapshot.
   */
  process(issues: readonly Issue[]): Promise<WaitQueueOutcome[]> {
    if (this.running) {
      this.trailing = issues;
      return this.running;
    }
    const run = (async () => {
      const outcomes: WaitQueueOutcome[] = [];
      try {
        let next: readonly Issue[] | undefined = issues;
        while (next) {
          this.trailing = undefined;
          outcomes.push(...(await this.pass(next)));
          next = this.trailing;
        }
      } finally {
        this.running = undefined;
      }
      return outcomes;
    })();
    this.running = run;
    return run;
  }

  /** True while a pass is running (or queued behind one). */
  busy(): boolean {
    return this.running !== undefined;
  }

  private async pass(issues: readonly Issue[]): Promise<WaitQueueOutcome[]> {
    const live = this.deps.liveSessions?.() ?? new Set<string>();
    let running = issues.filter((i) => i.status !== 'closed' && (usesSlot(i) || live.has(i.id))).length;
    const max = this.deps.maxSessions();
    // Hold (bw-eptd.5): a held queued bead is left waiting, not started -- same as a held bead anywhere else in
    // the pipeline; Release re-checks it, same as any other queued bead, once the overlay is gone.
    const queued = issues
      .filter((i) => i.status !== 'closed' && (i.labels ?? []).includes(LABEL_QUEUED) && !isHeld(i))
      .sort(byOldestSling);
    const outcomes: WaitQueueOutcome[] = [];
    for (const issue of queued) {
      if (running >= max) {
        break;
      }
      // bw-fuzw: slung behind open blockers. Not started, not reported (it would repeat on every snapshot), and it
      // takes no slot, so an unblocked bead behind it starts instead. Inherited blockers count too (bw-ukrn).
      if (effectiveBlockers(issue, issues).length > 0) {
        continue;
      }
      // Strip the bead's own dispatch-queued label before checking: `checkEligibility` flags any dispatch-* label,
      // which every queued bead carries by definition, and that is not what "re-check eligibility" means here.
      const withoutQueueLabel: Issue = { ...issue, labels: (issue.labels ?? []).filter((l) => l !== LABEL_QUEUED) };
      const { ineligible } = checkEligibility([withoutQueueLabel]);
      if (ineligible.length > 0) {
        const reason = ineligible[0].reasons.map((r) => r.message).join('; ');
        outcomes.push({ kind: 'ineligible', id: issue.id, reason });
        continue;
      }
      let outcome: WaitQueueOutcome;
      try {
        const r = await this.deps.launcher.startQueued(issue.id);
        outcome = r.started ? { kind: 'started', id: issue.id } : { kind: 'still-queued', id: issue.id, reason: r.message };
      } catch (e) {
        outcome = { kind: 'error', id: issue.id, message: e instanceof Error ? e.message : String(e) };
      }
      if (outcome.kind === 'started') {
        running++;
      }
      outcomes.push(outcome);
    }
    for (const o of outcomes) {
      this.deps.report?.(describe(o));
    }
    return outcomes;
  }
}

function describe(o: WaitQueueOutcome): string {
  switch (o.kind) {
    case 'started':
      return `${o.id}: a session slot freed; started.`;
    case 'ineligible':
      return `${o.id}: still queued, now ineligible: ${o.reason}`;
    case 'still-queued':
      return `${o.id}: still queued: ${o.reason}`;
    case 'error':
      return `Wait queue: ${o.id} failed: ${o.message}`;
  }
}
