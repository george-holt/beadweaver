/**
 * Areas (bw-uvke.3): which part of the product a bead is in. Pure; no I/O.
 *
 * `areas` is the settings key `{name: {paths?: globs, labels?: string[]}}`. A bead is in an area when
 * it carries one of the area's labels, or any of its `files` matches one of the area's globs.
 *
 * `files` comes from `footprintOf` (src/dispatch/footprintSource.ts): before work exists it is the
 * declared footprint (globs); at Merge it is the measured diff (paths), so a bead cannot escape an
 * area's gate by declaring a narrow footprint. The matcher is `globsOverlap` from
 * src/dispatch/footprint.ts: it fits because `files` may be globs (a declared footprint) as well as
 * paths, and "could some path be matched by both" is the right question for both.
 */
import { globsOverlap } from '../dispatch/footprint';

export interface AreaDef {
  paths?: string[];
  labels?: string[];
}
export type AreaDefs = Record<string, AreaDef>;

/** Names of the areas the bead is in, in the order `areas` declares them. */
export function areasOf(
  bead: { labels?: readonly string[] },
  files: readonly string[],
  areas: AreaDefs | undefined,
): string[] {
  const labels = bead.labels ?? [];
  const out: string[] = [];
  for (const [name, def] of Object.entries(areas ?? {})) {
    const byLabel = (def.labels ?? []).some((l) => labels.includes(l));
    const byPath = (def.paths ?? []).some((g) => files.some((f) => globsOverlap(f, g)));
    if (byLabel || byPath) {
      out.push(name);
    }
  }
  return out;
}
