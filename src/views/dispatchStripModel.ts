/**
 * What the sidebar dispatch strip renders (handoff surface 2.1, bw-reme.4): the panel's own 7-state bar
 * segments and slot cells, the "n running · n need you · n ready" line (bw-hxxz: the session cap itself
 * shows only in the slot planner, never here), the Window and Week capacity meters (bw-hjrn.16) with the low-fuel
 * warning beside them (bw-hjrn.9), and the bead the Sling button launches. Built from `buildDispatchView`, so the strip's bar and meters cannot disagree with
 * the panel's. No `vscode` import.
 */

import { DispatchModel, STATE_PRESENTATION } from '../dispatch/model/dispatch';
import { currentPhaseWord } from './dispatchGraphModel';
import { DispatchView, SlingDoneMessage, SlingProgressMessage, StateBarSegment, buildDispatchView } from './dispatchPanelModel';

/** One bead's current-phase word (bw-ajwn.6), same text `dispatchTreeModel`'s row description shows for the same bead. */
export interface StripCurrentPhase {
  id: string;
  word: string;
}

export interface StripView {
  /** Same groups, order and counts as the panel's `DispatchView.stateBar` (bw-reme.4). */
  stateBar: StateBarSegment[];
  slots: DispatchView['slots'];
  text: string;
  /** The #1 bead of the queue, the one `beadweaver.startNext` launches; unset when nothing is eligible. */
  next?: string;
  /** Every bead reporting a current phase/step this pass (bw-ajwn.6); empty when none do, same as before this bead. */
  current: StripCurrentPhase[];
  /** The panel ledger row's own Window and Week meters (bw-hjrn.16), so a sidebar-only user sees capacity too. */
  capacityMeters: DispatchView['capacityMeters'];
  /** The panel's own low-fuel warning (bw-hjrn.9), shown next to the meters in the same words; absent while neither period is running low. */
  capacityWarning?: DispatchView['capacityWarning'];
}

/** Host → strip page. `slingProgress`/`slingDone` (bw-xuhh) are one-shot nudges the strip page folds into its own pending state, same as the panel. */
export type StripHostMessage = { type: 'strip'; view: StripView } | { type: 'message'; text: string } | SlingProgressMessage | SlingDoneMessage;

/** `now` is injectable for tests; the meters' time-left and projection are read at render time, like the panel's. */
export function buildStripView(model: DispatchModel, now: number = Date.now()): StripView {
  const { stateBar, slots, capacityMeters, capacityWarning } = buildDispatchView(model, undefined, undefined, now);
  const need = stateBar.find((s) => s.group === 'you')!.count;
  const ready = stateBar.find((s) => s.group === 'ready')!.count;
  const current: StripCurrentPhase[] = model.items
    .filter((i) => i.currentPhase !== undefined)
    .map((i) => ({ id: i.id, word: currentPhaseWord(i, STATE_PRESENTATION[i.state].word) }));
  return {
    stateBar,
    slots,
    text: `${slots.used} running · ${need} need you · ${ready} ready`,
    next: model.queue[0],
    current,
    capacityMeters,
    ...(capacityWarning ? { capacityWarning } : {}),
  };
}
