/**
 * Culprit bisect (bw-zwmx.1): after an interval run goes red, the commit in (red_main_since, red_main_commit]
 * that first made each failing test fail, found by binary search over main's first-parent commits. A step runs
 * the same interval commands in a clean checkout and is bad iff the test's title is in `failureTitles`; results
 * are cached per commit so several failing titles share runs. No reruns and no confidence threshold: gate
 * correctness is the gate author's job (docs/decisions.md, "A red post-merge gate's response..."). The culprit is
 * mapped to its bead through `merged_commit` and recorded on the red-main bead. No `vscode` import.
 */

import { execFile } from 'child_process';
import { IssueBackend } from '../backend/types';
import { META_CULPRIT_BEAD, META_CULPRIT_COMMIT, META_MERGED_COMMIT } from './conventions';
import { failureTitles, IntervalRun, META_RED_COMMIT, META_RED_SINCE, META_RED_TEST } from './intervalChecks';

export interface BisectDeps {
  /** First-parent commits of `main` after `since` up to and including `until`, oldest first. */
  commits(since: string, until: string): Promise<readonly string[]>;
  /** The interval commands run against `sha` in a clean checkout. */
  run(sha: string, commands: readonly string[]): Promise<IntervalRun>;
}

/**
 * For each title, the first commit in (`since`, `until`] at which it fails, or undefined when the range is empty.
 * `since` is known good and `until` known bad, so `until` is never run. One run per commit however many titles share it.
 */
export async function bisectCulprits(
  deps: BisectDeps,
  commands: readonly string[],
  since: string,
  until: string,
  titles: readonly string[],
): Promise<Map<string, string | undefined>> {
  const commits = await deps.commits(since, until);
  const cache = new Map<string, Promise<string[]>>();
  const failingAt = (sha: string) => {
    let hit = cache.get(sha);
    if (!hit) {
      hit = deps.run(sha, commands).then(failureTitles);
      cache.set(sha, hit);
    }
    return hit;
  };
  const found = new Map<string, string | undefined>();
  for (const title of titles) {
    let good = -1; // index of the last commit known good (-1: `since`)
    let bad = commits.length - 1; // index of the first commit known bad
    while (bad - good > 1) {
      const mid = good + Math.floor((bad - good) / 2);
      if ((await failingAt(commits[mid])).includes(title)) {
        bad = mid;
      } else {
        good = mid;
      }
    }
    found.set(title, commits[bad]);
  }
  return found;
}

export type CulpritBackend = Pick<IssueBackend, 'list' | 'setMetadata'>;

/**
 * Bisects the open red-main beads for `titles` that carry a range and no culprit yet, and records `culprit_commit`
 * on each, plus `culprit_bead` when a bead's `merged_commit` is that commit. A bead with no `red_main_since` is
 * not bisected (nothing to search); a commit no bead landed is recorded without `culprit_bead`.
 */
export async function locateCulprits(backend: CulpritBackend, deps: BisectDeps, commands: readonly string[], titles: readonly string[]): Promise<void> {
  const all = await backend.list();
  const open = all.filter((i) => i.status !== 'closed');
  const targets = titles
    .map((title) => open.find((i) => i.metadata?.[META_RED_TEST] === title))
    .filter((i): i is NonNullable<typeof i> => i !== undefined)
    .filter((i) => !i.metadata?.[META_CULPRIT_COMMIT] && i.metadata?.[META_RED_SINCE] && i.metadata?.[META_RED_COMMIT]);
  // Beads filed together share a range (one interval run); group so each range is bisected once.
  const byRange = new Map<string, typeof targets>();
  for (const t of targets) {
    const key = `${t.metadata?.[META_RED_SINCE]}..${t.metadata?.[META_RED_COMMIT]}`;
    byRange.set(key, [...(byRange.get(key) ?? []), t]);
  }
  for (const group of byRange.values()) {
    const since = String(group[0].metadata?.[META_RED_SINCE]);
    const until = String(group[0].metadata?.[META_RED_COMMIT]);
    const found = await bisectCulprits(deps, commands, since, until, group.map((g) => String(g.metadata?.[META_RED_TEST])));
    for (const bead of group) {
      const commit = found.get(String(bead.metadata?.[META_RED_TEST]));
      if (!commit) {
        continue;
      }
      await backend.setMetadata(bead.id, META_CULPRIT_COMMIT, commit);
      const landed = all.find((i) => i.metadata?.[META_MERGED_COMMIT] === commit);
      if (landed) {
        await backend.setMetadata(bead.id, META_CULPRIT_BEAD, landed.id);
      }
    }
  }
}

/** `BisectDeps.commits` over git: `git rev-list --first-parent --reverse since..until` in `repo`. */
export function gitCommits(repo: string): BisectDeps['commits'] {
  return (since, until) =>
    new Promise((resolve, reject) => {
      execFile('git', ['rev-list', '--first-parent', '--reverse', `${since}..${until}`], { cwd: repo, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout) =>
        err ? reject(err) : resolve(stdout.split('\n').filter(Boolean)),
      );
    });
}
