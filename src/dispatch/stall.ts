/**
 * Stall timer (docs/design/lite-v0.md): while VS Code is open, a `dispatch-running` bead whose session
 * transcript has not grown for N minutes (a setting) and is not waiting at its prompt is stalled, for the
 * attention inbox (bw-fwqk); a bead with no transcript yet falls back to no worktree change and no bead
 * update for N minutes. Clock, scheduler, bd and filesystem are injected; the real adapters are separate.
 *
 * The same tick also reads each running bead's live spend and last commit (bw-jbnb.8): a session
 * whose transcript cost reaches a multiple of what similar beads cost (bw-stxq.6; `spendAlertUsd` stays a ceiling for
 * real-money spend), or that keeps writing its transcript with no new
 * branch commit for `noCommitMinutes`, gets a runaway alert. Nothing is stopped automatically; the
 * human decides (Stop, or Dismiss, which raises that bead's own limit to twice what it showed).
 */

import { Issue } from '../backend/types';
import { usageFromTranscript } from './capacity';
import { isHeld, LABEL_RUNNING, META_BILLING_MODE, META_DISPATCH_STARTED_AT } from './conventions';

/** A live warning on a running bead (bw-jbnb.8): its spend reached the limit, or it keeps going without committing. */
export type RunawayAlert =
  | {
      kind: 'over-spend';
      /** The transcript's cumulative cost. */
      usd: number;
      limitUsd: number;
      /** Present when the limit that fired is a multiple of what similar beads cost (bw-stxq.6): that expected cost and the multiple. */
      expectedUsd?: number;
      multiple?: number;
      /**
       * The alert is that the bead crossed into extra usage (bw-stxq.4): `usd` is its extra cost when it was first seen
       * (fixed, so one alert stays one alert as the figure grows) and `limitUsd` is 0, there being no limit to pass.
       */
      extraUsage?: true;
    }
  | { kind: 'no-commit'; /** Minutes since the last branch commit (or the session's start). */ minutes: number; limitMinutes: number };

export interface TranscriptStat {
  size: number;
  mtimeMs: number;
}

