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

/** Internal names stored in the log; a screen shows `STATE_EVENT_WORD` (`model/journey.ts`), never these (bw-hfze.9). */
export type StateEventTo = 'queued' | 'running' | 'verifying' | 'needs-merge' | 'failed' | 'needs-input' | 'merged' | 'parked';

/**
 * Who claims a state change (bw-aftb.2): `observed` -- Beadweaver saw it happen (it set the label itself);
 * `reported` -- the session said so (its handoff); `human` -- a cockpit verb; `reconciler` -- a repair rule.
 * `unknown` is never written: it is what an older event, written before sources existed, reads as -- never `observed`.
 */
export type StateSource = 'observed' | 'reported' | 'human' | 'reconciler' | 'unknown';

const STATE_SOURCES: ReadonlySet<string> = new Set(['observed', 'reported', 'human', 'reconciler']);

/**
 * The progress timeline's phases (docs/design/progress.md), in the order a bead normally moves
 * through them; `rebase` and `handoff` can recur.
 */
export type PhaseName = 'scope' | 'read-source' | 'seams' | 'interfaces' | 'red' | 'green' | 'refactor' | 'rebase' | 'handoff';

const PHASES: ReadonlySet<PhaseName> = new Set(['scope', 'read-source', 'seams', 'interfaces', 'red', 'green', 'refactor', 'rebase', 'handoff']);

export type StepEdge = 'started' | 'ended';

/** A session's lifecycle edges (bw-sheg); `resumed` is a later session on a bead whose earlier one ended. */
export type SessionEdge = 'started' | 'resumed' | 'went-quiet' | 'active-again' | 'ended';

const SESSION_EDGES: ReadonlySet<SessionEdge> = new Set(['started', 'resumed', 'went-quiet', 'active-again', 'ended']);

/** Who wrote a session event: the extension, for a dispatched session, or the kit scripts, for a manual /bead one. */
export type SessionSource = 'dispatcher' | 'manual';

/** A human the bead is waiting on: a dispatch label, or `ask` -- a permission/question ask pending in Needs You. */
export type HumanWait = 'needs-input' | 'needs-merge' | 'failed' | 'ask';

/** A plan rate-limit window that is used up, from the capacity reading (bw-hjrn.1). */
export interface Throttle {
  window: 'five-hour' | 'seven-day';
  resetsAt: string;
}

