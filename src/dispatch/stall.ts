/**
 * Stall timer (docs/design/lite-v0.md): while VS Code is open, a `dispatch-running` bead with no
 * worktree change and no bead update for N minutes (a setting) is stalled, for the attention
 * inbox. Clock, scheduler, bd and filesystem are injected; the real adapters are separate.
 */

import { Issue } from '../backend/types';
import { isHeld, LABEL_RUNNING } from './conventions';

export interface StallDeps {
  now(): number;
  /** Read each tick so a setting change applies live; non-positive or non-finite disables detection. */
  stallAfterMinutes(): number;
  /** Beads currently `dispatch-running`. */
  listRunning(): Promise<readonly Issue[]>;
  /** Newest modification time (ms) in the bead's worktree, or undefined when unknown. */
  worktreeActivityMs(issue: Issue): Promise<number | undefined>;
  /** Called with the full stalled set whenever it changes. */
  onChange(stalledIds: readonly string[]): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export const CHECK_EVERY_MS = 60_000;

/** The later of the bead's last update and its worktree's last change; NaN-safe. */
export function lastActivityMs(issue: Issue, worktreeMs: number | undefined): number {
  const updated = issue.updatedAt ? Date.parse(issue.updatedAt) : NaN;
  return Math.max(Number.isNaN(updated) ? 0 : updated, worktreeMs ?? 0);
}

export class StallMonitor {
  private handle: unknown;
  private current: string[] = [];
  private checking = false;

  constructor(private readonly deps: StallDeps) {}

  /** Ids currently stalled, sorted. */
  stalled(): readonly string[] {
    return this.current;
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
      const next: string[] = [];
      if (Number.isFinite(limitMs) && limitMs > 0) {
        const now = this.deps.now();
        for (const issue of await this.deps.listRunning()) {
          // Hold (bw-eptd.5): a held bead is never flagged stalled -- nothing acts on it while held.
          if (!(issue.labels ?? []).includes(LABEL_RUNNING) || isHeld(issue)) {
            continue;
          }
          const last = lastActivityMs(issue, await this.deps.worktreeActivityMs(issue));
          if (last > 0 && now - last > limitMs) {
            next.push(issue.id);
          }
        }
        next.sort();
      }
      if (next.join('\n') !== this.current.join('\n')) {
        this.current = next;
        this.deps.onChange(next);
      }
    } catch {
      // bd or the filesystem hiccuped: keep the previous answer rather than flapping the inbox.
    } finally {
      this.checking = false;
    }
  }
}
