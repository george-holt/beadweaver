/**
 * The full pass (bw-qhkb.6): the one background run. It replaces the shadow runs after each merge, the interval
 * checks on a timer and the post-merge validation overlap with a single rule: every category (the `pass` validations
 * of the table: unit, each integration subdivision, e2e) runs against the latest `main`, one category at a time, and
 * never two passes at once. Main's tip is read once when a pass starts, so a merge that lands during a pass belongs to
 * the next one; the next pass's group is every merge in (last pass tip, new tip]. Only a failure no open red-main bead
 * already tracks is new: it is filed, bisected to the merge of the group that caused it and answered per
 * `onPostMergeFailure` (extension.ts `fileNew`, over bw-zwmx's culprit bisect and revert). A category that no longer
 * fails closes the red-main beads it tracked (`closeFixedRedMain`). No `vscode` import.
 */

import { IntervalRun, IntervalState, IntervalStateStore, failureTitles, META_RED_TEST } from './intervalChecks';
import type { Validation } from './validations';
import type { IssueBackend } from '../backend/types';

/** One category of the pass: a `pass` validation, its commands run together. */
export interface PassCategory {
  name: string;
  commands: readonly string[];
}

/** The categories of the table, in table order. */
export function passCategoriesOf(table: readonly Validation[]): PassCategory[] {
  return table.filter((v) => v.trigger === 'pass').map((v) => ({ name: v.name, commands: v.commands }));
}

/** The titles of the failures an open red-main bead already tracks (`red_main_test`). */
export async function knownFailureTitles(backend: Pick<IssueBackend, 'list'>): Promise<Set<string>> {
  const known = new Set<string>();
  for (const bead of await backend.list()) {
    const test = bead.metadata?.[META_RED_TEST];
    if (bead.status !== 'closed' && typeof test === 'string') {
      known.add(test);
    }
  }
  return known;
}

export interface FullPassDeps {
  /** The categories to run, read fresh each tick; none turns the pass off. */
  categories(): readonly PassCategory[];
  mainTip(): Promise<string | undefined>;
  /** Runs one category's commands against `sha` in a clean checkout. */
  run(sha: string, category: PassCategory): Promise<IntervalRun>;
  /** Titles an open red-main bead already tracks, read after the category's run so a bead filed meanwhile counts. */
  known(): Promise<ReadonlySet<string>>;
  /** Files, bisects over (since, sha] and responds to the new failures of one category. */
  fileNew(category: PassCategory, titles: readonly string[], sha: string, since: string | undefined): Promise<void>;
  /** Every finished category run, green or red (closes the red-main beads it shows fixed). */
  settle?(run: IntervalRun, sha: string, category: PassCategory): Promise<void>;
  state: IntervalStateStore;
  now(): number;
}

export type FullPassTick =
  | { kind: 'off' | 'busy' | 'no-main' }
  | { kind: 'unchanged'; sha: string }
  | { kind: 'done'; sha: string; since: string | undefined; failed: string[]; newFailures: string[] };

export class FullPass {
  private running = false;

  constructor(private readonly deps: FullPassDeps) {}

  /** Called often (extension.ts: every minute). Runs a pass only when none is running and main has moved since the last one. */
  async tick(): Promise<FullPassTick> {
    const categories = this.deps.categories();
    if (categories.length === 0) {
      return { kind: 'off' };
    }
    if (this.running) {
      return { kind: 'busy' };
    }
    this.running = true;
    try {
      const state: IntervalState = await this.deps.state.get();
      const sha = await this.deps.mainTip();
      if (!sha) {
        return { kind: 'no-main' };
      }
      if (sha === state.lastRunSha) {
        return { kind: 'unchanged', sha };
      }
      const since = state.lastRunSha;
      // Recorded before the run, so a pass that throws (or a host that dies mid-pass) is not retried every tick.
      await this.deps.state.set({ ...state, lastRunSha: sha, lastCheckAt: this.deps.now() });
      const failed: string[] = [];
      const newFailures: string[] = [];
      for (const category of categories) {
        const run = await this.deps.run(sha, category);
        await this.deps.settle?.(run, sha, category);
        const titles = failureTitles(run);
        if (titles.length === 0) {
          continue;
        }
        failed.push(category.name);
        const known = await this.deps.known();
        const fresh = titles.filter((t) => !known.has(t));
        if (fresh.length > 0) {
          newFailures.push(...fresh);
          await this.deps.fileNew(category, fresh, sha, since);
        }
      }
      if (failed.length === 0) {
        await this.deps.state.set({ ...state, lastRunSha: sha, lastCheckAt: this.deps.now(), lastGreenSha: sha });
      }
      return { kind: 'done', sha, since, failed, newFailures };
    } finally {
      this.running = false;
    }
  }
}
