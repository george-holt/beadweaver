/**
 * The bill per bead (bw-jmqz.3): what a dispatched bead cost, assembled from metadata and notes already
 * recorded elsewhere, never collected fresh. Every field but `humanInteractions` is undefined when its
 * source is absent; `humanInteractions` always has a value (0 when there were none) since it is a count
 * over the (always-present-or-empty) notes field, not a separate metadata key.
 */

import { Issue } from '../backend/types';
import { ANSWER_HEADING, SEND_BACK_HEADING } from '../views/inboxAnswer';
import { DispatchUsage } from './capacity';
import { META_DISPATCH_STARTED_AT, META_DISPATCH_USAGE, META_HANDOFF_AT, META_RETRY_COUNT } from './conventions';
import { CostTimeline, CostTimelineEntry, CostTimelineResult } from './costTimeline';

export interface Bill {
  /** Milliseconds from `dispatch_started_at` to `handoff_at`; undefined when either is missing or unparsable. */
  wallClockMs?: number;
  /** `dispatch_retry_count`; undefined when the metadata key is absent or not a number. */
  retries?: number;
  /** Notes `recordHumanNote` wrote (answer + send-back), counted by heading; 0 when there were none. */
  humanInteractions: number;
  /** `dispatch_usage`, parsed; undefined when absent or not a well-formed `DispatchUsage`. */
  usage?: DispatchUsage;
}

function parseTime(v: unknown): number | undefined {
  if (typeof v !== 'string' || v.trim() === '') {
    return undefined;
  }
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : t;
}

function wallClockOf(meta: Record<string, unknown> | undefined): number | undefined {
  const start = parseTime(meta?.[META_DISPATCH_STARTED_AT]);
  const end = parseTime(meta?.[META_HANDOFF_AT]);
  return start === undefined || end === undefined ? undefined : end - start;
}

function retriesOf(meta: Record<string, unknown> | undefined): number | undefined {
  const v = meta?.[META_RETRY_COUNT];
  if (typeof v === 'number') {
    return Number.isFinite(v) ? v : undefined;
  }
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
    return Number(v);
  }
  return undefined;
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let i = 0;
  while ((i = haystack.indexOf(needle, i)) !== -1) {
    count++;
    i += needle.length;
  }
  return count;
}

function humanInteractionsOf(notes: string | undefined): number {
  const text = notes ?? '';
  return countOccurrences(text, ANSWER_HEADING) + countOccurrences(text, SEND_BACK_HEADING);
}

