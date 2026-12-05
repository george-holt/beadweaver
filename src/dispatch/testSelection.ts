/**
 * Which integration tests a handoff's check runs (bw-qhkb.5): the project's gate commands (compile and the unit tests)
 * always run, then only the host, git-bd, kit and tooling tests `scripts/select-tests.js` says the change reaches. The
 * selector reads the checkout (`VerifyWorkspace.selectTests`); this file turns its answer into the commands the rerun
 * runs and into the sentence the check shows the user at Merge: what ran, what was skipped and why. Pure.
 */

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

/** The whole-tier commands: what runs when the change cannot be placed (`npm run test:integration-host` and the rest). */
const WHOLE_TIER: Record<SelectedTier, string> = {
  host: 'npm run test:integration-host',
  integration: 'npm run test:integration',
  tooling: 'npm run test:scripts',
  kit: 'npm run test:kit',
};

const base = (f: string): string => f.slice(f.lastIndexOf('/') + 1);

/**
 * `alreadyRan` is the base list the check ran first: a planned command that is in it is not planned again (bw-fubm: the
 * configured commands already end with `npm run test:integration-host`, and the whole-tier list added it a second time).
 */
export function planSelection(sel: TestSelection, alreadyRan: readonly string[] = []): SelectionPlan {
  if (sel.everything) {
    return {
      commands: TIERS.map((t) => WHOLE_TIER[t]).filter((c) => !alreadyRan.includes(c)),
      detail: `every integration test ran, because the change could not be placed: ${sel.everythingBecause.slice(0, 3).join('; ')}${sel.everythingBecause.length > 3 ? ` (+${sel.everythingBecause.length - 3} more)` : ''}`,
    };
  }
  const commands: string[] = [];
  const ran: string[] = [];
  const skipped: string[] = [];
  for (const tier of TIERS) {
    const files = sel.selected.filter((s) => s.tier === tier).map((s) => s.file);
    const total = sel.counts[tier];
    if (files.length > 0) {
      commands.push(`node scripts/run-selected.js ${tier} ${files.join(' ')}`);
      ran.push(`${tier} ${files.length} of ${total} (${files.slice(0, 5).map(base).join(', ')}${files.length > 5 ? `, +${files.length - 5} more` : ''})`);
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
