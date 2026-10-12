import { useEffect, useRef, useState } from 'preact/hooks';
import type { Group } from '../../src/dispatch/model/dispatch';
import type { StateBarSegment } from '../../src/views/dispatchPanelModel';
import { stateBarLabelsFit } from '../../src/views/dispatchPanelModel';

/** The icon each segment leads with (rev-4 §1 hue and icon channels); always visible, even when the word moves to
 * mouseover (bw-reme.3's decision: colour, position and icon stay, only the word is conditional on room). */
const SEG_ICON: Record<Group, string> = {
  you: 'bell-dot',
  system: 'sync',
  queue: 'clock',
  yours: 'person',
  ready: 'circle-large-outline',
  blocked: 'circle-slash',
  plan: 'checklist',
};

/**
 * One proportional 7-state bar (bw-reme.3, rev-4 §2 ledger row): the panel's seven state groups, drawn in order,
 * each segment's width proportional to its count (zero-count segments take no width). A segment is a button:
 * click pins its group, hover/focus previews it, same as the legend chips it replaces. Shared by the Dispatch
 * panel's ledger row, the sidebar strip and the epic-row mini bar (bw-reme.4, bw-reme.5), fed one bar model
 * (`buildDispatchView`'s `stateBar`) so all three stay in lockstep.
 */
export function StateBar({
  segments,
  mini,
  pinned,
  shown,
  onPin,
  onHover,
}: {
  segments: StateBarSegment[];
  /** The slim variant on an epic row's second line (bw-reme.5); the same labels-fit rule applies. */
  mini?: boolean;
  /** The pinned state group, and the group currently shown (a hovered segment overrides the pinned one). */
  pinned?: Group;
  shown?: Group;
  onPin: (group: Group) => void;
  onHover: (group: Group | undefined) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const watch = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const visible = segments.filter((s) => s.count > 0);
  const labelled = stateBarLabelsFit(width, segments);

  return (
    <div
      class={`state-bar${mini ? ' mini' : ''}${labelled ? ' labelled' : ''}`}
      ref={ref}
      role="group"
      aria-label={`Dispatch state bar: ${segments.map((s) => `${s.count} ${s.label.toLowerCase()}`).join(', ')}`}
    >
      {visible.map((s) => (
        <button
          type="button"
          key={s.group}
          class={`seg attn-${s.attention} grp-${s.group}${pinned === s.group ? ' pinned' : ''}${shown !== undefined && shown !== s.group ? ' dimmed' : ''}`}
          style={{ flexGrow: s.count }}
          aria-pressed={pinned === s.group}
          aria-label={`${s.count} ${s.label}`}
          title={`${s.count} ${s.label.toLowerCase()}: ${pinned === s.group ? 'click to unpin' : 'click to spotlight'}`}
          onClick={() => onPin(s.group)}
          onMouseEnter={() => onHover(s.group)}
          onMouseLeave={() => onHover(undefined)}
          onFocus={() => onHover(s.group)}
          onBlur={() => onHover(undefined)}
        >
          <span class={`codicon codicon-${SEG_ICON[s.group]}`} aria-hidden="true" />
          <b>{s.count}</b>
          <span class="word">{s.label}</span>
        </button>
      ))}
    </div>
  );
}
