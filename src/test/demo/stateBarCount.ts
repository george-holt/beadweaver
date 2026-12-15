/**
 * Reads a count off the Dispatch state bar's aria-label (webview/dispatch/stateBar.tsx: "Dispatch state bar: 0 needs the
 * user, 3 ready, ..."), by the segment's group rather than its word. The words come from the product's own table, so
 * renaming one cannot strand a film scenario waiting for the old word (bw-djga: "blocked" became "waiting on other beads").
 */

import type { Group } from '../../dispatch/model/dispatch';
import { STATE_BAR_GROUPS } from '../../views/dispatchPanelModel';

/** The count `label` gives `group`; NaN while there is no bar or it lacks the segment, so no comparison passes on an absent one. */
export function stateBarCount(label: string | null, group: Group): number {
  const word = STATE_BAR_GROUPS.find((g) => g.group === group)?.label.toLowerCase();
  const segment = (label ?? '').replace(/^[^:]*:\s*/, '').split(', ').find((s) => s.replace(/^\d+ /, '') === word);
  return segment === undefined ? NaN : Number.parseInt(segment, 10);
}
