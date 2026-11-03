/**
 * Session events (bw-sheg, contract in docs/design/conventions.md "Event log"): a dispatched session's
 * lifecycle written to the event log -- started (or resumed), went quiet, active again, ended -- so active
 * versus parked time is recorded as it happens instead of reconstructed later from transcripts (which
 * Claude Code deletes after 30 days). Fed each refresh by the DispatchStore (the live set and the
 * session activity tail it already has) and on a timer through `tick`, so a session that simply stops
 * writing is noticed without anything else changing. No `vscode` import; the writer, the pending asks
 * and the capacity reading are injected.
 *
 * Manual /bead sessions write their own started/ended events from the kit scripts (kit/hooks/lib/session-events.js).
 */

import { Issue } from '../backend/types';
import { CapacityReading } from './capacity';
import { LABEL_NEEDS_MERGE, LABEL_RETRYING, LABEL_RUNNING, LABEL_WAITING, waitingReasonOf } from './conventions';
import { EventSink, HumanWait, Throttle } from './events';
import { SessionActivity } from './sessionActivity';

export interface SessionObservation {
  issues: readonly Issue[];
  /** Bead ids with a live session right now (terminals plus attributed Claude session files). */
  live: ReadonlySet<string>;
  activity: ReadonlyMap<string, SessionActivity>;
  /** Bead ids whose session has sat idle at its prompt for the whole grace (`attributeSessions`' `stopped`, bw-dxyw): the human is who it waits on (bw-tmyy). Absent: none. */
  stopped?: ReadonlySet<string>;
  now: number;
}

export interface SessionEventDeps {
  events: EventSink;
  /** Read each pass, like the stall setting it is wired to; non-positive or non-finite never reports quiet. */
  quietAfterMinutes: () => number;
  /** Bead ids with an ask pending in Needs You. Absent: none. */
  pendingAsks?: () => ReadonlySet<string>;
  /** The latest capacity reading (bw-hjrn.1). Absent: unknown, so never throttled. */
  capacity?: () => CapacityReading | undefined;
}

/** What a bead waits on the human for, in the event log's own words (bw-eptd.3: Waiting on you's reason picks needs-input or failed). */
function humanWaitsOf(issue: Issue): HumanWait[] {
  const reason = waitingReasonOf(issue);
  const waits: HumanWait[] = [];
  if (reason === 'question' || reason === 'permission') {
    waits.push('needs-input');
  }
  if ((issue.labels ?? []).includes(LABEL_NEEDS_MERGE)) {
    waits.push('needs-merge');
  }
  if (reason !== undefined && reason !== 'question' && reason !== 'permission') {
    waits.push('failed');
  }
  return waits;
}

interface Tracked {
  /** When the tracker first saw this session; stands in for the last output until there is one. */
  seenAt: number;
  /** The last output time at went-quiet; unset while active. */
  quietAt?: number;
}

/**
 * A dispatched session's bead: open, live and `dispatch-running`/`dispatch-retrying` (the same set the activity tail watches),
 * or `dispatch-waiting` with its session still live (bw-eptd.3: waiting at its prompt is not the session ending).
 */
function isTracked(i: Issue, live: ReadonlySet<string>): boolean {
  const labels = i.labels ?? [];
  return i.status !== 'closed' && live.has(i.id) && (labels.includes(LABEL_RUNNING) || labels.includes(LABEL_RETRYING) || labels.includes(LABEL_WAITING));
}

/** `blocks` dependencies whose target is known and not closed. */
export function openBlockers(issue: Issue, byId: ReadonlyMap<string, Issue>): string[] {
  return issue.dependencies.filter((d) => d.type === 'blocks' && byId.has(d.dependsOnId) && byId.get(d.dependsOnId)?.status !== 'closed').map((d) => d.dependsOnId);
}

/** Rate-limit windows used up (utilization at or past 100%) that have not reset by `now`. */
export function throttlesAt(reading: CapacityReading | undefined, now: number): Throttle[] {
  const out: Throttle[] = [];
  const windows: Array<['five-hour' | 'seven-day', CapacityReading['window']]> = [
    ['five-hour', reading?.window],
    ['seven-day', reading?.week],
  ];
  for (const [window, w] of windows) {
    if (w && w.utilization >= 100 && !(Date.parse(w.resetsAt) <= now)) {
      out.push({ window, resetsAt: w.resetsAt });
    }
  }
  return out;
}

export class SessionEventTracker {
  private readonly tracked = new Map<string, Tracked>();
  /** Ids whose session ended while this tracker ran: the next one on the same bead is `resumed`. */
  private readonly ended = new Set<string>();
  private last: SessionObservation | undefined;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly deps: SessionEventDeps) {}

  /** Judge one observation; passes run one at a time, in call order. */
  observe(o: SessionObservation): Promise<void> {
    this.last = o;
    this.chain = this.chain.then(() => this.pass(o));
    return this.chain;
  }

  /** The last observation again at `now`: no output since is how a session goes quiet. */
  tick(now: number): Promise<void> {
    return this.last ? this.observe({ ...this.last, now }) : Promise.resolve();
  }

  private async pass(o: SessionObservation): Promise<void> {
    const byId = new Map(o.issues.map((i) => [i.id, i]));
    const current = new Set(o.issues.filter((i) => isTracked(i, o.live)).map((i) => i.id));
    for (const id of [...this.tracked.keys()]) {
      if (!current.has(id)) {
        this.tracked.delete(id);
        this.ended.add(id);
        await this.deps.events.record(id, { kind: 'session', edge: 'ended', source: 'dispatcher' });
      }
    }
    const limitMs = this.deps.quietAfterMinutes() * 60_000;
    for (const id of current) {
      let t = this.tracked.get(id);
      if (t === undefined) {
        t = { seenAt: o.now };
        this.tracked.set(id, t);
        await this.deps.events.record(id, { kind: 'session', edge: this.ended.has(id) ? 'resumed' : 'started', source: 'dispatcher' });
      }
      const lastOutput = Math.max(o.activity.get(id)?.lastOutputAt ?? -Infinity, t.seenAt);
      if (t.quietAt !== undefined) {
        if (lastOutput > t.quietAt) {
          t.quietAt = undefined;
          await this.deps.events.record(id, { kind: 'session', edge: 'active-again', source: 'dispatcher', since: new Date(lastOutput).toISOString() });
        }
        continue;
      }
      if (Number.isFinite(limitMs) && limitMs > 0 && o.now - lastOutput > limitMs) {
        t.quietAt = lastOutput;
        const issue = byId.get(id) as Issue;
        const waits = humanWaitsOf(issue);
        // bw-tmyy: idle at its prompt with its turn over is waiting on the human whatever the labels say (a question in prose, a "still blocked" report).
        if (o.stopped?.has(id) && !waits.includes('needs-input')) {
          waits.push('needs-input');
        }
        if (this.deps.pendingAsks?.().has(id)) {
          waits.push('ask');
        }
        await this.deps.events.record(id, {
          kind: 'session',
          edge: 'went-quiet',
          source: 'dispatcher',
          since: new Date(lastOutput).toISOString(),
          blockers: openBlockers(issue, byId),
          waits,
          throttled: throttlesAt(this.deps.capacity?.(), o.now),
        });
      }
    }
  }
}
