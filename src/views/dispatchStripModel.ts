/**
 * What the sidebar dispatch strip renders (handoff surface 2.1, bw-reme.4): the panel's own 7-state bar
 * segments and slot cells, the "n running · n need you · n ready" line (bw-hxxz: the session cap itself
 * shows only in the slot planner, never here), the Window and Week capacity meters (bw-hjrn.16) with the low-fuel
 * warning beside them (bw-hjrn.9). No Start #1 bead (bw-zqwg): a bead starts from its own context menu. Built from
 * `buildDispatchView`, so the strip's bar and meters cannot disagree with the panel's. No `vscode` import.
 */

import type { FolderState } from '../backend/folderState';
import { DispatchModel, STATE_PRESENTATION } from '../dispatch/model/dispatch';
import { currentPhaseWord } from './dispatchGraphModel';
import { DispatchView, StateBarSegment, buildDispatchView } from './dispatchPanelModel';
import { activeBeadsNeedsYouCount } from './needsYouModel';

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
  /** Every bead reporting a current phase/step this pass (bw-ajwn.6); empty when none do, same as before this bead. */
  current: StripCurrentPhase[];
  /** The panel ledger row's own Window and Week meters (bw-hjrn.16), so a sidebar-only user sees capacity too. */
  capacityMeters: DispatchView['capacityMeters'];
  /** The panel's own low-fuel warning (bw-hjrn.9), shown next to the meters in the same words; absent while neither period is running low. */
  capacityWarning?: DispatchView['capacityWarning'];
  /** API billing only (bw-stxq.8): the budget meter or hint, in place of the meters. */
  apiBudget?: DispatchView['apiBudget'];
  /** The weekly capacity statement's lines (bw-stxq.3); absent until a week reading is kept. */
  capacityStatement?: DispatchView['capacityStatement'];
}

/** Host → strip page. */
export type StripHostMessage =
  | { type: 'strip'; view: StripView; stale?: string }
  | { type: 'message'; text: string }
  /** The folder is not set up (bw-feqw): the page shows the setup welcome instead of counts. Never `ready`. */
  | { type: 'setup'; state: Exclude<FolderState, 'ready'> };

/** `now` is injectable for tests; the meters' time-left and projection are read at render time, like the panel's. */
export function buildStripView(model: DispatchModel, now: number = Date.now(), need: number = activeBeadsNeedsYouCount(model)): StripView {
  const { stateBar, slots, capacityMeters, capacityWarning, apiBudget, capacityStatement } = buildDispatchView(model, undefined, now);
  const ready = stateBar.find((s) => s.group === 'ready')!.count;
  const current: StripCurrentPhase[] = model.items
    .filter((i) => i.currentPhase !== undefined || i.runStep !== undefined)
    .map((i) => ({ id: i.id, word: currentPhaseWord(i, STATE_PRESENTATION[i.state].word) }));
  return {
    stateBar,
    slots,
    text: `${slots.used} running · ${need} need the user · ${ready} ready`,
    current,
    capacityMeters,
    ...(capacityWarning ? { capacityWarning } : {}),
    ...(apiBudget ? { apiBudget } : {}),
    ...(capacityStatement ? { capacityStatement } : {}),
  };
}
