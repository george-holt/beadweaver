/**
 * What the bead panel's Runs list reads (bw-vezu): the run records that name the bead, and which commits of the other
 * runs on main contain the commit the bead merged as. No `vscode` import: the run directory and the git ancestry check are
 * passed in, so this is tested with a stand-in for each.
 */

import { META_MERGED_COMMIT } from '../dispatch/conventions';
import { listRuns, type RunRecord } from '../dispatch/runRecord';
import type { Issue } from '../backend/types';

export interface BeadRunsRead {
  records: RunRecord[];
  /** The commits among `records` that contain the bead's merged commit. */
  covered: Set<string>;
}

export interface BeadRunsDeps {
  /** The run directory (`runsDir`); undefined where there is no repo. */
  runsDir(): Promise<string | undefined>;
  /** Whether `ancestor` is reachable from `commit` (`git merge-base --is-ancestor`); a failure to ask reads as no. */
  isAncestor(ancestor: string, commit: string): Promise<boolean>;
}

/** How many distinct main commits are asked about: the newest, so a long-lived project's git is not walked for every old run. */
const MAX_COMMITS_CHECKED = 40;

const GATE = new Set(['verify', 'queue', 'batch']);

export async function readBeadRuns(deps: BeadRunsDeps, issue: Issue): Promise<BeadRunsRead> {
  const dir = await deps.runsDir().catch(() => undefined);
  const all = dir ? await listRuns(dir).catch((): RunRecord[] => []) : [];
  const merged = issue.metadata?.[META_MERGED_COMMIT];
  const covered = new Set<string>();
  if (typeof merged === 'string' && merged !== '') {
    const commits = [...new Set(all.filter((r) => !GATE.has(r.source) && !GATE.has(r.check) && r.commit).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map((r) => r.commit as string))].slice(0, MAX_COMMITS_CHECKED);
    for (const commit of commits) {
      if (await deps.isAncestor(merged, commit).catch(() => false)) {
        covered.add(commit);
      }
    }
  }
  // Only this bead's own runs, and the runs on main that covered its commit, go to the page.
  const records = all.filter((r) => r.beads.includes(issue.id) || (r.commit !== undefined && covered.has(r.commit)));
  return { records, covered };
}
