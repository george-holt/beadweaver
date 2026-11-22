/**
 * Where a bead's footprint comes from (docs/design/conventions.md#footprints). Pure; no I/O.
 * Never imported by eligibility.ts (guard bw-tvqe.8): footprints are advisory input for
 * scheduling, not a launch rule.
 *
 * Precedence: measured (the bead branch's changed files, the caller's `git diff --name-only
 * main...bead/<id>`) > declared `metadata.footprint` > the description's `Footprint:` line > none.
 */
import type { Issue } from '../backend/types';
import { META_FOOTPRINT } from './conventions';
import { parseFootprint } from './footprint';

/** The git reads `BranchFilesCache` needs; extension.ts supplies them (each is one process spawn). */
export interface BranchGit {
  /** Every `bead/<id>` branch tip, as bead id -> sha, in one command. */
  tips(): Promise<ReadonlyMap<string, string>>;
  /** The files `bead/<id>` changed against main. */
  diff(id: string): Promise<string[]>;
}

/**
 * A bead branch's changed files, cached by the branch tip (bw-szyr.1): a wait-queue pass over hundreds of queued beads
 * and a dozen running ones spawns git for a branch only when its tip moved since the last diff, plus one command per
 * pass for the tips. `beginPass` forgets the tips read for the previous pass; the files stay cached.
 */
export class BranchFilesCache {
  private readonly files = new Map<string, { tip: string; files: string[] }>();
  private tips: Promise<ReadonlyMap<string, string>> | undefined;

  constructor(private readonly git: BranchGit) {}

  /** Branches resolved in the current pass: asked again in it, they are answered without another read. */
  private readonly resolved = new Set<string>();

  beginPass(): void {
    this.tips = undefined;
    this.resolved.clear();
  }

  async branchFiles(id: string): Promise<string[]> {
    const files = await this.resolve(id);
    this.resolved.add(id);
    return files;
  }

  private async resolve(id: string): Promise<string[]> {
    const cached = this.files.get(id);
    if (cached !== undefined && this.resolved.has(id)) {
      return cached.files;
    }
    // The first diff of a branch needs no tip read: it is read on the next pass, when there is something to compare.
    if (cached === undefined) {
      const files = await this.git.diff(id);
      this.files.set(id, { tip: '', files });
      return files;
    }
    this.tips ??= this.git.tips();
    const tip = (await this.tips).get(id);
    if (tip === undefined) {
      this.files.delete(id);
      return [];
    }
    if (cached.tip === '') {
      // Adopt the tip: the footprint is advisory, and a branch that moved in the gap is re-diffed on its next move.
      cached.tip = tip;
      return cached.files;
    }
    if (cached.tip !== tip) {
      const files = await this.git.diff(id);
      this.files.set(id, { tip, files });
      return files;
    }
    return cached.files;
  }
}

/** The bead's footprint as path globs; `[]` when nothing is declared or measured. */
export function footprintOf(
  issue: Pick<Issue, 'description' | 'metadata'>,
  branchFiles?: readonly string[],
): string[] {
  const measured = (branchFiles ?? []).map((f) => f.trim()).filter((f) => f !== '');
  if (measured.length > 0) {
    return measured;
  }
  const declared = parseFootprint(issue.metadata?.[META_FOOTPRINT]);
  if (declared.ok) {
    return declared.globs;
  }
  return footprintFromDescription(issue.description);
}

/**
 * Paths on the description's `Footprint:` line: comma-separated, ending at the first sentence
 * end (a `.` before whitespace or the end of the line), so trailing prose such as
 * "No src/ changes." is ignored. Entries that parseFootprint rejects drop the whole line.
 */
export function footprintFromDescription(description: string | undefined): string[] {
  const m = /^\s*footprint:[ \t]*(.*)$/im.exec(description ?? '');
  if (!m) {
    return [];
  }
  const list = m[1].split(/\.(?=\s|$)/)[0];
  const paths = list
    .split(',')
    .map((p) => p.trim().replace(/^`|`$/g, ''))
    .filter((p) => p !== '' && !/\s/.test(p));
  const parsed = parseFootprint(paths);
  return parsed.ok ? parsed.globs : [];
}
