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
