/**
 * Merge…'s confirmation wording (bw-rdcs.10, bw-puwb.2), shown by the decision screen's Merge button
 * (`DecisionPanel`/`decisionPanel.ts`, bw-btfj): names the [review] criteria count it approves.
 */
export function mergeConfirmText(id: string, reviewCount: number): string {
  const base = `Queue ${id} for the merge queue? It is re-checked on current main, squash-merged, pushed and closed.`;
  return reviewCount > 0 ? `Merging approves ${reviewCount} [review] criteri${reviewCount === 1 ? 'on' : 'a'}. ${base}` : base;
}
