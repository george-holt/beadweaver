/**
 * The Focus mini-map (bw-uczr.9, docs/design/dispatch-views.md §9): classifies every open bead into
 * exactly one of focus / upstream / downstream / other relative to the centre bead, and groups them
 * by epic for the List mode. Built from the Dependencies/Focus/Matrix views' shared slice
 * (`dependencyViewModel.ts`'s `DependencyView`) so the mini-map can never disagree with those views
 * about which bead belongs to which epic or which dependency exists. Pure: no `vscode`, no DOM, no
 * elkjs -- the Map mode's own geometry is a webview concern, laid out lazily the same way
 * `depGraph.tsx` already does (`src/views/dependencyLayout.ts`'s `layoutBeads`).
 *
 * Unlike Focus's own walk (`focusModel.ts`'s `walkWaits`/`walkUnlocks`), this classification is not
 * hop-limited or capped: the mini-map is a map of the *whole* model, not a window onto it.
 */

import { DependencyView } from './dependencyViewModel';

/** The mini-map's own Map/List toggle (bw-uczr.9), remembered via `vscode.setState` the same way `centreView.ts`'s `Centre` is -- kept free of the DOM so it is unit-tested; the webview owns the click handler and the persisted state. */
export type MinimapMode = 'map' | 'list';

export const MINIMAP_MODES: ReadonlyArray<{ id: MinimapMode; label: string }> = [
  { id: 'map', label: 'Map' },
  { id: 'list', label: 'List' },
];

const MINIMAP_MODE_IDS: ReadonlySet<string> = new Set(MINIMAP_MODES.map((m) => m.id));

/** The mode to render with: a saved, still-valid choice; otherwise Map (an unknown or missing value falls back to it). */
export function restoreMinimapMode(saved: unknown): MinimapMode {
  return typeof saved === 'string' && MINIMAP_MODE_IDS.has(saved) ? (saved as MinimapMode) : 'map';
}

export type MinimapClass = 'focus' | 'upstream' | 'downstream' | 'other';

/**
 * A non-colour token per class (colour never the only signal, §5): `shape` is a CSS/class hook the
 * Map mode's marks draw from, `marker` is the glyph the List mode's rows carry (◀ upstream, ▶
 * downstream, ● focus -- `other` carries none: being unmarked is the fourth state, not a fifth glyph
 * the spec never asked for).
 */
export const MINIMAP_SHAPES: Record<MinimapClass, { shape: string; marker: string; label: string }> = {
  focus: { shape: 'circle', marker: '●', label: 'focus' },
  upstream: { shape: 'triangle-left', marker: '◀', label: 'upstream' },
  downstream: { shape: 'triangle-right', marker: '▶', label: 'downstream' },
  other: { shape: 'square', marker: '', label: 'everything else' },
};

export interface MinimapBead {
  id: string;
  title: string;
  icon: string;
  groupId: string;
  cls: MinimapClass;
}

export interface MinimapGroup {
  id: string;
  title: string;
  beads: MinimapBead[];
}

export interface MinimapView {
  centerId?: string;
  /** Every bead once, flat -- what the Map mode lays out. */
  beads: MinimapBead[];
  /** The same beads, grouped by epic (Other last) -- what the List mode renders. */
  groups: MinimapGroup[];
}

/**
 * `centerId`'s classification of every bead `dependencies` carries: itself is `focus`; everything
 * reachable by walking blockers (`dependencies.lines`, backwards) is `upstream`; everything
 * reachable by walking dependents (forwards) and not already `upstream` is `downstream`; the rest is
 * `other`. A line whose `from` is a whole-epic wait (an epic id, not a bead `dependencies` carries)
 * is skipped, same as `dependencyViewModel.ts`'s own `groupLines` aggregation. A bead on both sides of
 * a dependency cycle lands in `upstream`, not both -- the walk marks a node seen the first time it is
 * reached and never revisits it, so the four classes stay a strict partition (bw-uczr.9 AC1) even on a
 * cyclic fixture. `centerId` unset, or naming a bead `dependencies` does not carry, classifies every
 * bead `other`.
 */
export function classifyMinimap(dependencies: DependencyView, centerId: string | undefined): Map<string, MinimapClass> {
  const ids = new Set(dependencies.beads.map((b) => b.id));
  const blockersOf = new Map<string, string[]>();
  const dependentsOf = new Map<string, string[]>();
  for (const l of dependencies.lines) {
    if (!ids.has(l.from) || !ids.has(l.to)) {
      continue;
    }
    (blockersOf.get(l.to) ?? blockersOf.set(l.to, []).get(l.to)!).push(l.from);
    (dependentsOf.get(l.from) ?? dependentsOf.set(l.from, []).get(l.from)!).push(l.to);
  }
  const hasCenter = centerId !== undefined && ids.has(centerId);
  const walk = (next: Map<string, string[]>): Set<string> => {
    const seen = new Set<string>();
    if (!hasCenter) {
      return seen;
    }
    const stack = [...(next.get(centerId!) ?? [])];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (!seen.has(id) && id !== centerId) {
        seen.add(id);
        stack.push(...(next.get(id) ?? []));
      }
    }
    return seen;
  };
  const upstream = walk(blockersOf);
  const downstream = walk(dependentsOf);
  const out = new Map<string, MinimapClass>();
  for (const id of ids) {
    out.set(id, id === centerId ? 'focus' : upstream.has(id) ? 'upstream' : downstream.has(id) ? 'downstream' : 'other');
  }
  return out;
}

/** The mini-map's whole view: every bead classified and grouped by epic, Other last (the same order `dependencies.groups` already carries). */
export function buildMinimapView(dependencies: DependencyView, centerId: string | undefined): MinimapView {
  const cls = classifyMinimap(dependencies, centerId);
  const beads: MinimapBead[] = [...dependencies.beads]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((b) => ({ id: b.id, title: b.title, icon: b.look.icon, groupId: b.groupId, cls: cls.get(b.id)! }));
  const byGroup = new Map<string, MinimapBead[]>();
  for (const b of beads) {
    (byGroup.get(b.groupId) ?? byGroup.set(b.groupId, []).get(b.groupId)!).push(b);
  }
  return {
    centerId,
    beads,
    groups: dependencies.groups.map((g) => ({ id: g.id, title: g.title, beads: byGroup.get(g.id) ?? [] })),
  };
}
