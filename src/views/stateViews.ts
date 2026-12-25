import type { DispatchModel } from '../dispatch/model/dispatch';
import type { PendingActions } from '../dispatch/pendingActions';
import { StateReader, StateViewRegistration, isStart, modelReader, stateDigestFor } from '../metrics/stateLatency';
import type { TreeExpansion } from '../metrics/treeLatency';
import { BeadPanel } from './beadPanel';
import { DispatchPanel } from './dispatchPanel';
import type { DispatchStripProvider } from './dispatchStrip';
import { IssuesListPanel } from './issuesListPanel';

/**
 * The views a Sling, Hold or Release hold can show its result in (bw-pjwd.5, docs/design/action-latency.md "State
 * actions"). A registration says whether a view is open for the bead at all (`shows`) and whether painted frames
 * reach the bead's row now (`rendered`); the rest of the contract is `stateLatency.ts`'s.
 */

/** The three webview panels and the strip: a panel not open is not a view of the action; a hidden one arrives at its model. */
export function panelStateViews(strip: () => Pick<DispatchStripProvider, 'resolved' | 'visible'> | undefined): StateViewRegistration[] {
  return [
    { view: 'dispatch', shows: () => DispatchPanel.current !== undefined, rendered: () => DispatchPanel.current?.panel.visible === true },
    { view: 'dispatchStrip', shows: () => strip()?.resolved === true, rendered: () => strip()?.visible === true },
    {
      view: 'issuesList',
      shows: () => IssuesListPanel.current !== undefined,
      // A row outside the list's rendered table is only in its model.
      rendered: (id) => IssuesListPanel.current?.panel.visible === true && IssuesListPanel.current.hasRow(id),
    },
    { view: 'bead', shows: (id) => BeadPanel.isOpen(id), rendered: (id) => BeadPanel.of(id)?.panel.visible === true },
  ];
}

/** The row's bead: the Active Beads tree's ids are `<contextValue>:<bead id>`, the Epics tree's are the bead id. */
export const beadIdOfRow = (rowId: string | undefined): string | undefined => (rowId === undefined ? undefined : rowId.slice(rowId.lastIndexOf(':') + 1));

/** What a native tree's fetched row shows of its bead: the cockpit's state, the hold overlay and the pending mark. */
export function treeRowDigest(model: () => DispatchModel | undefined, pending: PendingActions): (item: { id?: string }) => unknown {
  return (item) => {
    const id = beadIdOfRow(item.id);
    if (id === undefined) {
      return undefined;
    }
    // Only this row's bead: another bead's state must never be taken as this row showing it.
    const read = modelReader(model()?.items, pending);
    return stateDigestFor((rid) => (rid === id ? read(rid) : undefined));
  };
}

/** The tree's model as a reader, for the hidden-view arrival of a tree whose changed event fires. */
export const treeModelReader = (model: () => DispatchModel | undefined, pending: PendingActions): StateReader => modelReader(model()?.items, pending);

/**
 * Active Beads lists a bead once it is Working, Needs You or Done: a bead not in it yet is a view of Sling (it is about to
 * land in Working) and of nothing else. Hold and Release hold leave a bead where it is.
 */
export function activeBeadsStateView(
  find: (id: string) => { id: string } | undefined,
  parentOf: (id: string) => string | undefined,
  expansion: Pick<TreeExpansion<unknown>, 'rowShown'>,
): StateViewRegistration {
  return {
    view: 'activeBeads',
    proxy: true,
    shows: (id, action) => find(id) !== undefined || isStart(action),
    rendered: (id) => expansion.rowShown([parentOf(id) ?? 'active.working']),
  };
}

/** Epics lists every open bead under its epic (or No epic); a collapsed epic never has its row fetched. */
export function epicsStateView(model: () => DispatchModel | undefined, expansion: Pick<TreeExpansion<unknown>, 'rowShown'>): StateViewRegistration {
  const epicOf = (id: string): string => model()?.items.find((i) => i.id === id)?.epicId ?? 'noEpic';
  return {
    view: 'epics',
    proxy: true,
    shows: (id) => model()?.items.some((i) => i.id === id) === true,
    rendered: (id) => expansion.rowShown([epicOf(id)]),
  };
}
