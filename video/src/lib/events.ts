/**
 * Loader/validator for a shot's events.json and recording-meta.json.
 * Source: epic bw-vzhd description, "Footage contract".
 */

export const EVENT_KINDS = [
  'dispatched',
  'running',
  'needs-input',
  'conflict',
  'conflict-resolved',
  'verify-pass',
  'verify-fail',
  'merged',
] as const;

export type EventKind = (typeof EVENT_KINDS)[number];

export interface TimelapseEvent {
  /** Seconds since recording start (RecordingMeta.recordingStart). */
  t: number;
  kind: EventKind;
  beadId: string;
}

export interface RecordingMeta {
  /** ISO 8601 timestamp of the moment the recording's t=0 corresponds to. */
  recordingStart: string;
}

function describe(value: unknown): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

function parseEvent(raw: unknown, index: number): TimelapseEvent {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`events.json: event ${index} must be an object`);
  }
  const event = raw as Record<string, unknown>;

  if (typeof event.t !== 'number' || !Number.isFinite(event.t)) {
    throw new Error(`events.json: event ${index} has a non-numeric t (${describe(event.t)})`);
  }
  if (event.t < 0) {
    throw new Error(`events.json: event ${index} has a negative t (${event.t})`);
  }
  if (typeof event.kind !== 'string' || !(EVENT_KINDS as readonly string[]).includes(event.kind)) {
    throw new Error(`events.json: event ${index} has an unknown kind (${describe(event.kind)})`);
  }
  if (typeof event.beadId !== 'string' || event.beadId.length === 0) {
    throw new Error(`events.json: event ${index} is missing beadId`);
  }

  return { t: event.t, kind: event.kind as EventKind, beadId: event.beadId };
}

/** Validates a parsed events.json payload and returns it sorted by t. */
export function parseEventLog(raw: unknown): TimelapseEvent[] {
  if (!Array.isArray(raw)) {
    throw new Error('events.json: expected an array of events');
  }
  const events = raw.map((item, index) => parseEvent(item, index));
  return [...events].sort((a, b) => a.t - b.t);
}

/**
 * Validates a parsed recording-meta.json payload. Accepts either the capture rig's own
 * `startedAt` (scripts/demo/promo/realtime-recorder.js) or `recordingStart` (hand-made fixtures);
 * `recordingStart` wins if both are present.
 */
export function parseRecordingMeta(raw: unknown): RecordingMeta {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('recording-meta.json: expected an object');
  }
  const meta = raw as Record<string, unknown>;
  const start = meta.recordingStart ?? meta.startedAt;
  if (typeof start !== 'string' || Number.isNaN(Date.parse(start))) {
    throw new Error('recording-meta.json: recordingStart (or startedAt) must be an ISO 8601 timestamp string');
  }
  return { recordingStart: start };
}
