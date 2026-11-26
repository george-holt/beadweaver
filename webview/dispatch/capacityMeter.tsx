import type { MiniMeter } from '../../src/views/dispatchPanelModel';
import type { CapacityWarning } from '../../src/views/capacityWarning';
import type { ApiBudgetView } from '../../src/dispatch/apiBudget';
import './capacityMeter.css';

/**
 * One 176px pace-projection capacity meter (bw-rnhf, replacing bw-hjrn.2's reserve-zone design): a four-row
 * stack -- label/time-left, the "{u}% used" value above the used mark, the bar, and the projection label
 * below the projected mark. Under pace reads in the theme's blue; over pace (projected to exceed the cap
 * before reset) reads in warning yellow with the projected segment filling to the end and the row-4 label in
 * a lighter warning tone for text contrast -- colour is never the only signal, since the row-4 wording itself
 * ("{p}% at reset" vs "runs out in {t}") and the solid-vs-dotted tick also carry the distinction (docs/design/
 * dispatch-views.md §5). No reading, and no projection before `PROJECTION_MIN_ELAPSED`, say so in words
 * (row 2's "No reading"; row 4 left empty) rather than drawing a bar that would imply a reading exists.
 * `meter.tooltip` is always visible without hover (`sr-only`) for screen readers.
 *
 * The reserve zone (bw-hjrn.9): the user's own share at the bar's end, hatched (not only tinted, so it reads without
 * colour), from `meter.reserve.startPct`; its words ride on the tooltip and the screen-reader text.
 */
function CapacityMeter({ meter }: { meter: MiniMeter }) {
  const accent = meter.projection?.over ? 'over' : 'under';
  const usedMark = meter.hasReading ? meter.usedPct : undefined;
  const projectedMark = meter.projection?.pct;
  const words = meter.reserve ? `${meter.tooltip} · ${meter.reserve.label}` : meter.tooltip;
  return (
    <span class={`capacity-meter accent-${accent}`} title={words}>
      <span class="capacity-meter-row1">
        <span class="capacity-meter-label">{meter.label}</span>
        <span class="capacity-meter-timeleft">{meter.timeLeftLabel}</span>
      </span>
      <span class="capacity-meter-row2" style={usedMark !== undefined ? { left: `${usedMark}%`, transform: `translateX(-${usedMark}%)` } : undefined}>
        {meter.usedLabel}
      </span>
      <span class="capacity-meter-bar" aria-hidden="true">
        {meter.reserve && <span class="capacity-meter-reserve" style={{ left: `${meter.reserve.startPct}%` }} />}
        {meter.hasReading && (
          <>
            <span class="capacity-meter-used" style={{ width: `${meter.usedPct}%` }} />
            {projectedMark !== undefined && <span class="capacity-meter-projected" style={{ left: `${meter.usedPct}%`, width: `${Math.max(0, projectedMark - meter.usedPct)}%` }} />}
            <span class="capacity-meter-used-mark" style={{ left: `${meter.usedPct}%` }} />
            {projectedMark !== undefined && <span class="capacity-meter-projected-mark" style={{ left: `${projectedMark}%` }} />}
          </>
        )}
      </span>
      <span class="capacity-meter-row4" style={projectedMark !== undefined ? { left: `${projectedMark}%`, transform: `translateX(-${projectedMark}%)` } : undefined}>
        {meter.projection?.label ?? ''}
      </span>
      <span class="sr-only">{words}</span>
    </span>
  );
}

/**
 * The low-fuel row (bw-hjrn.9): the warning's own words with times, then what to do, beside the meters in both the
 * Dispatch panel's ledger row and the sidebar strip, from the one `CapacityWarning` value. A warning icon and the
 * words carry it, never colour alone; `role="status"` announces it politely when it appears. Nothing renders while
 * neither period is running low.
 */
export function CapacityWarningRow({ warning }: { warning: CapacityWarning | undefined }) {
  if (!warning) {
    return null;
  }
  return (
    <p class="capacity-warning" role="status" title={warning.tooltip}>
      <span class="codicon codicon-warning" aria-hidden="true" />
      <span class="capacity-warning-words">
        <span class="capacity-warning-text">{warning.text}</span> <span class="capacity-warning-hint">{warning.hint}</span>
      </span>
    </p>
  );
}

/** API billing's stand-in for the capacity meters (bw-stxq.8): spent, projected month-end and reserve, or the one-line hint with no budget. */
export function ApiBudgetMeter({ budget }: { budget?: ApiBudgetView }) {
  if (!budget) {
    return null;
  }
  if (budget.kind === 'hint') {
    return <span class="api-budget api-budget-hint">{budget.text}</span>;
  }
  return (
    <span class={`api-budget${budget.overPace ? ' api-budget-over' : ''}`} title={budget.reserveLabel}>
      <span>{budget.spentLabel}</span> · <span>{budget.projectedLabel}</span> · <span>{budget.reserveLabel}</span>
    </span>
  );
}

/**
 * The Window and Week meters, in `buildCapacityMeters`' order: the Dispatch panel's ledger row and the sidebar
 * strip both render this one component from the same `MiniMeter[]`, so the two surfaces cannot disagree
 * (bw-hjrn.16).
 */
export function CapacityMeters({ meters, apiBudget }: { meters: MiniMeter[]; apiBudget?: ApiBudgetView }) {
  if (apiBudget) {
    return <ApiBudgetMeter budget={apiBudget} />;
  }
  return (
    <span class="capacity-meters">
      {meters.map((m) => (
        <CapacityMeter key={m.label} meter={m} />
      ))}
    </span>
  );
}