export interface StallDeps {
  now(): number;
  /** Read each tick so a setting change applies live; non-positive or non-finite disables detection. */
  stallAfterMinutes(): number;
  /** Beads currently `dispatch-running`. */
  listRunning(): Promise<readonly Issue[]>;
  /** Newest modification time (ms) in the bead's worktree, or undefined when unknown. */
  worktreeActivityMs(issue: Issue): Promise<number | undefined>;
  /** Called with the full stalled set whenever it or the runaway alerts change. */
  onChange(stalledIds: readonly string[]): void;
  /** `beadweaver.lite.spendAlertUsd`, read each tick; non-positive or non-finite (or absent) disables the over-spend check. */
  spendAlertUsd?(): number;
  /**
   * What a bead of this kind is expected to cost in list-price dollars (the peer median, estimate.ts); undefined with
   * too few peers to say (bw-stxq.6). Read when a session's spend is read.
   */
  expectedUsd?(issue: Issue): Promise<number | undefined>;
  /** `beadweaver.cost.runawayMultiple`, read each tick: the live spend that is this many times the expected cost raises the alert; non-positive or non-finite (or absent) disables the relative check. */
  runawayMultiple?(): number;
  /** `beadweaver.cost.runawayFloorUsd`, read each tick: the relative limit is never below this; absent means 0. */
  runawayFloorUsd?(): number;
  /**
   * The extra usage cost of this running bead so far (extraUsage.ts), or undefined when its calls have not crossed into
   * extra usage (bw-stxq.4). Read each tick for a bead with no alert for it yet.
   */
  extraUsageUsd?(issue: Issue): Promise<number | undefined>;
  /** `beadweaver.lite.noCommitMinutes`, read each tick; non-positive or non-finite (or absent) disables the no-commit check. */
  noCommitMinutes?(): number;
  /** Size and modification time of the bead's live session transcript, or undefined when it has none. */
  transcriptStat?(issue: Issue): Promise<TranscriptStat | undefined>;
  /**
   * Whether the bead's session status file says it is waiting at its prompt (bw-fwqk). A waiting session is Needs you ·
   * Question (reconciler R8), never Stalled. Absent means no session status is available: nothing is waiting.
   */
  sessionWaiting?(issue: Issue): boolean;
  /** The transcript's text; read only when its size changed since the last read. */
  readTranscript?(issue: Issue): Promise<string | undefined>;
  /** Commit time (ms) of the bead branch's tip, or undefined when unknown. */
  branchTipMs?(issue: Issue): Promise<number | undefined>;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export const CHECK_EVERY_MS = 60_000;

/** The later of the bead's last update and its worktree's last change; NaN-safe. */
export function lastActivityMs(issue: Issue, worktreeMs: number | undefined): number {
  const updated = issue.updatedAt ? Date.parse(issue.updatedAt) : NaN;
  return Math.max(Number.isNaN(updated) ? 0 : updated, worktreeMs ?? 0);
}

/** What the last tick read about one running bead, and the limits Dismiss raised for it (bw-jbnb.8). */
interface RunawayFacts {
  /** Transcript size at the last spend read: the text is re-read only when this changes. */
  size?: number;
  usd?: number;
  transcriptMs?: number;
  /** The later of the branch tip's commit time and the session's start. */
  sinceMs?: number;
  spendLimitUsd?: number;
  noCommitLimitMinutes?: number;
  /** The expected cost of this kind of bead, when enough peers say (bw-stxq.6). */
  expectedUsd?: number;
  /** The bead is billed in real money (not plain `plan`), so the `spendAlertUsd` ceiling applies to it. */
  realMoney?: boolean;
  /** The extra usage cost when the bead was first seen to cross into extra usage; kept so the alert is raised once (bw-stxq.4). */
  extraUsd?: number;
  /** The user dismissed the extra usage alert: it is not raised again for this run. */
  extraDismissed?: boolean;
}

/** The limits read on the last tick, kept so a Dismiss between ticks can re-judge at once. */
interface RunawayLimits {
  now: number;
  spendUsd: number;
  multiple: number;
  floorUsd: number;
  noCommitMinutes: number;
}

const enabled = (n: number): boolean => Number.isFinite(n) && n > 0;

/**
 * The spend limit for a bead (bw-stxq.6): the lower of a multiple of its expected cost (never below the absolute floor)
 * and, for a bead billed in real money, the `spendAlertUsd` ceiling. Undefined when neither applies.
 */
function spendLimitOf(f: RunawayFacts, l: RunawayLimits): { limitUsd: number; expectedUsd?: number; multiple?: number } | undefined {
  const ceiling = enabled(l.spendUsd) && f.realMoney !== false ? l.spendUsd : undefined;
  const relative = f.expectedUsd !== undefined && enabled(l.multiple) ? Math.max(Number.isFinite(l.floorUsd) ? l.floorUsd : 0, l.multiple * f.expectedUsd) : undefined;
  if (relative !== undefined && (ceiling === undefined || relative < ceiling)) {
    return { limitUsd: relative, expectedUsd: f.expectedUsd, multiple: l.multiple };
  }
  return ceiling === undefined ? undefined : { limitUsd: ceiling };
}

/** Over-spend outranks no-commit: it is the one costing money right now. */
function alertOf(f: RunawayFacts, l: RunawayLimits): RunawayAlert | undefined {
  // Real money has started: the most pressing thing a running bead can say.
  if (f.extraUsd !== undefined && !f.extraDismissed) {
    return { kind: 'over-spend', usd: f.extraUsd, limitUsd: 0, extraUsage: true };
  }
  const spend = spendLimitOf(f, l);
  const limitUsd = f.spendLimitUsd ?? spend?.limitUsd;
  if (spend && limitUsd !== undefined && f.usd !== undefined && f.usd >= limitUsd) {
    return { kind: 'over-spend', usd: f.usd, limitUsd, ...(f.spendLimitUsd === undefined && spend.expectedUsd !== undefined ? { expectedUsd: spend.expectedUsd, multiple: spend.multiple } : {}) };
  }
  const limitMinutes = f.noCommitLimitMinutes ?? l.noCommitMinutes;
  if (enabled(l.noCommitMinutes) && f.sinceMs !== undefined && f.transcriptMs !== undefined) {
    const windowMs = limitMinutes * 60_000;
    // Still working: the transcript was written after the last commit, and within the window. A transcript gone
    // quiet is the stall timer's business, not this one's.
    const growing = f.transcriptMs > f.sinceMs && l.now - f.transcriptMs <= windowMs;
    if (growing && l.now - f.sinceMs > windowMs) {
      return { kind: 'no-commit', minutes: Math.floor((l.now - f.sinceMs) / 60_000), limitMinutes };
    }
  }
  return undefined;
}

const alertsKey = (alerts: ReadonlyMap<string, RunawayAlert>): string => JSON.stringify([...alerts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

export class StallMonitor {
  private handle: unknown;
  private current: string[] = [];
  private checking = false;
  private alerts: ReadonlyMap<string, RunawayAlert> = new Map();
  private readonly facts = new Map<string, RunawayFacts>();
  private limits: RunawayLimits = { now: 0, spendUsd: NaN, multiple: NaN, floorUsd: 0, noCommitMinutes: NaN };

  constructor(private readonly deps: StallDeps) {}

  /** Ids currently stalled, sorted. */
  stalled(): readonly string[] {
    return this.current;
  }

  /** Runaway alerts by bead id (bw-jbnb.8): at most one per bead. */
  runaway(): ReadonlyMap<string, RunawayAlert> {
    return this.alerts;
  }

  /**
   * The human dismissed this bead's alert: it warns again only at twice what it showed (the amount spent, or the
   * minutes without a commit). Kept in memory for as long as the bead stays running in this window.
   */
  dismiss(id: string): void {
    const shown = this.alerts.get(id);
    const f = this.facts.get(id);
    if (!shown || !f) {
      return;
    }
    if (shown.kind === 'over-spend' && shown.extraUsage) {
      f.extraDismissed = true; // it crossed once; there is nothing to warn about again until it is a new run
    } else if (shown.kind === 'over-spend') {
      f.spendLimitUsd = shown.usd * 2;
    } else {
      f.noCommitLimitMinutes = shown.minutes * 2;
    }
    this.publish(this.current, this.judge());
  }

  start(): void {
    if (this.handle === undefined) {
      this.handle = this.deps.setInterval(() => void this.check(), CHECK_EVERY_MS);
    }
  }

  stop(): void {
    if (this.handle !== undefined) {
      this.deps.clearInterval(this.handle);
      this.handle = undefined;
    }
  }

  /** One pass; skipped while the previous one is still running. Errors keep the last result. */
  async check(): Promise<void> {
    if (this.checking) {
      return;
    }
    this.checking = true;
    try {
      const limitMs = this.deps.stallAfterMinutes() * 60_000;
      const now = this.deps.now();
      const { transcriptStat, readTranscript, branchTipMs } = this.deps;
      const canReadSpend = transcriptStat !== undefined && readTranscript !== undefined;
      const spendUsd = canReadSpend ? this.deps.spendAlertUsd?.() ?? NaN : NaN;
      const multiple = canReadSpend && this.deps.expectedUsd ? this.deps.runawayMultiple?.() ?? NaN : NaN;
      const floorUsd = this.deps.runawayFloorUsd?.() ?? 0;
      const spendOn = enabled(spendUsd) || enabled(multiple);
      const noCommitMinutes = transcriptStat && branchTipMs ? this.deps.noCommitMinutes?.() ?? NaN : NaN;
      const next: string[] = [];
      const seen = new Set<string>();
      const { extraUsageUsd } = this.deps;
      if (enabled(limitMs) || spendOn || enabled(noCommitMinutes) || extraUsageUsd !== undefined) {
        for (const issue of await this.deps.listRunning()) {
          // Hold (bw-eptd.5): a held bead is never flagged stalled -- nothing acts on it while held.
          if (!(issue.labels ?? []).includes(LABEL_RUNNING) || isHeld(issue)) {
            continue;
          }
          seen.add(issue.id);
          if (enabled(limitMs)) {
            // bw-fwqk: a session with a transcript has stopped moving when the transcript has not grown for the
            // window and it is not waiting at its prompt; files and bead updates do not count, since a session
            // reading code or running tests changes neither. Without a transcript, fall back to those signals.
            const tStat = await transcriptStat?.(issue);
            if (tStat) {
              if (now - tStat.mtimeMs > limitMs && !this.deps.sessionWaiting?.(issue)) {
                next.push(issue.id);
              }
            } else {
              const last = lastActivityMs(issue, await this.deps.worktreeActivityMs(issue));
              if (last > 0 && now - last > limitMs) {
                next.push(issue.id);
              }
            }
          }
          if (extraUsageUsd) {
            // bw-stxq.4: noticed once; the figure is kept so the alert stays the one alert as spend grows.
            const f = this.facts.get(issue.id) ?? {};
            this.facts.set(issue.id, f);
            if (f.extraUsd === undefined && !f.extraDismissed) {
              f.extraUsd = await extraUsageUsd(issue);
            }
          }
          if (transcriptStat && (spendOn || enabled(noCommitMinutes))) {
            const f = this.facts.get(issue.id) ?? {};
            this.facts.set(issue.id, f);
            const stat = await transcriptStat(issue);
            f.transcriptMs = stat?.mtimeMs;
            if (spendOn) {
              f.realMoney = issue.metadata?.[META_BILLING_MODE] !== 'plan';
              f.expectedUsd = enabled(multiple) ? await this.deps.expectedUsd?.(issue) : undefined;
            }
            if (stat && readTranscript && spendOn && stat.size !== f.size) {
              const text = await readTranscript(issue);
              f.size = stat.size;
              f.usd = text === undefined ? undefined : usageFromTranscript(text)?.total_cost_usd;
            }
            if (branchTipMs && enabled(noCommitMinutes)) {
              const started = Date.parse(String(issue.metadata?.[META_DISPATCH_STARTED_AT] ?? ''));
              const since = Math.max((await branchTipMs(issue)) ?? 0, Number.isNaN(started) ? 0 : started);
              if (f.sinceMs !== undefined && since !== f.sinceMs) {
                delete f.noCommitLimitMinutes; // a new commit restarts the clock, and with it the dismissal
              }
              f.sinceMs = since > 0 ? since : undefined;
            }
          }
        }
        next.sort();
      }
      for (const id of [...this.facts.keys()]) {
        if (!seen.has(id)) {
          this.facts.delete(id); // left the running set: a later session starts with fresh limits
        }
      }
      this.limits = { now, spendUsd, multiple, floorUsd, noCommitMinutes };
      this.publish(next, this.judge());
    } catch {
      // bd or the filesystem hiccuped: keep the previous answer rather than flapping the inbox.
    } finally {
      this.checking = false;
    }
  }

  private judge(): Map<string, RunawayAlert> {
    const out = new Map<string, RunawayAlert>();
    for (const [id, f] of this.facts) {
      const alert = alertOf(f, this.limits);
      if (alert) {
        out.set(id, alert);
      }
    }
    return out;
  }

  private publish(stalled: string[], alerts: ReadonlyMap<string, RunawayAlert>): void {
    if (stalled.join('\n') !== this.current.join('\n') || alertsKey(alerts) !== alertsKey(this.alerts)) {
      this.current = stalled;
      this.alerts = alerts;
      this.deps.onChange(stalled);
    }
  }
}
