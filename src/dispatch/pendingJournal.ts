/**
 * Reading open actions back from the bead journals at activation (bw-gyke.5). Kept out of pendingActions.ts, which the
 * webview bundles and so must not reach the filesystem.
 */

import { localEventIds, readLocalEvents } from '../backend/localEvents';
import { eventsFromComments } from './events';
import { PendingActionKind, pendingFromJournal } from './pendingActions';

/** Every bead under `root` whose journal ends in a request with no result, ready for `PendingActions.restore`. */
export function openActionsInJournal(root: string): { id: string; action: PendingActionKind; at: string }[] {
  return localEventIds(root).flatMap((id) => {
    const open = pendingFromJournal(eventsFromComments(readLocalEvents(root, id)));
    return open ? [{ id, ...open }] : [];
  });
}
