/**
 * The Merge gate's decision shape (bw-uvke.7), with no I/O and no settings reading, so `verify.ts` (which a webview
 * bundle also reaches) can write a decision without pulling the node-only settings readers in. `mergeGate.ts` decides.
 */

import type { AiReviewPlan } from '../dispatch/aiReview';
import type { GateSource, ResolvedEntry } from './policy';

/** The bead metadata key a gate outcome is written to. */
export const META_GATE_DECISION = 'gate_decision';

export interface MergeGateDecision {
  /** True: queue for merge with no human. False: hold at Ready to merge. */
  queue: boolean;
  /** What the gate is set to for this bead. `human-after` queues with no human and lands into Review (bw-uvke.9). */
  mode: 'human-before' | 'human-after' | 'automatic' | 'sampled';
  /** The settings layer the deciding rule came from. */
  layer: GateSource;
  /** The deciding rule in words, e.g. `human automatic when {"type":["bug"]}`. */
  rule: string;
  /** The gate has an `ai-review` entry for this bead (bw-uvke.10): verify runs the review and may hold the bead for it. */
  aiReview?: AiReviewPlan;
}

/** What is written to `gate_decision`. */
export interface GateDecisionRecord {
  gate: 'merge';
  mode: MergeGateDecision['mode'];
  layer: GateSource;
  rule: string;
}

export function ruleOf(e: ResolvedEntry): string {
  const what = e.check ? `${e.type}:${e.check}` : e.type;
  const mode = e.mode === 'sampled' ? `sampled 1 in ${e.sample}` : e.mode;
  return `${what} ${mode}${e.when ? ` when ${JSON.stringify(e.when)}` : ''}`;
}

/** The `gate_decision` record on `issue` when the Merge gate queued it under a human-after rule (bw-uvke.9); else undefined. */
export function humanAfterDecisionOf(issue: { metadata?: Record<string, unknown> }): GateDecisionRecord | undefined {
  const raw = issue.metadata?.[META_GATE_DECISION];
  try {
    const d = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<GateDecisionRecord> | undefined;
    return d && d.gate === 'merge' && d.mode === 'human-after' ? (d as GateDecisionRecord) : undefined;
  } catch {
    return undefined;
  }
}

/** The record `gate_decision` carries for `d`. */
export function decisionRecord(d: MergeGateDecision): GateDecisionRecord {
  return { gate: 'merge', mode: d.mode, layer: d.layer, rule: d.rule };
}
