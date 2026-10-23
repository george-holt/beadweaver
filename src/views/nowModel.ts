/**
 * The Now tab (docs/design/dispatch-views.md "Now view", bw-vkgh.2's epic): Needs you and In flight
 * are built from the same grouping the sidebar's Active Beads pane uses (`activeNodeOf`, bw-nzzt.1,
 * via `activeBeadsGroupsOf`/`activeBeadsNodes`/`activeBeadsNeedsYouChildren`), so the two surfaces
 * cannot disagree; Landed is `model.landed`, the one shared landed model both surfaces read
 * (bw-vkgh.1). Host-only, unlike `dispatchPanelModel.ts`: `needsYouModel.ts` pulls in the pending-ask
 * plumbing (`permissionBroker.ts`, a `net` import), which must never reach the webview bundle --
 * `dispatchPanelModel.ts` (shared with the webview) only ever imports this file's `NowView` type,
 * never this module's own value exports, so nothing here is bundled into the page.
 */

import type { PendingAsk } from '../dispatch/permissionBroker';
import { ActiveBeadsNode, activeBeadsGroupsOf, DispatchModel, DispatchState } from '../dispatch/model/dispatch';
import { LandedBead } from '../dispatch/model/landed';
import { ActiveBeadsGroupNode, activeBeadsNodes } from './dispatchTreeModel';
import { activeBeadsNeedsYouChildren, FirstMoveGroupNode } from './needsYouModel';

/**
 * `activeBeadsNodes`' four "In flight" lifecycle nodes: a live session is working on it, its checks
 * or merge are running, or it is waiting on a human to merge. `blocked` and `queued` have no Now
 * tab column of their own, and `needsYou` is the Now tab's own Needs you column instead (built
 * separately below, folding in the same pending asks the sidebar does, bw-wcyn).
 */
const IN_FLIGHT_NODES: readonly ActiveBeadsNode[] = ['working', 'verifying', 'readyToMerge', 'merging'];

/** A landed bead (bw-vkgh.1's `landedBeads`, read off `model.landed`), plus whether it closed after
 * the Now tab's own "last looked" timestamp (AC3). */
export interface NowLandedBead extends LandedBead {
  isNew: boolean;
}

/** One bead named in a selected Now card's one hop (bw-vkgh.3). */
export interface NowNeighbour {
  id: string;
  title: string;
  /** Unset for a blocker the model holds no work item for (an open epic or decision). */
  state?: DispatchState;
}

/** A selected bead's one hop (bw-vkgh.3): what it waits on and what it unblocks, open beads only. */
export interface NowNeighbourhood {
  id: string;
  waitsOn: NowNeighbour[];
  unblocks: NowNeighbour[];
}

export interface NowView {
  needsYou: FirstMoveGroupNode[];
  inFlight: ActiveBeadsGroupNode[];
  landed: NowLandedBead[];
  /** The selected bead's one hop, drawn under its Now card (bw-vkgh.3); unset with no open bead selected. */
  selected?: NowNeighbourhood;
}

/**
 * `id`'s one hop (bw-vkgh.3): its open blockers (`unmet`, the same edges the graph and Peek's "waiting
 * on" read) and the open beads whose `unmet` names it. Undefined for an id the model holds no open
 * work item for (a closed or unknown bead).
 */
export function nowNeighbourhood(model: DispatchModel, id: string | undefined): NowNeighbourhood | undefined {
  const items = new Map(model.items.map((i) => [i.id, i]));
  const me = id !== undefined ? items.get(id) : undefined;
  if (!me) {
    return undefined;
  }
  const ref = (i: { id: string; title: string; state: DispatchState }): NowNeighbour => ({ id: i.id, title: i.title, state: i.state });
  // An open epic or decision can block too; it is no work item, so it has a title (an epic's) but no state.
  const other = (u: string): NowNeighbour => ({ id: u, title: model.epics.find((e) => e.id === u)?.title ?? u });
  return {
    id: me.id,
    waitsOn: me.unmet.map((u) => (items.has(u) ? ref(items.get(u)!) : other(u))),
    unblocks: model.items.filter((i) => i.unmet.includes(me.id)).map(ref),
  };
}

/** The ids a Graph scoped to `n` shows (Show in graph, bw-vkgh.3): the bead itself and its one hop. */
export function neighbourhoodIds(n: NowNeighbourhood): string[] {
  return [...new Set([n.id, ...n.waitsOn.map((r) => r.id), ...n.unblocks.map((r) => r.id)])];
}

/**
 * `lastLookAtMs` is the Now tab's own "last looked" timestamp (workspace state, read and written by
 * the panel, never derived here): undefined -- no look ever recorded, e.g. the panel's first-ever
 * open -- marks nothing new, since there is no earlier look for "since" to mean anything against.
 * `asks` is the live pending-ask list the sidebar's Active Beads pane reads (`combinedAsks` in
 * extension.ts); each stands under Answer, whatever its own bead's lifecycle node.
 */
export function buildNowView(model: DispatchModel, lastLookAtMs: number | undefined, selectedId?: string, asks: readonly PendingAsk[] = []): NowView {
  const needsYouIds = activeBeadsGroupsOf(model.items).find((g) => g.node === 'needsYou')?.ids ?? [];
  const selected = nowNeighbourhood(model, selectedId);
  return {
    ...(selected ? { selected } : {}),
    needsYou: activeBeadsNeedsYouChildren(model, needsYouIds, asks),
    inFlight: activeBeadsNodes(model).filter((g) => IN_FLIGHT_NODES.includes(g.activeNode)),
    landed: model.landed.map((l) => ({ ...l, isNew: lastLookAtMs !== undefined && Date.parse(l.closedAt) > lastLookAtMs })),
  };
}
