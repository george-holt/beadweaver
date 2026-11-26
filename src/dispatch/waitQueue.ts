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
import { checkEligibility, fullPool, poolOccupancy } from './eligibility';
import { effectiveBlockers } from './epicSling';
import { slotsUsed, usesSlot } from './slots';
import { decodeSling, isHeld, waitReasonPool, LABEL_NEEDS_MERGE, LABEL_QUEUED, LABEL_RETRYING, LABEL_RUNNING, META_DISPATCH_WAIT_REASON, META_SLING, OVERLAP_MAX_SKIPS, waitReasonBudget, waitReasonOverlap } from './conventions';
import { globsOverlap } from './footprint';
import { ANY_OVERLAP, Hotspots } from './hotspots';
import { StartQueuedResult } from './launcher';
import { CapacityAsk, decideGate, GateInput } from './capacityGate';
import { ADMISSION, AdmissionPort } from './admission';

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
  /** The capacity gate (bw-yjdk.4). Absent: no gating. */
  gate?: WaitQueueGate;
  /**
   * The resource pools (bw-nyne): a queued bead whose pool is full, by the snapshot, stays queued without asking the
   * launcher (which would spawn bd twice to reach the same answer). Absent: the launcher decides.
   */
  pools?: WaitQueuePools;
  /** Prefer a queued bead that shares no hot file with dispatched, unmerged work (bw-yjdk.8). Absent: oldest first. */
  overlap?: WaitQueueOverlap;
  /**
   * The shared admission budget (bw-szyr.2): at most one bead starts per pass, and only when admission says yes (the
   * cockpit has headroom and no verify or rerun is in flight). Absent: as many as the free slots allow, back to back.
   */
  admission?: AdmissionPort;
  /** Schedules the next look while beads wait for headroom (tests drive it). Default: an unref'd `setTimeout`. */
  setTimer?: (fn: () => void, ms: number) => unknown;
}

/** `beadweaver.pools` and the wait-reason write the wait queue needs to decide 'pool full' from the snapshot. */
export interface WaitQueuePools {
  sizes(): Readonly<Record<string, number>>;
}

/** What the wait queue needs to prefer non-overlapping beads; extension.ts supplies the setting, branch files and events. */
export interface WaitQueueOverlap {
  /** Called once at the start of a pass that has to pick, so per-pass reads (branch tips) happen once (bw-szyr.1). */
  beginPass?(): void;
  /** `beadweaver.dispatch.preferNonOverlapping`, read fresh each pass. */
  enabled(): boolean;
  /** The bead's footprint (`footprintOf` with its branch's changed files, once it has a branch). */
  footprint(issue: Issue): Promise<readonly string[]>;
  /** The hot files (`hotspots`) over the conflict events. */
  hot(): Promise<Hotspots>;
  /** Record why a bead was skipped (`overlap:<file> with <id>`). */
  setReason(id: string, reason: string): Promise<void>;
}

/** What the wait queue needs to gate on capacity; extension.ts supplies the reading, cost and persisted answers. */
export interface WaitQueueGate {
  /** Read fresh each pass; undefined (no reading yet) means nothing to gate on. */
  input(issues: readonly Issue[]): Pick<GateInput, 'outlook' | 'cost' | 'now' | 'answers' | 'extra'> | undefined;
  /** Record the wait reason on a bead the gate holds (`window:<resetISO>` / `week:<resetISO>`). */
  hold(id: string, reason: string): Promise<void>;
  /** The pass would go over and nobody has answered: raise exactly one ask (replaces any earlier one for the same key). */
  raiseAsk(ask: CapacityAsk): void;
  /** A `continue-one` answer's one start was taken. */
  spend(key: string): void;
  /** The pass found nothing to ask about: withdraw any ask still showing. */
  clearAsk(): void;
}

export type WaitQueueOutcome =
  | { kind: 'started'; id: string }
  | { kind: 'ineligible'; id: string; reason: string }
  | { kind: 'still-queued'; id: string; reason: string }
  | { kind: 'error'; id: string; message: string }
  /** The capacity gate kept it queued (bw-yjdk.4): `reason` is the `window:`/`week:` wait reason it now carries. */
  | { kind: 'held'; id: string; reason: string }
  | { kind: 'asked'; id: string; question: string }
  /** Admission said not now (bw-szyr.2): `id` is the bead that would have started next; nothing behind it was tried. */
  | { kind: 'headroom'; id: string; reason: string };

/** The `dispatch_sling` time, if present and decodable; else the empty string, which sorts first (oldest-looking) rather than crashing. */
function slungAt(i: Issue): string {
  const raw = i.metadata?.[META_SLING];
  return decodeSling(typeof raw === 'string' ? raw : undefined)?.at ?? '';
}

