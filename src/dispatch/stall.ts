/**
 * Stall timer (docs/design/lite-v0.md): while VS Code is open, a `dispatch-running` bead with no
 * worktree change and no bead update for N minutes (a setting) is stalled, for the attention
 * inbox. Clock, scheduler, bd and filesystem are injected; the real adapters are separate.
 *
 * The same tick also reads each running bead's live spend and last commit (bw-jbnb.8): a session
 * whose transcript cost reaches `spendAlertUsd`, or that keeps writing its transcript with no new
 * branch commit for `noCommitMinutes`, gets a runaway alert. Nothing is stopped automatically; the
 * human decides (Stop, or Dismiss, which raises that bead's own limit to twice what it showed).
 */

import { Issue } from '../backend/types';
import { usageFromTranscript } from './capacity';
import { isHeld, LABEL_RUNNING, META_DISPATCH_STARTED_AT } from './conventions';

/** A live warning on a running bead (bw-jbnb.8): its spend reached the limit, or it keeps going without committing. */
export type RunawayAlert =
  | { kind: 'over-spend'; /** The transcript's cumulative cost. */ usd: number; limitUsd: number }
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
  /** `beadweaver.lite.noCommitMinutes`, read each tick; non-positive or non-finite (or absent) disables the no-commit check. */
  noCommitMinutes?(): number;
  /** Size and modification time of the bead's live session transcript, or undefined when it has none. */
  transcriptStat?(issue: Issue): Promise<TranscriptStat | undefined>;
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
}

/** The limits read on the last tick, kept so a Dismiss between ticks can re-judge at once. */
interface RunawayLimits {
  now: number;
  spendUsd: number;
  noCommitMinutes: number;
}

const enabled = (n: number): boolean => Number.isFinite(n) && n > 0;

/** Over-spend outranks no-commit: it is the one costing money right now. */
function alertOf(f: RunawayFacts, l: RunawayLimits): RunawayAlert | undefined {
  const limitUsd = f.spendLimitUsd ?? l.spendUsd;
  if (enabled(l.spendUsd) && f.usd !== undefined && f.usd >= limitUsd) {
    return { kind: 'over-spend', usd: f.usd, limitUsd };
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
  private limits: RunawayLimits = { now: 0, spendUsd: NaN, noCommitMinutes: NaN };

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
    if (shown.kind === 'over-spend') {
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
      const spendUsd = transcriptStat && readTranscript ? this.deps.spendAlertUsd?.() ?? NaN : NaN;
      const noCommitMinutes = transcriptStat && branchTipMs ? this.deps.noCommitMinutes?.() ?? NaN : NaN;
      const next: string[] = [];
      const seen = new Set<string>();
      if (enabled(limitMs) || enabled(spendUsd) || enabled(noCommitMinutes)) {
        for (const issue of await this.deps.listRunning()) {
          // Hold (bw-eptd.5): a held bead is never flagged stalled -- nothing acts on it while held.
          if (!(issue.labels ?? []).includes(LABEL_RUNNING) || isHeld(issue)) {
            continue;
          }
          seen.add(issue.id);
          if (enabled(limitMs)) {
            const last = lastActivityMs(issue, await this.deps.worktreeActivityMs(issue));
            if (last > 0 && now - last > limitMs) {
              next.push(issue.id);
            }
          }
          if (transcriptStat && (enabled(spendUsd) || enabled(noCommitMinutes))) {
            const f = this.facts.get(issue.id) ?? {};
            this.facts.set(issue.id, f);
            const stat = await transcriptStat(issue);
            f.transcriptMs = stat?.mtimeMs;
            if (stat && readTranscript && enabled(spendUsd) && stat.size !== f.size) {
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
      this.limits = { now, spendUsd, noCommitMinutes };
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
