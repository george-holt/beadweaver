/**
 * The Merge gate (bw-uvke.7): what happens to a bead whose verify passed. Pure of `vscode`; reads only through `effectiveGates`.
 *
 * The decision comes from the gate's `human` entries (the validation a person does at Merge):
 * - `human-before` (the default) holds the bead at Ready to merge (`dispatch-needs-merge`) for a person to merge.
 * - `automatic` queues it for merge (`dispatch-merging`) with no human verb.
 * - `sampled` (1 in N) holds the beads a stable pick of their id selects and queues the rest.
 * - `human-after` is G9 (bw-uvke.9): until it is built it holds like `human-before`, never queues.
 * `check` entries are the validations table's `bead.merge-gate` runs; they are verify's own and stay as they are. A bead
 * with [review] criteria is never queued without a human (verify.ts), since Merge is what approves them.
 */

import type { Issue } from '../backend/types';
import type { ReadSettingsInput } from '../settings/settingsLayers';
import { stablePick } from './launchGate';
import { ruleOf, type MergeGateDecision } from './mergeDecision';
import type { ResolvedGate } from './policy';
import { effectiveGates } from './readPolicy';

export { decisionRecord, META_GATE_DECISION, type GateDecisionRecord, type MergeGateDecision } from './mergeDecision';

/** The decision for `bead` under the resolved merge gate `gate`. */
export function mergeGateDecision(bead: Pick<Issue, 'id'>, gate: ResolvedGate): MergeGateDecision {
  const human = gate.entries.filter((e) => e.type === 'human');
  const holding = human.find((e) => e.mode === 'human-before' || e.mode === 'human-after' || (e.mode === 'sampled' && stablePick(bead.id, e.sample ?? 1)));
  if (holding) {
    return { queue: false, mode: holding.mode === 'sampled' ? 'sampled' : 'human-before', layer: holding.layer, rule: ruleOf(holding) };
  }
  const releasing = human[0];
  if (releasing) {
    return { queue: true, mode: releasing.mode === 'sampled' ? 'sampled' : 'automatic', layer: releasing.layer, rule: ruleOf(releasing) };
  }
  // No human entry at all (a layer that listed only checks): today's behaviour, a person merges.
  return { queue: false, mode: 'human-before', layer: 'default', rule: 'human human-before' };
}

/** The decision function verify takes: the effective merge gate over the settings layers, the bead and its measured diff. */
export type MergeGateReader = (bead: Issue, changedFiles: readonly string[]) => MergeGateDecision;

export function mergeGateReader(source: ReadSettingsInput): MergeGateReader {
  return (bead, files) => mergeGateDecision(bead, effectiveGates(source, bead, files).policy.merge);
}