const byOldestSling = (a: Issue, b: Issue): number => (slungAt(a) < slungAt(b) ? -1 : slungAt(a) > slungAt(b) ? 1 : 0);

/** The hot file `a` and `b` both cover, if any; with nothing known (`ANY_OVERLAP`), the first overlapping glob. */
function sharedHotFile(a: readonly string[], b: readonly string[], hot: Hotspots): string | undefined {
  if (hot === ANY_OVERLAP) {
    for (const x of a) {
      if (b.some((y) => globsOverlap(x, y))) {
        return x;
      }
    }
    return undefined;
  }
  return [...hot].find((h) => a.some((g) => globsOverlap(g, h)) && b.some((g) => globsOverlap(g, h)));
}

export class WaitQueue {
  private running: Promise<WaitQueueOutcome[]> | undefined;
  private trailing: readonly Issue[] | undefined;
  /** Times each queued bead was passed over for a non-overlapping one (bw-yjdk.8); in memory, cleared when it starts. */
  private readonly skips = new Map<string, number>();
  /** The own wait reason each bead's last still-queued line was reported for (bw-ayyu); in memory, cleared when its outcome changes kind. */
  private readonly reported = new Map<string, string>();
  /** Digest of the inputs of the last pass that did nothing but leave beads waiting (bw-nyne); an equal digest skips the pass. */
  private lastDigest: string | undefined;
  /** bw-szyr.2: the newest snapshot a pass saw, the ids this queue started since it was taken, and the pending recheck. */
  private latest: readonly Issue[] = [];
  private readonly startedSince = new Set<string>();
  private recheck: unknown;
  /** The headroom line last reported, so a long denial says it once (bw-szyr.2). */
  private headroomReported: string | undefined;

  constructor(private readonly deps: WaitQueueDeps) {}

