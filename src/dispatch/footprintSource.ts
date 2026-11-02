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
