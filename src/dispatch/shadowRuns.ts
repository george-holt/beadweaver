/**
 * Shadow heavy-tier runs after merge (bw-atnb; Experiment 2 of docs/drafts/test-placement/decision.md): once the
 * merge queue has landed a bead, the heavy tiers whose area its changes touch run on a clean checkout of its squash
 * commit, in the background, one merge at a time. Nothing waits on them and nothing reads their result back into the
 * queue: they only add lines to the shared run log, tagged `source`/`scope` `shadow` with the bead id, for the week's
 * report (`scripts/shadow-report.js`). Which tiers, and their paths, come from the project settings file's
 * `shadowTiers`; none configured, the default, turns them off. Pure, no `vscode` import.
 */

import type { RunTag } from './verifyWorkspace';

/** One heavy tier: `command` runs in the clean checkout when any changed path is under one of `paths`. */
export interface ShadowTier {
  tier: string;
  command: string;
  /** Path prefixes (forward slashes, repo-relative); one starting with `!` excludes what is under it. */
  paths: string[];
}

export const SHADOW = 'shadow';

/** The run-log tag a shadow run of `bead` carries: `source` and `scope` both `shadow`. */
export function shadowTag(bead: string): RunTag {
  return { source: SHADOW, beads: [bead], scope: SHADOW };
}

/**
 * Whether some path of `changed` is under one of `paths` (prefixes, forward slashes, repo-relative; one starting with
 * `!` excludes what is under it). Shared by shadow tiers and the gate's path-conditional commands (bw-zgdn).
 */
export function touchesPaths(changed: readonly string[], paths: readonly string[]): boolean {
  const include = paths.filter((p) => !p.startsWith('!'));
  const exclude = paths.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
  return changed.some((raw) => {
    const f = raw.replace(/\\/g, '/');
    return include.some((p) => f.startsWith(p)) && !exclude.some((p) => f.startsWith(p));
  });
}

/** The tiers of `tiers`, in their configured order, that some path of `changed` selects. */
export function selectShadowTiers(changed: readonly string[], tiers: readonly ShadowTier[]): ShadowTier[] {
  return tiers.filter((t) => touchesPaths(changed, t.paths));
}

export interface ShadowRunsDeps {
  /** Read at each run, so a settings edit applies to the next merge. */
  tiers(): readonly ShadowTier[];
  /** The repo-relative paths `commit` changed against its parent. */
  changedFiles(commit: string): Promise<string[]>;
  /** Run `commands` in a clean checkout of `commit`, with `tag`'s run-log env (`verifyWorkspace.ts` `runInCleanCheckout`). */
  run(commit: string, commands: readonly string[], tag: RunTag): Promise<{ failedCommands: string[] }>;
  /** A line per merge that ran tiers, or whose run could not start. */
  report?(message: string): void;
}

export class ShadowRuns {
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly deps: ShadowRunsDeps) {}

  /**
   * Queue the shadow runs for `bead`'s squash `commit` behind any still going, and return at once: never throws,
   * never waits. A failure anywhere (the diff, the checkout, a tier) is reported and the next merge's run goes ahead.
   */
  enqueue(bead: string, commit: string): void {
    this.chain = this.chain.then(() =>
      this.one(bead, commit).catch((e: unknown) => this.deps.report?.(`shadow run for ${bead} at ${commit} did not run: ${e instanceof Error ? e.message : String(e)}`)),
    );
  }

  /** Settles once every queued run has finished. */
  idle(): Promise<void> {
    return this.chain;
  }

  private async one(bead: string, commit: string): Promise<void> {
    const tiers = this.deps.tiers();
    if (tiers.length === 0) {
      return;
    }
    const selected = selectShadowTiers(await this.deps.changedFiles(commit), tiers);
    if (selected.length === 0) {
      return;
    }
    const { failedCommands } = await this.deps.run(commit, selected.map((t) => t.command), shadowTag(bead));
    const failed = selected.filter((t) => failedCommands.includes(t.command)).map((t) => t.tier);
    const passed = selected.filter((t) => !failedCommands.includes(t.command)).map((t) => t.tier);
    this.deps.report?.(
      `shadow run for ${bead} at ${commit}: ${[failed.length ? `tiers ${failed.join(', ')} failed` : '', passed.length ? `tiers ${passed.join(', ')} passed` : ''].filter(Boolean).join('; ')}`,
    );
  }
}
