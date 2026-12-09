/**
 * The low-fuel warning (bw-hjrn.9): one capacity row, in words with times, while either period's outlook
 * (`capacityOutlook`, bw-hjrn.7) is `will-run-out` or `in-reserve`. The status bar (`needsYouModel.ts`'s
 * `statusBarState`, which re-exports this), the Dispatch panel's ledger row and the sidebar strip all show this one
 * value, so their words never differ. It only warns: nothing reads it to stop, hold or reorder work.
 *
 * Its own module, not part of needsYouModel.ts, because dispatchPanelModel.ts reads it and is bundled into the
 * webview, where needsYouModel.ts's Node-only imports (permissionBroker's `net`) cannot go. No `vscode` import.
 */

import type { CapacityOutlook, PeriodOutlook } from '../dispatch/capacityOutlook';

export interface CapacityWarning {
  /** Window first, then week, joined by " · ": "Week runs out ~Wed 14:00 at this pace; resets Thu 09:00". */
  text: string;
  /** What to do, shown under the text: calm, and never more than a suggestion. */
  hint: string;
  /** Hover: the hint plus where the estimate and the reserve come from. */
  tooltip: string;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** `HH:MM` on the viewer's own clock; the week, which spans days, also names the weekday (`Wed 14:00`). */
function clockText(ms: number, withDay: boolean): string {
  const d = new Date(ms);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return withDay ? `${WEEKDAYS[d.getDay()]} ${hhmm}` : hhmm;
}

/** One period's sentence, or undefined while it is not running low (`ok`, `going-unused`: the going-unused note is `capacityUnusedNote`'s own, in the Active Beads tooltip). */
function periodWarning(name: 'Window' | 'Week', o: PeriodOutlook | undefined): string | undefined {
  if (!o || (o.state !== 'will-run-out' && o.state !== 'in-reserve')) {
    return undefined;
  }
  const withDay = name === 'Week';
  const resets = clockText(o.resetsAt, withDay);
  const reserve = `the user's ${Math.round(100 - o.reserveStart)}% reserve`;
  if (o.state === 'in-reserve') {
    return `${name}: in ${reserve}, resets ${resets}`;
  }
  if (o.runsOutAt !== undefined) {
    return `${name} runs out ~${clockText(o.runsOutAt, withDay)} at this pace; resets ${resets}`;
  }
  // `will-run-out` always projects past the reserve before reset, so `reachesReserveAt` is set; the fallback is defensive.
  return o.reachesReserveAt !== undefined
    ? `${name} reaches ${reserve} ~${clockText(o.reachesReserveAt, withDay)} at this pace; resets ${resets}`
    : `${name} reaches ${reserve} before it resets ${resets}, at this pace`;
}

export function capacityWarning(outlook: CapacityOutlook): CapacityWarning | undefined {
  const parts = [periodWarning('Window', outlook.window), periodWarning('Week', outlook.week)].filter((p): p is string => p !== undefined);
  if (parts.length === 0) {
    return undefined;
  }
  const hint = 'Nothing is stopped: to keep the reserve for the user’s own Claude use, start fewer beads until it resets.';
  return {
    text: parts.join(' · '),
    hint,
    tooltip: `${hint} The pace is an estimate from the latest reading. The reserve is beadweaver.capacity.windowReservePercent and beadweaver.capacity.weekReservePercent.`,
  };
}
