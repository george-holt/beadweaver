/**
 * The Gates page's scope (bw-uvke.5): the whole project, one area, or one bead. Pure of `vscode`.
 *
 * A scope is a string: `project`, `area:<name>` or `bead:<id>`. The policy for it is `effectiveGates`: the project
 * has no bead facts; an area is that area alone; a bead has its type, labels, `[review]` criteria, `gate_override`
 * and the areas its footprint falls in.
 */

import type { Issue } from '../backend/types';
import { footprintOf } from '../dispatch/footprintSource';
import type { ReadSettingsInput } from '../settings/settingsLayers';
import { effectiveGates, type EffectiveGates } from './readPolicy';

/** One choice in the scope picker. */
export interface ScopeChoice {
  value: string;
  label: string;
  group: 'project' | 'area' | 'bead';
}

export const PROJECT_SCOPE = 'project';

/** How many open beads the picker lists, most recently listed first. */
const MAX_BEADS = 50;

export function scopeChoices(source: ReadSettingsInput, beads: readonly Issue[]): ScopeChoice[] {
  const areas = Object.keys(effectiveGates(source).areas);
  return [
    { value: PROJECT_SCOPE, label: 'The whole project', group: 'project' },
    ...areas.map((a): ScopeChoice => ({ value: `area:${a}`, label: a, group: 'area' })),
    ...beads.filter((b) => b.status !== 'closed').slice(0, MAX_BEADS).map((b): ScopeChoice => ({ value: `bead:${b.id}`, label: `${b.id} ${b.title}`, group: 'bead' })),
  ];
}

/** The effective policy for `scope`; an unknown area or bead falls back to the whole project. */
export function effectiveForScope(source: ReadSettingsInput, scope: string, beads: readonly Issue[]): EffectiveGates {
  if (scope.startsWith('area:')) {
    const name = scope.slice('area:'.length);
    if (name in effectiveGates(source).areas) { return effectiveGates(source, undefined, [], [name]); }
  } else if (scope.startsWith('bead:')) {
    const bead = beads.find((b) => b.id === scope.slice('bead:'.length));
    if (bead) { return effectiveGates(source, bead, footprintOf(bead)); }
  }
  return { ...effectiveGates(source), wholeProject: true };
}
