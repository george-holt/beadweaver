/**
 * The cockpit event log (bw-vayz.1, contract in docs/design/conventions.md): one bead comment per
 * event, a fixed prefix plus single-line versioned JSON. Comments rather than metadata because they
 * are append-only (no lost update between writers) and metadata is overwritten per verify and
 * stripped at close (bw-wcph).
 */

import { BeadComment, IssueBackend } from '../backend/types';
import type { ReconcileKind } from './reconcile';

export const EVENT_PREFIX = 'bw-event ';
export const EVENT_VERSION = 1;

export type StateEventTo = 'needs-merge' | 'failed' | 'needs-input' | 'merged';

/** What a caller records; `v` and `at` are added when it is written. */
export type BeadEvent =
  /** A human verb from the cockpit; `prompted`: the bead was in Needs You when it was used. */
  | { kind: 'verb'; name: string; prompted: boolean }
  /** The reconciler applied a repair. */
  | { kind: 'reconcile'; rule: ReconcileKind }
  /** One verify attempt; `failed` names the failed checks. */
  | { kind: 'verify'; attempt: number; passed: boolean; failed: string[] }
  /** The launcher slung the bead: a session was started for it. */
  | { kind: 'sling' }
  /** The bead reached a dispatch state. */
  | { kind: 'state'; to: StateEventTo }
  /** A stale or missing `node_modules` was repaired with `npm ci` (bw-ayun); `ok: false` means the install itself failed. */
  | { kind: 'dependency-repair'; context: 'verify' | 'session'; ok: boolean; detail: string }
  /** The merge queue auto-resolved a rebase conflict in `files` before landing (bw-hvjk); the bead's own `auto_resolved_conflict` metadata carries the same files. */
  | { kind: 'conflict-resolved'; files: string[] };

export type StoredEvent = BeadEvent & { v: typeof EVENT_VERSION; at: string };

const KINDS = new Set(['verb', 'sling', 'reconcile', 'verify', 'state', 'dependency-repair', 'conflict-resolved']);

export function formatEvent(event: BeadEvent, at: string): string {
  return `${EVENT_PREFIX}${JSON.stringify({ v: EVENT_VERSION, at, ...event })}`;
}

/** The event a comment carries, or undefined for any other comment, malformed JSON, or an unknown version or kind. */
export function parseEvent(text: string): StoredEvent | undefined {
  if (!text.startsWith(EVENT_PREFIX)) {
    return undefined;
  }
  let body: unknown;
  try {
    body = JSON.parse(text.slice(EVENT_PREFIX.length));
  } catch {
    return undefined;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return undefined;
  }
  const b = body as Record<string, unknown>;
  if (b.v !== EVENT_VERSION || typeof b.at !== 'string' || typeof b.kind !== 'string' || !KINDS.has(b.kind)) {
    return undefined;
  }
  return body as StoredEvent;
}

export function eventsFromComments(comments: BeadComment[]): StoredEvent[] {
  return comments.flatMap((c) => parseEvent(c.text) ?? []);
}

/** What a producer needs of the writer: `EventLog` satisfies it, and `record` never rejects. */
export interface EventSink {
  record(id: string, event: BeadEvent): Promise<void>;
}

export interface EventLogDeps {
  log: (line: string) => void;
  now: () => number;
}

/** Writes events. `record` never rejects: a failed write is logged and the recorded action carries on. */
export class EventLog {
  constructor(
    private readonly backend: Pick<IssueBackend, 'addComment'>,
    private readonly deps: EventLogDeps,
  ) {}

  async record(id: string, event: BeadEvent): Promise<void> {
    try {
      await this.backend.addComment(id, formatEvent(event, new Date(this.deps.now()).toISOString()));
    } catch (err) {
      try {
        this.deps.log(`event log: could not record ${event.kind} event on ${id}: ${err instanceof Error ? err.message : String(err)}`);
      } catch {
        // Logging must not fail the action either.
      }
    }
  }
}
