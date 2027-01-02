/**
 * Which integration tests a handoff's check runs (bw-qhkb.5): the project's gate commands (compile and the unit tests)
 * always run, then only the host, git-bd, kit and tooling tests `scripts/select-tests.js` says the change reaches. The
 * selector reads the checkout (`VerifyWorkspace.selectTests`); this file turns its answer into the commands the rerun
 * runs and into the sentence the check shows the user at Merge: what ran, what was skipped and why. Pure.
 */

// bw-rhme: the shards' balancing, shared with `npm run test:integration:<i>` and `test:kit:<i>`.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { splitFiles } = require('../../scripts/shard-balance.js') as { splitFiles(tier: string, files: string[]): string[][] };

export type SelectedTier = 'host' | 'integration' | 'kit' | 'tooling';

/** `scripts/select-tests.js` `select`'s answer, plus how many tests each tier has (`counts`). */
export interface TestSelection {
  everything: boolean;
  everythingBecause: string[];
  selected: { file: string; tier: SelectedTier; reasons: string[] }[];
  counts: Record<SelectedTier, number>;
}

export interface SelectionPlan {
  /** Commands to run, in order. Empty when no integration test applies. */
  commands: string[];
  /** One sentence for the rerun check: what ran, what was skipped, and why. */
  detail: string;
}

const TIERS: SelectedTier[] = ['host', 'integration', 'tooling', 'kit'];

/** A selector that did not run: the same fail-safe as a change it cannot place, so nothing is skipped on a guess. */
export function failedSelection(why: string, counts: Record<SelectedTier, number>): TestSelection {
  return { everything: true, everythingBecause: [`the selector failed: ${why}`], selected: [], counts };
}

const base = (f: string): string => f.slice(f.lastIndexOf('/') + 1);

export function planSelection(sel: TestSelection): SelectionPlan {
  if (sel.everything) {
    // bw-vrcp: a change the selector cannot place (or a selector that failed) runs the gate commands alone. Running every
    // whole tier here took 14-35 minutes and hit the per-command time limit; the merge queue's post-merge check on main
    // and CI run the whole tiers, so a miss still surfaces there.
    return {
      commands: [],
      detail: `integration tests not run (only compile and the unit tests): the change could not be placed: ${sel.everythingBecause.slice(0, 3).join('; ')}${sel.everythingBecause.length > 3 ? ` (+${sel.everythingBecause.length - 3} more)` : ''}; the whole integration, scripts and kit runs happen after landing on main`,
    };
  }
  const commands: string[] = [];
  const ran: string[] = [];
  const skipped: string[] = [];
  for (const tier of TIERS) {
    const files = sel.selected.filter((s) => s.tier === tier).map((s) => s.file);
    const total = sel.counts[tier];
    if (files.length > 0) {
      const groups = splitFiles(tier, files);
      commands.push(...groups.map((g) => `node scripts/run-selected.js ${tier} ${g.join(' ')}`));
      ran.push(`${tier} ${files.length} of ${total} (${files.slice(0, 5).map(base).join(', ')}${files.length > 5 ? `, +${files.length - 5} more` : ''})${groups.length > 1 ? ` in ${groups.length} commands` : ''}`);
    }
    if (total - files.length > 0) {
      skipped.push(`${tier} ${total - files.length}`);
    }
  }
  const why = 'no changed file reaches them';
  if (commands.length === 0) {
    return { commands, detail: `no integration tests selected: ${why} (skipped ${skipped.join(', ') || 'none'})` };
  }
  return { commands, detail: `integration tests selected by what the change reaches, ran ${ran.join('; ')}; skipped ${skipped.join(', ') || 'none'} (${why})` };
}