/** bd metadata values are strings; accept an already-decoded value too (same rule as dispatch/verify.ts `decode`). */
function usageOf(meta: Record<string, unknown> | undefined): DispatchUsage | undefined {
  let v: unknown = meta?.[META_DISPATCH_USAGE];
  if (typeof v === 'string') {
    if (v.trim() === '') {
      return undefined;
    }
    try {
      v = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  if (typeof v !== 'object' || v === null || typeof (v as DispatchUsage).total_cost_usd !== 'number') {
    return undefined;
  }
  return v as DispatchUsage;
}

/** The bill for one bead (docs/design/conventions.md#bill): wall-clock, retries, human interactions, tokens and dollars. */
export function billOf(issue: Issue): Bill {
  return {
    wallClockMs: wallClockOf(issue.metadata),
    retries: retriesOf(issue.metadata),
    humanInteractions: humanInteractionsOf(issue.notes),
    usage: usageOf(issue.metadata),
  };
}

/** A relative difference threshold past which the reported and reconstructed totals are both shown (bw-uzkw.2 AC2). */
const DIFFER_THRESHOLD = 0.05;

export interface ModelSplitRow {
  model: string;
  calls: number;
  /** Sum of this model's priced entries only; `undefined` when every call on this model was unpriced. */
  costUsd: number | undefined;
  thinkingTokens: number;
}

export interface ToolCallRow {
  tool: string;
  /** The linked tool result's character length (`CostTimelineEntry.toolResultSize`): how much this one call added to context. */
  contextAdded: number;
  timestamp: string;
}

export interface ToolTurnsRow {
  tool: string;
  turns: number;
}

export interface WhyNumbers {
  kind: 'ok';
  /** The authoritative total: the reported total when every session has one, else the reconstructed total. */
  totalUsd: number | undefined;
  /** `true` when {@link totalUsd} came from reconstruction because at least one session has no cost-state row. */
  reconstructed: boolean;
  reportedUsd: number | undefined;
  reconstructedUsd: number;
  /** `true` when both totals are defined and differ by more than {@link DIFFER_THRESHOLD}. */
  totalsDiffer: boolean;
  modelSplit: ModelSplitRow[];
  totalThinkingTokens: number;
  totalOutputTokens: number;
  /** The five individual calls with the largest linked tool result, desc. */
  topTools: ToolCallRow[];
  turnsPerTool: ToolTurnsRow[];
  /** Sum of every session's own idle time; `undefined` when no session could compute one. */
  idleMs: number | undefined;
  sessionsCount: number;
  /** Sum of priced entries timestamped before `firstCommitAt`; `undefined` when `firstCommitAt` was not given. */
  spendBeforeFirstCommitUsd: number | undefined;
}

/** No per-call data (`timelines` absent/empty), one unreadable transcript version (never partial numbers), or the full breakdown. */
export type Why = { kind: 'none' } | { kind: 'unreadable'; version: string } | WhyNumbers;

function buildModelSplit(entries: CostTimelineEntry[]): ModelSplitRow[] {
  const byModel = new Map<string, { calls: number; costUsd: number; pricedCalls: number; thinkingTokens: number }>();
  for (const e of entries) {
    const row = byModel.get(e.model) ?? { calls: 0, costUsd: 0, pricedCalls: 0, thinkingTokens: 0 };
    row.calls += 1;
    row.thinkingTokens += e.thinkingTokens;
    if (e.costUsd !== undefined) {
      row.costUsd += e.costUsd;
      row.pricedCalls += 1;
    }
    byModel.set(e.model, row);
  }
  return [...byModel.entries()]
    .map(([model, r]) => ({ model, calls: r.calls, costUsd: r.pricedCalls > 0 ? r.costUsd : undefined, thinkingTokens: r.thinkingTokens }))
    .sort((a, b) => b.calls - a.calls);
}

function buildTurnsPerTool(entries: CostTimelineEntry[]): ToolTurnsRow[] {
  const byTool = new Map<string, number>();
  for (const e of entries) {
    if (e.toolName !== undefined) {
      byTool.set(e.toolName, (byTool.get(e.toolName) ?? 0) + 1);
    }
  }
  return [...byTool.entries()].map(([tool, turns]) => ({ tool, turns })).sort((a, b) => b.turns - a.turns);
}

/**
 * The Why section's numbers (bw-uzkw.2, docs/design/dispatch-views.md#why-section), read from one
 * {@link CostTimelineResult} per session the bead ever ran plus the bead branch's first commit time
 * (supplied by the caller; this module does no I/O of its own). Any one session reported
 * `{ kind: 'unreadable' }` makes the whole result unreadable, never a partial breakdown over the
 * sessions that did parse -- a format drift is reported, not silently worked around.
 */
export function whyOf(timelines: CostTimelineResult[] | undefined, firstCommitAt?: string): Why {
  if (timelines === undefined || timelines.length === 0) {
    return { kind: 'none' };
  }
  const unreadable = timelines.find((t) => t.kind === 'unreadable');
  if (unreadable) {
    return { kind: 'unreadable', version: (unreadable as { kind: 'unreadable'; version: string }).version };
  }
  const ok = timelines as CostTimeline[];
  const entries = ok.flatMap((t) => t.entries);

  const reconstructedUsd = ok.reduce((sum, t) => sum + t.aggregates.reconstructedTotalUsd, 0);
  const everyReported = ok.every((t) => t.aggregates.reportedTotalUsd !== undefined);
  const reportedUsd = everyReported ? ok.reduce((sum, t) => sum + (t.aggregates.reportedTotalUsd as number), 0) : undefined;
  const reconstructed = reportedUsd === undefined;
  const totalUsd = reportedUsd ?? reconstructedUsd;
  const totalsDiffer = reportedUsd !== undefined && Math.abs(reportedUsd - reconstructedUsd) / Math.max(reportedUsd, reconstructedUsd, Number.EPSILON) > DIFFER_THRESHOLD;

  const idleValues = ok.map((t) => t.aggregates.idleMs).filter((v): v is number => v !== undefined);
  const idleMs = idleValues.length > 0 ? idleValues.reduce((a, b) => a + b, 0) : undefined;

  const topTools = entries
    .filter((e): e is CostTimelineEntry & { toolResultSize: number } => e.toolResultSize !== undefined)
    .sort((a, b) => b.toolResultSize - a.toolResultSize)
    .slice(0, 5)
    .map((e) => ({ tool: e.toolName ?? 'unknown', contextAdded: e.toolResultSize, timestamp: e.timestamp }));

  const firstCommitMs = firstCommitAt === undefined ? undefined : Date.parse(firstCommitAt);
  const spendBeforeFirstCommitUsd =
    firstCommitMs === undefined || Number.isNaN(firstCommitMs)
      ? undefined
      : entries.filter((e) => e.costUsd !== undefined && Date.parse(e.timestamp) < firstCommitMs).reduce((sum, e) => sum + (e.costUsd as number), 0);

  return {
    kind: 'ok',
    totalUsd,
    reconstructed,
    reportedUsd,
    reconstructedUsd,
    totalsDiffer,
    modelSplit: buildModelSplit(entries),
    totalThinkingTokens: entries.reduce((sum, e) => sum + e.thinkingTokens, 0),
    totalOutputTokens: entries.reduce((sum, e) => sum + e.outputTokens, 0),
    topTools,
    turnsPerTool: buildTurnsPerTool(entries),
    idleMs,
    sessionsCount: ok.length,
    spendBeforeFirstCommitUsd,
  };
}
