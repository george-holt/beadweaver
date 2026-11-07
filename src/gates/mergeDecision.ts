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
  /** The gate has a `decision-review` entry for this bead (bw-uvke.11): verify finds the decision entries its diff adds. */
  decisionReview?: { mode: 'human-before' | 'human-after' };
}

/** What is written to `gate_decision`. */
export interface GateDecisionRecord {
  gate: 'merge';
  mode: MergeGateDecision['mode'];
  layer: GateSource;
  rule: string;
  /** Titles of the decision entries the bead's diff adds or edits (bw-uvke.11); absent when there are none. */
  decisions?: string[];
  /** The decision-review mode that applied to `decisions`. */
  decisionMode?: 'human-before' | 'human-after';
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
    // A decision-review human-after rule with decisions to review lands the bead into Review too (bw-uvke.11).
    const reviewsDecisions = d?.decisionMode === 'human-after' && (d.decisions ?? []).length > 0;
    return d && d.gate === 'merge' && (d.mode === 'human-after' || reviewsDecisions) ? (d as GateDecisionRecord) : undefined;
  } catch {
    return undefined;
  }
}

/** The decision titles `gate_decision` records for `issue` (bw-uvke.11); [] when none or unreadable. */
export function recordedDecisionsOf(issue: { metadata?: Record<string, unknown> }): string[] {
  const raw = issue.metadata?.[META_GATE_DECISION];
  try {
    const d = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<GateDecisionRecord> | undefined;
    return Array.isArray(d?.decisions) ? d!.decisions.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

/** The record `gate_decision` carries for `d`. */
export function decisionRecord(d: MergeGateDecision): GateDecisionRecord {
  return { gate: 'merge', mode: d.mode, layer: d.layer, rule: d.rule };
}
