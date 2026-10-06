/**
 * What the sidebar dispatch strip renders (handoff surface 2.1): the panel's own bar and slot cells,
 * the "n/cap sessions · n held · n eligible" line, and the bead the Sling button launches. Built from
 * `buildDispatchView`, so the strip cannot disagree with the panel's dispatch bar. No `vscode` import.
 */

import { DispatchModel } from '../dispatch/model/dispatch';
import { BarView, DispatchView, buildDispatchView } from './dispatchPanelModel';

export interface StripView {
  bar: BarView;
  slots: DispatchView['slots'];
  text: string;
  /** The #1 bead of the queue, the one `beadweaver.slingNext` launches; unset when nothing is eligible. */
  next?: string;
}

/** Host → strip page. */
export type StripHostMessage = { type: 'strip'; view: StripView } | { type: 'message'; text: string };

export function buildStripView(model: DispatchModel): StripView {
  const { bar, slots } = buildDispatchView(model, undefined);
  return {
    bar,
    slots,
    text: `${slots.used}/${slots.cap} sessions · ${bar.heldNoSession} held · ${bar.eligible} eligible`,
    next: model.queue[0],
  };
}
