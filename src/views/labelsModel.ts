/**
 * The cockpit's user labels (bw-mxvu): which labels exist and how many beads carry each. Only user labels
 * (`isSystemLabel` is the rule): the dispatcher's own labels are state words elsewhere, never a thing to browse.
 * No `vscode` import, so the Browse quick pick and the form's suggestions are unit-testable.
 */

import { userLabels } from '../dispatch/conventions';

export interface LabelCount {
  label: string;
  count: number;
}

/** Every user label on `issues` with the number of beads carrying it, most-used first, ties alphabetical. */
export function labelCounts(issues: readonly { labels?: readonly string[] }[]): LabelCount[] {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    for (const label of new Set(userLabels(issue.labels))) {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  return [...counts.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** The Browse Labels quick pick's rows: each user label with its bead count, in `labelCounts` order. */
export function labelPickItems(issues: readonly { labels?: readonly string[] }[]): { label: string; description: string }[] {
  return labelCounts(issues).map((c) => ({ label: c.label, description: `${c.count} ${c.count === 1 ? 'bead' : 'beads'}` }));
}

/** The names alone, alphabetical: what the bead form offers to pick from. */
export function knownLabelNames(issues: readonly { labels?: readonly string[] }[]): string[] {
  return labelCounts(issues)
    .map((c) => c.label)
    .sort((a, b) => a.localeCompare(b));
}
