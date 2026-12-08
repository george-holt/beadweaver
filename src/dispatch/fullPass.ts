/**
 * The full pass (bw-qhkb.6): the one background run. It replaces the shadow runs after each merge, the interval
 * checks on a timer and the post-merge validation overlap with a single rule: every category (the `pass` validations
 * of the table: unit, each integration subdivision, e2e) runs against the latest `main`, one category at a time, and
 * never two passes at once. A pass's group is every merge in (last finished pass tip, tip]. A merge that lands while a
 * pass covers fewer than `passGroupSize` beads (default 5) stops that pass, which starts again on the new tip with the
 * same group start; a pass that covers the group size finishes, and what lands meanwhile is the next group (bw-jxjg.2,
 * replacing bw-qhkb.6's "waits for the next pass"). Only a failure no open red-main bead
 * already tracks is new: it is filed, bisected to the merge of the group that caused it and answered per
 * `onPostMergeFailure` (extension.ts `fileNew`, over bw-zwmx's culprit bisect and revert). A category that no longer
 * fails closes the red-main beads it tracked (`closeFixedRedMain`). No `vscode` import.
 */

import { filingRunOf, FilingRun, IntervalRun, IntervalState, IntervalStateStore, failureTitles, META_RED_TEST } from './intervalChecks';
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
  /**
   * Runs one category's commands against `sha` in a clean checkout. When `signal` aborts (bw-jxjg.2) the run must kill its
   * test processes, release the test slot and return; its result is then discarded, never settled or filed.
   */
  run(sha: string, category: PassCategory, signal: AbortSignal): Promise<IntervalRun>;
  /** The most beads one run covers before a newly landed bead no longer stops it (project setting `passGroupSize`, default 5). */
  groupSize(): number;
  /** How many merges (one squash commit per bead) are in (since, sha]; `since` undefined counts as one. Absent: always one. */
  mergeCount?(since: string | undefined, sha: string): Promise<number>;
  /** Titles an open red-main bead already tracks, read after the category's run so a bead filed meanwhile counts. */
  known(): Promise<ReadonlySet<string>>;
  /** Files, bisects over (since, sha] and responds to the new failures of one category. */
  fileNew(category: PassCategory, titles: readonly string[], sha: string, since: string | undefined, run?: FilingRun): Promise<void>;
  /** Every finished category run, green or red (closes the red-main beads it shows fixed). */
  settle?(run: IntervalRun, sha: string, category: PassCategory): Promise<void>;
  state: IntervalStateStore;
  now(): number;
}

export type FullPassTick =
  | { kind: 'off' | 'busy' | 'no-main' }
  /** A bead landed while a run covering fewer than the group size was going: that run is being stopped and a new one starts. */
  | { kind: 'stopping'; sha: string }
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
      return this.stopForNewMerge();
    }
    this.running = true;
    try {
      const state: IntervalState = await this.deps.state.get();
      // The group starts at the last run that finished (or threw): a stopped run never moves it (bw-jxjg.2), so the
      // bisect over (since, sha] still names a bead that landed before the restart.
      const since = state.lastRunSha;
      for (;;) {
        const sha = await this.deps.mainTip();
        if (!sha) {
          return { kind: 'no-main' };
        }
        if (sha === since) {
          return { kind: 'unchanged', sha };
        }
        // Recorded before the run, so a pass that throws (or a host that dies mid-pass) is not retried every tick.
        await this.deps.state.set({ ...state, lastRunSha: sha, lastCheckAt: this.deps.now() });
        const result = await this.pass(categories, sha, since);
        if (result === 'stopped') {
          await this.deps.state.set(state); // the stopped run covered nothing: the group still starts at `since`
          continue;
        }
        if (result.failed.length === 0) {
          await this.deps.state.set({ ...state, lastRunSha: sha, lastCheckAt: this.deps.now(), lastGreenSha: sha });
        }
        return { kind: 'done', sha, since, ...result };
      }
    } finally {
      this.running = false;
    }
  }

  /** The run in flight, set only while a category's commands run: the one point a landing bead may stop it. */
  private current?: { sha: string; since: string | undefined; controller: AbortController };

  /** A tick during a pass: a bead has landed and the run covers fewer than the group size, so stop it (the pass loop restarts). */
  private async stopForNewMerge(): Promise<FullPassTick> {
    const cur = this.current;
    if (!cur || cur.controller.signal.aborted) {
      return { kind: 'busy' };
    }
    const tip = await this.deps.mainTip();
    if (!tip || tip === cur.sha || this.current !== cur) {
      return { kind: 'busy' };
    }
    const covered = (await this.deps.mergeCount?.(cur.since, cur.sha)) ?? 1;
    if (covered >= this.deps.groupSize() || this.current !== cur) {
      return { kind: 'busy' };
    }
    cur.controller.abort();
    return { kind: 'stopping', sha: cur.sha };
  }

  /** Runs every category against `sha`; 'stopped' when a landing bead stopped one (nothing of it is settled or filed). */
  private async pass(
    categories: readonly PassCategory[],
    sha: string,
    since: string | undefined,
  ): Promise<'stopped' | { failed: string[]; newFailures: string[] }> {
    const failed: string[] = [];
    const newFailures: string[] = [];
    for (const category of categories) {
      const controller = new AbortController();
      this.current = { sha, since, controller };
      let run: IntervalRun;
      try {
        run = await this.deps.run(sha, category, controller.signal);
      } finally {
        this.current = undefined;
      }
      if (controller.signal.aborted) {
        return 'stopped';
      }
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
        await this.deps.fileNew(category, fresh, sha, since, filingRunOf(run));
      }
    }
    return { failed, newFailures };
  }
}