/** What a caller records; `v` and `at` are added when it is written. */
export type BeadEvent =
  /** A human verb from the cockpit; `prompted`: the bead was in Needs You when it was used. */
  | { kind: 'verb'; name: string; prompted: boolean }
  /** The reconciler applied a repair. */
  | { kind: 'reconcile'; rule: ReconcileKind }
  /** One verify attempt; `failed` names the failed checks. `reason` (bw-vwgq.2): the failure's own
   * reason text, bounded to `REASON_MAX_LENGTH`; absent when `passed` (nothing failed to explain). */
  | { kind: 'verify'; attempt: number; passed: boolean; failed: string[]; reason?: string }
  /** The launcher slung the bead: a session was started for it. */
  | { kind: 'sling' }
  /** The bead reached a dispatch state. `reason` (bw-vwgq.2): why, for `to: 'failed'` -- bounded to
   * `REASON_MAX_LENGTH`; the full text (if longer) lives in `failure_reason` metadata or a verify log,
   * not here. Absent for every other `to`, including `parked` (bw-eptd.9: the `main` sha is `parked_on` metadata). */
  | { kind: 'state'; to: StateEventTo; reason?: string; source?: StateSource; cause?: string }
  /** A stale or missing `node_modules` was repaired with `npm ci` (bw-ayun), or, for a session, by linking the main checkout's matching one (bw-esxq); `ok: false` means the install itself failed. */
  | { kind: 'dependency-repair'; context: 'verify' | 'session'; ok: boolean; detail: string }
  /** Read only since bw-eptd.8, for older logs: bw-hvjk's resolver auto-resolved a rebase conflict in `files` before landing. Never written. */
  | { kind: 'conflict-resolved'; files: string[] }
  /** The merge queue found a rebase conflict in `files` while landing (bw-vzhd.12), before sending it to the bead's own session (bw-eptd.8). */
  | { kind: 'conflict'; files: string[] }
  /** A self-reported phase (bw-ajwn, docs/design/progress.md); `ac`/`behavior` place a `red`/`green` on the <AC>.<behavior> numbering, `name` is a free-text label. */
  | { kind: 'phase'; phase: PhaseName; ac?: number; behavior?: number; name?: string }
  /** An observed system step (verify, a merge-queue step, a launch phase, rebase); `outcome`/`detail` are set on `ended`. */
  | { kind: 'step'; step: string; edge: StepEdge; outcome?: string; detail?: string }
  /** The human picked one of a decision's options on the decision screen (bw-beyk); `recommended`: it was the agent's recommendation. */
  | { kind: 'decision-pick'; option: string; recommended: boolean }
  /** The human opened a decision's collapsed technical detail (bw-beyk). */
  | { kind: 'decision-detail' }
  /** The human asked the session to restate the decision before choosing (bw-beyk). */
  | { kind: 'decision-discuss' }
  /** The user confirmed a state-changing action (bw-gyke.5): `action` is a `PendingActionKind`. A request with no later `result` is a pending action a window reload restores. */
  | { kind: 'request'; action: string }
  /** What came of the action `request` asked for (bw-gyke.5): `ok: false` carries the `reason` shown to the user, bounded like a `state` event's. */
  | { kind: 'result'; action: string; ok: boolean; reason?: string }
  /**
   * An agent's `bw validate` request and what came of it (bw-tfwx.3). `requested` carries the agent's stated `reason`
   * (bounded) and the commit; `result` carries the `state` (`refused`: the request was not run, `detail` says why),
   * `reused` when an earlier result on the same tree answered it, the `failing` test names and the run's `logPath`.
   */
  | {
      kind: 'validation';
      /** `stop` (bw-tfwx.9): the loop's limits refused a request; `stop` says which limit and `detail` why. */
      edge: 'requested' | 'result' | 'stop' | 'cancel';
      validation: string;
      /**
       * `cancel` edge (bw-tfwx.5): a GitHub CI run Beadweaver cancelled, `run` its id; `by` who asked (`agent` for `bw validate --cancel`,
       * `beadweaver` for a superseded or stalled run), `why` which of the three, `detail` the agent's reason or the words for the report;
       * `refused: true` when the cancel was not done. A `result` of a cancelled run carries `why` too.
       */
      run?: number;
      by?: 'agent' | 'beadweaver';
      why?: 'cancelled' | 'superseded' | 'stalled';
      refused?: true;
      /** `stop` edge only: the limit that refused the request. */
      stop?: 'rounds-spent' | 'repeated-cause' | 'budget-used';
      /** A failed `result`: the signatures of the causes it grouped (bw-tfwx.7), so the next failure can be compared (bw-tfwx.9). */
      causes?: string[];
      commit?: string;
      reason?: string;
      /** `unavailable` (bw-tfwx.4): GitHub CI could not be used (gh missing or signed out, push failed, no run started); nothing was recorded as a result. */
      state?: 'passed' | 'failed' | 'refused' | 'stopped' | 'unavailable';
      reused?: true;
      failing?: string[];
      /** Tests that failed and passed on the one rerun: flaky, not counted against the bead (bw-tfwx.7). */
      flaky?: string[];
      /** An agent asking again after a failure: its one-sentence cause and the category, on the `requested` edge (bw-tfwx.7). */
      cause?: string;
      category?: string;
      logPath?: string;
      detail?: string;
      /** A `result` that really ran (not `reused`, not `refused`): how long the run took, so the validation report can total minutes (bw-tfwx.15). */
      durationMs?: number;
    }
  /**
   * A session's lifecycle (bw-sheg). `since` (went-quiet, active-again): when the quiet began (the last output) or
   * the output that ended it -- the event itself is written when the change is noticed, up to a refresh later.
   * `blockers`/`waits`/`throttled` (went-quiet only): why it might be parked -- open `blocks` dependencies, pending
   * human waits, used-up rate-limit windows; all empty reads as deprioritized/idle. `outcome` (ended, manual only):
   * `submitted` or `released`.
   */
  | {
      kind: 'session';
      edge: SessionEdge;
      source: SessionSource;
      since?: string;
      blockers?: string[];
      waits?: HumanWait[];
      throttled?: Throttle[];
      outcome?: string;
    };

export type StoredEvent = BeadEvent & { v: typeof EVENT_VERSION; at: string };

/** Every event kind, once; the type check below fails when a `BeadEvent` kind is missing from it, and the data placement table (dataPlacement.ts, bw-turs) needs a home for each. */
export const EVENT_KINDS = ['verb', 'sling', 'reconcile', 'verify', 'state', 'dependency-repair', 'conflict-resolved', 'conflict', 'phase', 'step', 'session', 'decision-pick', 'decision-detail', 'decision-discuss', 'request', 'result', 'validation'] as const satisfies readonly BeadEvent['kind'][];

