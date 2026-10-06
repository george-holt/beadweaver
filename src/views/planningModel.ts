/**
 * The planning display model (bw-1wr.1): per-epic progress, open or closed, and a readiness bucket
 * for every open work item. Pure, and built on `deriveDispatch`'s output so a bead's bucket always
 * agrees with its dispatch state and tier; it adds no dispatch-only concepts of its own.
 */

import { Issue } from '../backend/types';
import { DispatchItem, DispatchModel, DispatchSnapshot, resolveEpic } from '../dispatch/model/dispatch';

/** Bead Cards 2b's lanes: held, ready, gated, waiting at tier 2, waiting deeper. */
export type ReadinessBucket = 'in-flight' | 'ready-now' | 'ready-gated' | 'one-step' | 'further-out';

export interface EpicProgress {
  /** Unset for the No-epic bucket. */
  id?: string;
  title: string;
  closed: boolean;
  /** The epic's own bd priority (0 most urgent to 4); unset for the No-epic bucket. */
  priority?: number;
  /** Closed work items. */
  done: number;
  /** Open work items in a held state (tier 0). */
  inProgress: number;
  /** Open work items in any other non-ready state: waiting, gated, draft, deferred. */
  blocked: number;
  ready: number;
  /** done + inProgress + blocked + ready; each work item counted once, however deeply nested. */
  total: number;
  percentDone: number;
  /** Latest updatedAt (else createdAt) over the epic and its work items, as bd gave it. */
  lastActivity?: string;
}

export interface PlanningModel {
  /** Every epic, open or closed, in id order. */
  epics: EpicProgress[];
  noEpic: EpicProgress;
  /** Open work item id → its one bucket. */
  buckets: Map<string, ReadinessBucket>;
}

export function bucketOf(item: DispatchItem): ReadinessBucket {
  if (item.tier === 0) {
    return 'in-flight';
  }
  switch (item.state) {
    case 'ready':
      return 'ready-now';
    case 'gated':
    case 'draft':
      return 'ready-gated';
    case 'waiting':
      return item.tier <= 2 ? 'one-step' : 'further-out';
    default:
      return 'further-out';
  }
}

export function derivePlanning(snapshot: DispatchSnapshot, dispatch: DispatchModel): PlanningModel {
  const known = new Map(snapshot.issues.map((i) => [i.id, i]));
  const openItems = new Map(dispatch.items.map((i) => [i.id, i]));
  const buckets = new Map(dispatch.items.map((i) => [i.id, bucketOf(i)]));

  const blank = (id: string | undefined, title: string, closed: boolean, priority?: number): EpicProgress => ({
    id,
    title,
    closed,
    priority,
    done: 0,
    inProgress: 0,
    blocked: 0,
    ready: 0,
    total: 0,
    percentDone: 0,
  });
  const touch = (p: EpicProgress, i: Issue): void => {
    const t = i.updatedAt ?? i.createdAt;
    if (t !== undefined && (p.lastActivity === undefined || Date.parse(t) > Date.parse(p.lastActivity))) {
      p.lastActivity = t;
    }
  };

  const epics = new Map<string, EpicProgress>();
  for (const e of snapshot.issues.filter((i) => i.issueType === 'epic')) {
    const p = blank(e.id, e.title, e.status === 'closed', e.priority);
    touch(p, e);
    epics.set(e.id, p);
  }
  const noEpic = blank(undefined, 'No epic', false);

  for (const i of snapshot.issues) {
    const item = openItems.get(i.id);
    const closedWork = i.status === 'closed' && i.issueType !== 'epic' && isWorkType(i.issueType);
    if (!item && !closedWork) {
      continue;
    }
    const epicId = item ? item.epicId : resolveEpic(i, known);
    const p = (epicId !== undefined ? epics.get(epicId) : undefined) ?? noEpic;
    if (!item) {
      p.done++;
    } else {
      const b = buckets.get(i.id)!;
      if (b === 'in-flight') p.inProgress++;
      else if (b === 'ready-now') p.ready++;
      else p.blocked++;
    }
    p.total++;
    touch(p, i);
  }
  for (const p of [...epics.values(), noEpic]) {
    p.percentDone = p.total === 0 ? (p.closed ? 100 : 0) : Math.round((p.done / p.total) * 100);
  }
  const sorted = [...epics.values()].sort((a, b) => (a.id! < b.id! ? -1 : a.id! > b.id! ? 1 : 0));
  return { epics: sorted, noEpic, buckets };
}

/** The dispatch model's work types; epics and decisions are containers, not work. */
const isWorkType = (t: string): boolean => ['task', 'bug', 'feature', 'chore', 'spike'].includes(t);