  /**
   * Start as many `dispatch-queued` beads, oldest first, as the free slots allow (with admission: at most one, and only
   * with headroom; the recheck timer brings the next pass). A call while a pass runs queues one trailing pass over the
   * newest snapshot.
   */
  process(issues: readonly Issue[], fromTimer = false): Promise<WaitQueueOutcome[]> {
    if (!fromTimer) {
      // A fresh snapshot supersedes what this queue started since the last one.
      this.startedSince.clear();
    }
    this.latest = issues;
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

  /**
   * The next bead to try from `remaining` (oldest first). With the overlap preference on (bw-yjdk.8): a bead already
   * skipped `OVERLAP_MAX_SKIPS` times, else the oldest sharing no hot file with `dispatched`, else the oldest anyway
   * (advisory, never a gate). Each overlapping bead older than the pick is skipped once more and told why.
   */
  private async pick(remaining: readonly Issue[], dispatched: readonly Issue[]): Promise<Issue> {
    const o = this.deps.overlap;
    if (!o || remaining.length < 2 || !o.enabled()) {
      return remaining[0];
    }
    const forced = remaining.find((i) => (this.skips.get(i.id) ?? 0) >= OVERLAP_MAX_SKIPS);
    if (forced) {
      return forced;
    }
    const hot = await o.hot();
    const dispatchedFootprints = await Promise.all(dispatched.map(async (d) => ({ id: d.id, files: await o.footprint(d) })));
    const clash: ({ file: string; id: string } | undefined)[] = [];
    let chosen = remaining.length;
    for (let n = 0; n < remaining.length && chosen === remaining.length; n++) {
      const files = await o.footprint(remaining[n]);
      let found: { file: string; id: string } | undefined;
      for (const d of dispatchedFootprints) {
        const file = sharedHotFile(files, d.files, hot);
        if (file !== undefined) {
          found = { file, id: d.id };
          break;
        }
      }
      clash.push(found);
      if (!found) {
        chosen = n;
      }
    }
    if (chosen === remaining.length) {
      return remaining[0];
    }
    for (let n = 0; n < chosen; n++) {
      const c = clash[n]!;
      const bead = remaining[n];
      this.skips.set(bead.id, (this.skips.get(bead.id) ?? 0) + 1);
      const reason = waitReasonOverlap(c.file, c.id);
      if (bead.metadata?.[META_DISPATCH_WAIT_REASON] !== reason) {
        await o.setReason(bead.id, reason);
      }
    }
    return remaining[chosen];
  }

  private async pass(issues: readonly Issue[]): Promise<WaitQueueOutcome[]> {
    const live = this.deps.liveSessions?.() ?? new Set<string>();
    let running = slotsUsed(issues, live);
    const max = this.deps.maxSessions();
    // Hold (bw-eptd.5): a held queued bead is left waiting, not started -- same as a held bead anywhere else in
    // the pipeline; Release re-checks it, same as any other queued bead, once the overlay is gone.
    const queued = issues
      .filter((i) => i.status !== 'closed' && (i.labels ?? []).includes(LABEL_QUEUED) && !isHeld(i))
      .sort(byOldestSling);
    for (const id of [...this.reported.keys()]) {
      if (!queued.some((q) => q.id === id)) {
        this.reported.delete(id);
      }
    }
    const pools = this.deps.pools;
    const poolSizes = pools?.sizes() ?? {};
    // Open blockers per queued bead, computed once per pass (each lookup walks the snapshot).
    const blockersOf = new Map(queued.map((q) => [q.id, effectiveBlockers(q, issues)]));
    const digest = JSON.stringify({
      max,
      running,
      poolSizes,
      poolUse: poolOccupancy(issues),
      queued: queued.map((q) => [q.id, [...(q.labels ?? [])].sort(), q.metadata?.[META_DISPATCH_WAIT_REASON], q.metadata?.[META_SLING], q.acceptanceCriteria, q.status, blockersOf.get(q.id)]),
    });
    if (digest === this.lastDigest) {
      return [];
    }
    this.lastDigest = undefined;
    const outcomes: WaitQueueOutcome[] = [];
    const gate = this.deps.gate;
    // Beads this pass could start: unblocked, so the ask's "next N" counts what would really run.
    const remaining = queued.filter((i) => blockersOf.get(i.id)!.length === 0);
    const waiting = remaining.length;
    let startedThisPass = 0;
    const startedAsRunning: Issue[] = [];
    // bw-ayyu: the bead's own wait reason behind each still-queued outcome, the key its line is reported once per change of.
    const keys = new Map<string, string>();
    let holdReason: string | undefined;
    let asked = false;
    let denied: { kind: 'headroom'; id: string; reason: string } | undefined;
    // bw-fuzw: slung behind open blockers. Not started, not reported (it would repeat on every snapshot), and it
    // takes no slot, so an unblocked bead behind it starts instead. Inherited blockers count too (bw-ukrn).
    // bw-yjdk.8: dispatched, unmerged work a queued bead is compared against; grows as this pass starts beads.
    const dispatched = issues.filter((i) => i.status !== 'closed' && !(i.labels ?? []).includes(LABEL_QUEUED) && (usesSlot(i, live) || (i.labels ?? []).includes(LABEL_NEEDS_MERGE)));
    if (running < max && remaining.length > 0) {
      this.deps.overlap?.beginPass?.();
    }
    while (remaining.length > 0) {
      if (running >= max) {
        break;
      }
      const issue = await this.pick(remaining, dispatched);
      remaining.splice(remaining.indexOf(issue), 1);
      // Strip the bead's own dispatch-queued label before checking: `checkEligibility` flags any dispatch-* label,
      // which every queued bead carries by definition, and that is not what "re-check eligibility" means here.
      const withoutQueueLabel: Issue = { ...issue, labels: (issue.labels ?? []).filter((l) => l !== LABEL_QUEUED) };
      const { ineligible } = checkEligibility([withoutQueueLabel]);
      if (ineligible.length > 0) {
        const reason = ineligible[0].reasons.map((r) => r.message).join('; ');
        outcomes.push({ kind: 'ineligible', id: issue.id, reason });
        continue;
      }
      // bw-nyne: a full pool is decided from the snapshot, as the launcher would, without its two bd reads.
      if (pools) {
        const full = fullPool(issue.labels ?? [], { sizes: poolSizes, ...poolOccupancy([...issues, ...startedAsRunning]) });
        if (full) {
          // bw-szyr.1: nothing is written; the row and panel derive 'pool:<name>' from the snapshot (waitReason.ts).
          keys.set(issue.id, waitReasonPool(full.pool!));
          outcomes.push({ kind: 'still-queued', id: issue.id, reason: full.message });
          continue;
        }
      }
      // bw-yjdk.4: would starting it push a period past its reserve before it resets? Only a bead not yet started is
      // ever gated; a running bead is never read here (the loop above counts it and moves on).
      let spend: string | undefined;
      const gateInput = gate?.input(issues);      if (gate && gateInput) {
        const decision =
          holdReason !== undefined
            ? ({ kind: 'hold', reason: holdReason } as const)
            : decideGate({ ...gateInput, waiting: waiting - startedThisPass, startedThisPass });
        if (decision.kind !== 'start') {
          let reason: string;
          if (decision.kind === 'ask') {
            reason = waitReasonBudget(decision.ask.period, decision.ask.resetISO);
            gate.raiseAsk(decision.ask);
            asked = true;
            outcomes.push({ kind: 'asked', id: issue.id, question: decision.ask.text });
          } else {
            reason = decision.reason;
          }
          // The first held bead settles it for the rest of the pass: nothing more starts until the ask is answered
          // or the period resets, and every bead left says why it waits.
          holdReason = reason;
          if (issue.metadata?.[META_DISPATCH_WAIT_REASON] !== reason) {
            await gate.hold(issue.id, reason);
          }
          outcomes.push({ kind: 'held', id: issue.id, reason });
          continue;
        }
        spend = decision.spend;
      }
      // bw-szyr.2: one budget for starts, verify runs and reruns. Denied: nothing starts this pass, and the bead that
      // would have gone next says why (the rows read it from the admission flag, nothing is written to the store).
      const admitted = this.deps.admission?.tryBegin('start');
      if (admitted && !admitted.ok) {
        denied = { kind: 'headroom', id: issue.id, reason: admitted.message };
        outcomes.push(denied);
        break;
      }
      let outcome: WaitQueueOutcome;
      try {
        const r = await this.deps.launcher.startQueued(issue.id);
        outcome = r.started ? { kind: 'started', id: issue.id } : { kind: 'still-queued', id: issue.id, reason: r.message };
        if (!r.started) {
          keys.set(issue.id, r.waitReason ?? r.message);
        }
      } catch (e) {
        outcome = { kind: 'error', id: issue.id, message: e instanceof Error ? e.message : String(e) };
      } finally {
        admitted?.release();
      }
      if (outcome.kind === 'started') {
        this.startedSince.add(issue.id);
        this.skips.delete(issue.id);
        dispatched.push(issue);
        startedAsRunning.push({ ...issue, labels: [LABEL_RUNNING] });
        running++;
        startedThisPass++;
        if (spend !== undefined) {
          gate?.spend(spend);
        }
      }
      outcomes.push(outcome);
      if (this.deps.admission && outcome.kind === 'started') {
        break; // one start per pass: the next waits for the recheck, which asks admission again
      }
    }
    if (gate && !asked) {
      gate.clearAsk();
    }
    if (this.deps.admission) {
      this.deps.admission.setWaiting(denied !== undefined);
      if (denied === undefined) {
        this.headroomReported = undefined;
      }
      // Beads still waiting with a free slot (denied, or one start taken): look again soon, whatever the store does.
      if (denied !== undefined || (startedThisPass > 0 && remaining.length > 0 && running < max)) {
        this.scheduleRecheck();
      }
    }
    // Only a pass that left beads waiting (or had none) is repeatable from its inputs; a start, a hold, an ask or an
    // error depends on more than the digest covers (the launcher's fresh read, the clock, the capacity reading).
    if (outcomes.every((o) => o.kind === 'still-queued')) {
      this.lastDigest = digest;
    }
    for (const o of outcomes) {
      if (o.kind === 'headroom') {
        // Said once per reason: a long denial rechecked every couple of seconds is not a line per recheck.
        const key = o.reason;
        if (this.headroomReported === key) {
          continue;
        }
        this.headroomReported = key;
      } else if (o.kind === 'still-queued') {
        // bw-bqjf / bw-ayyu: the same still-queued line is not repeated on every pass.
        const key = keys.get(o.id) ?? o.reason;
        if (this.reported.get(o.id) === key) {
          continue;
        }
        this.reported.set(o.id, key);
      } else {
        this.reported.delete(o.id);
      }
      this.deps.report?.(describe(o));
    }
    return outcomes;
  }

  /** One pending look at the newest snapshot (bw-szyr.2); never more than one, so a long queue schedules one timer, not hundreds. */
  private scheduleRecheck(): void {
    if (this.recheck !== undefined) {
      return;
    }
    const fire = (): void => {
      this.recheck = undefined;
      // What this queue started since the snapshot was taken reads as running, so the same bead is not tried twice.
      const adjusted = this.latest.map((i) => (this.startedSince.has(i.id) ? { ...i, labels: [LABEL_RUNNING] } : i));
      void this.process(adjusted, true).catch(() => undefined);
    };
    this.recheck = this.deps.setTimer
      ? this.deps.setTimer(fire, ADMISSION.recheckMs)
      : (() => {
          const t = setTimeout(fire, ADMISSION.recheckMs);
          t.unref?.();
          return t;
        })();
    // A timer seam that returns nothing still counts as scheduled until it fires.
    this.recheck ??= true;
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
    case 'held':
      return `${o.id}: held for capacity (${o.reason}); starts by itself after the reset.`;
    case 'asked':
      return `Wait queue asks: ${o.question}`;
    case 'headroom':
      return `${o.id}: still queued, waiting for headroom: ${o.reason}.`;
  }
}