/** Compile-time only: `never` when every `BeadEvent` kind is in `EVENT_KINDS`. */
export type UnlistedEventKind = Exclude<BeadEvent['kind'], (typeof EVENT_KINDS)[number]>;
const ALL_EVENT_KINDS_LISTED: UnlistedEventKind extends never ? true : false = true;
void ALL_EVENT_KINDS_LISTED;

const KINDS: ReadonlySet<string> = new Set(EVENT_KINDS);

/** Max characters kept in a `verify`/`state` event's `reason` (bw-vwgq.2): enough for a human skimming
 * the event log, not the full failure -- that is `logPath` (bw-fgum) or the bead's own `failure_reason`
 * metadata, neither of which is bounded this way. */
export const REASON_MAX_LENGTH = 500;

/** `reason`, trimmed and capped to `REASON_MAX_LENGTH`; undefined or blank stays undefined so a caller
 * can spread the result in with `...(boundReason(x) ? { reason: boundReason(x) } : {})`. */
export function boundReason(reason: string | undefined): string | undefined {
  const trimmed = (reason ?? '').trim();
  if (trimmed === '') {
    return undefined;
  }
  return trimmed.length > REASON_MAX_LENGTH ? `${trimmed.slice(0, REASON_MAX_LENGTH)}…` : trimmed;
}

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
  if (b.kind === 'phase' && (typeof b.phase !== 'string' || !PHASES.has(b.phase as PhaseName))) {
    return undefined;
  }
  if (b.kind === 'step' && (typeof b.step !== 'string' || (b.edge !== 'started' && b.edge !== 'ended'))) {
    return undefined;
  }
  if (b.kind === 'session' && (!SESSION_EDGES.has(b.edge as SessionEdge) || (b.source !== 'dispatcher' && b.source !== 'manual'))) {
    return undefined;
  }
  if ((b.kind === 'request' || b.kind === 'result') && typeof b.action !== 'string') {
    return undefined;
  }
  if (b.kind === 'result' && typeof b.ok !== 'boolean') {
    return undefined;
  }
  if (b.kind === 'validation' && (typeof b.validation !== 'string' || (b.edge !== 'requested' && b.edge !== 'result' && b.edge !== 'stop' && b.edge !== 'cancel'))) {
    return undefined;
  }
  if (b.kind === 'state' && !STATE_SOURCES.has(b.source as string)) {
    // An event written before sources existed (bw-aftb.2) claims nothing: unknown, never observed.
    return { ...b, source: 'unknown' } as unknown as StoredEvent;
  }
  return body as StoredEvent;
}

export function eventsFromComments(comments: BeadComment[]): StoredEvent[] {
  // Shared and local events (backend/localEvents.ts, bw-kszn) arrive as two runs: order by the instant recorded (stable).
  return comments.flatMap((c) => parseEvent(c.text) ?? []).sort((a, b) => a.at.localeCompare(b.at));
}

/** What a producer needs of the writer: `EventLog` satisfies it, and `record` never rejects. */
export interface EventSink {
  record(id: string, event: BeadEvent): Promise<void>;
}

export interface EventLogDeps {
  log: (line: string) => void;
  now: () => number;
  /**
   * Write in the background (bw-vzhd.14): `record` stamps the event and returns at once, and the comment writes run
   * one after another, in the order recorded. Each is a bd write (~0.5-1 s), and a launch or a merge records a dozen,
   * which awaited were most of a launch's time. Events are display only (the progress timeline), so nothing waits on one.
   */
  background?: boolean;
}

/** Writes events. `record` never rejects: a failed write is logged and the recorded action carries on. */
export class EventLog {
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly backend: Pick<IssueBackend, 'addComment'>,
    private readonly deps: EventLogDeps,
  ) {}

  async record(id: string, event: BeadEvent): Promise<void> {
    const text = formatEvent(event, new Date(this.deps.now()).toISOString());
    if (!this.deps.background) {
      return this.write(id, event, text);
    }
    this.pending = this.pending.then(() => this.write(id, event, text));
  }

  /** Resolves once every background write recorded so far has been attempted. */
  flush(): Promise<void> {
    return this.pending;
  }

  private async write(id: string, event: BeadEvent, text: string): Promise<void> {
    try {
      await this.backend.addComment(id, text);
    } catch (err) {
      try {
        this.deps.log(`event log: could not record ${event.kind} event on ${id}: ${err instanceof Error ? err.message : String(err)}`);
      } catch {
        // Logging must not fail the action either.
      }
    }
  }
}
