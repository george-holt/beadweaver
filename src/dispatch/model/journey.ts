/**
 * A bead's journey (docs/design/progress.md, bw-aftb.3): one pure function from its event log to the ordered
 * lifecycle states it went through, each with a duration, a cause, a provenance (who claims the change) and the
 * verb / verify / reconcile / session events that fell inside it. It also flags what looks wrong: loops
 * (Running<->Verifying), a skipped Verifying, older beads with no state events, and a self-reported cause that a
 * later observed event contradicts. No I/O and no clock, like `timelineOf`.
 */

import { StateEventTo, StateSource, StoredEvent } from '../events';

export interface JourneyAttached {
  kind: 'verb' | 'verify' | 'reconcile' | 'session';
  at: string;
  label: string;
}

/**
 * The words a user reads for each state event (bw-hfze.9): docs/design/conventions.md "Vocabulary", the same words as
 * `STATE_PRESENTATION`. `StateEventTo` names are internal (the log's stored values) and never reach a screen.
 */
export const STATE_EVENT_WORD: Record<StateEventTo, string> = {
  queued: 'Queued',
  running: 'Working',
  verifying: 'Verifying',
  'needs-merge': 'Ready to merge',
  failed: 'Checks failed',
  'needs-input': 'Needs the user',
  merged: 'Done',
  parked: 'Merging',
};

export interface JourneyState {
  state: StateEventTo;
  /** What a screen shows for `state` ({@link STATE_EVENT_WORD}). */
  word: string;
  startedAt: string;
  /** To the next state's start; undefined while the state is still current. */
  durationMs?: number;
  cause?: string;
  reason?: string;
  /** Who claims the change; an event written before sources existed reads `unknown`, never `observed`. */
  source: StateSource;
  /** Events that happened while the bead was in this state. */
  attached: JourneyAttached[];
  /** A `reported` cause that a later observed event (a failed verify, an observed `failed`) contradicts. */
  contradicted?: { by: string; at: string };
}

export interface Journey {
  states: JourneyState[];
  /** How many times the bead went back from Verifying to Running. */
  loops: number;
  /** A step that was never recorded: reached needs-merge/merged with no Verifying before it. */
  skipped?: 'verifying';
  /** No state events at all (an older bead): the journey cannot be reconstructed. */
  incomplete: boolean;
}

function attachedOf(e: StoredEvent): JourneyAttached | undefined {
  switch (e.kind) {
    case 'verb':
      return { kind: 'verb', at: e.at, label: e.name };
    case 'verify':
      return { kind: 'verify', at: e.at, label: `attempt ${e.attempt} ${e.passed ? 'passed' : 'failed'}` };
    case 'reconcile':
      return { kind: 'reconcile', at: e.at, label: e.rule };
    case 'session':
      return { kind: 'session', at: e.at, label: e.edge };
    default:
      return undefined;
  }
}

export function journeyOf(events: StoredEvent[]): Journey {
  const sorted = [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const states: JourneyState[] = [];
  for (const e of sorted) {
    if (e.kind === 'state') {
      states.push({
        state: e.to,
        word: STATE_EVENT_WORD[e.to] ?? e.to,
        startedAt: e.at,
        source: e.source ?? 'unknown',
        attached: [],
        ...(e.cause !== undefined ? { cause: e.cause } : {}),
        ...(e.reason !== undefined ? { reason: e.reason } : {}),
      });
      continue;
    }
    const a = attachedOf(e);
    if (a && states.length) states[states.length - 1].attached.push(a);
  }

  for (let i = 0; i < states.length - 1; i++) {
    states[i].durationMs = Date.parse(states[i + 1].startedAt) - Date.parse(states[i].startedAt);
  }

  // A reported cause is contradicted by the first later observed failure (a failed verify or an observed `failed`).
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    if (s.source !== 'reported') continue;
    const at = Date.parse(s.startedAt);
    const hit = sorted.find((e) => Date.parse(e.at) > at && ((e.kind === 'verify' && !e.passed) || (e.kind === 'state' && e.to === 'failed' && (e.source ?? 'unknown') === 'observed')));
    if (hit) s.contradicted = { by: hit.kind === 'verify' ? `verify attempt ${hit.attempt} failed` : 'observed failed', at: hit.at };
  }

  let loops = 0;
  for (let i = 1; i < states.length; i++) {
    if (states[i - 1].state === 'verifying' && states[i].state === 'running') loops++;
  }

  const firstLanding = states.findIndex((s) => s.state === 'needs-merge' || s.state === 'merged');
  const skipped = firstLanding >= 0 && !states.slice(0, firstLanding).some((s) => s.state === 'verifying') ? ('verifying' as const) : undefined;

  return { states, loops, ...(skipped ? { skipped } : {}), incomplete: states.length === 0 };
}
