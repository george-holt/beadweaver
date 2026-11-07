/** What Merge says it approves (bw-uvke.11). Pure of `vscode`, so the decision screen and tests share it. */

const plural = (n: number): string => `${n} decision${n === 1 ? '' : 's'}`;

/** The Merge confirm for a bead whose decision-review gate (human-before) holds `count` decisions; '' when there are none. */
export function mergeConfirmText(count: number): string {
  return count > 0 ? `Merging approves ${plural(count)}` : '';
}
