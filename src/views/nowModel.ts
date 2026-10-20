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

import { ActiveBeadsNode, activeBeadsGroupsOf, DispatchModel } from '../dispatch/model/dispatch';
import { LandedBead } from '../dispatch/model/landed';
import { ActiveBeadsGroupNode, activeBeadsNodes } from './dispatchTreeModel';
import { activeBeadsNeedsYouChildren, FirstMoveGroupNode } from './needsYouModel';

/**
 * `activeBeadsNodes`' four "In flight" lifecycle nodes: a live session is working on it, its checks
 * or merge are running, or it is waiting on a human to merge. `blocked` and `queued` have no Now
 * tab column of their own, and `needsYou` is the Now tab's own Needs you column instead (built
 * separately below, the same way the sidebar folds in pending asks).
 */
const IN_FLIGHT_NODES: readonly ActiveBeadsNode[] = ['working', 'verifying', 'readyToMerge', 'merging'];

/** A landed bead (bw-vkgh.1's `landedBeads`, read off `model.landed`), plus whether it closed after
 * the Now tab's own "last looked" timestamp (AC3). */
export interface NowLandedBead extends LandedBead {
  isNew: boolean;
}

export interface NowView {
  needsYou: FirstMoveGroupNode[];
  inFlight: ActiveBeadsGroupNode[];
  landed: NowLandedBead[];
}

/**
 * `lastLookAtMs` is the Now tab's own "last looked" timestamp (workspace state, read and written by
 * the panel, never derived here): undefined -- no look ever recorded, e.g. the panel's first-ever
 * open -- marks nothing new, since there is no earlier look for "since" to mean anything against.
 */
export function buildNowView(model: DispatchModel, lastLookAtMs: number | undefined): NowView {
  const needsYouIds = activeBeadsGroupsOf(model.items).find((g) => g.node === 'needsYou')?.ids ?? [];
  return {
    needsYou: activeBeadsNeedsYouChildren(model, needsYouIds),
    inFlight: activeBeadsNodes(model).filter((g) => IN_FLIGHT_NODES.includes(g.activeNode)),
    landed: model.landed.map((l) => ({ ...l, isNew: lastLookAtMs !== undefined && Date.parse(l.closedAt) > lastLookAtMs })),
  };
}
