import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { SwimlaneCard, SwimlanesView } from '../../src/views/planningModel';
import { contextProps } from '../../src/views/beadContext';
import { MoreActions } from '../shared/MoreActions';

interface Line {
  from: string;
  to: string;
  d: string;
}

/**
 * The Lanes tab (bw-1wr.4): one lane per epic in epic order, columns by steps-to-ready, cross-epic `blocks` edges drawn
 * dashed over the grid. The host builds every lane, card and edge; the page only measures where the cards landed.
 */
export function Lanes(props: { lanes: SwimlanesView; onSelect(id: string): void }) {
  const { lanes, onSelect } = props;
  const root = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<Line[]>([]);

  // Edges join cards in different lanes, so their ends are known only after layout: measure, then draw.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) {
      return;
    }
    const measure = () => {
      const box = el.getBoundingClientRect();
      const at = (id: string) => el.querySelector<HTMLElement>(`[data-bead="${CSS.escape(id)}"]`)?.getBoundingClientRect();
      const next: Line[] = [];
      for (const { from, to } of lanes.edges) {
        const a = at(from);
        const b = at(to);
        if (!a || !b) {
          continue;
        }
        // From the blocker's bottom (or top, when the waiter's lane is above) to the waiter's facing edge.
        const down = b.top >= a.top;
        const x1 = a.left + a.width / 2 - box.left + el.scrollLeft;
        const y1 = (down ? a.bottom : a.top) - box.top + el.scrollTop;
        const x2 = b.left + b.width / 2 - box.left + el.scrollLeft;
        const y2 = (down ? b.top : b.bottom) - box.top + el.scrollTop;
        const bend = (y2 - y1) / 2;
        next.push({ from, to, d: `M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${y2 - bend}, ${x2} ${y2}` });
      }
      setLines(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [lanes]);

  if (lanes.lanes.length === 0) {
    return <p class="note">No open work.</p>;
  }
  return (
    <div class="lanes-tab" ref={root}>
      <div class="lanes">
        <div class="lane-corner" />
        {lanes.columnLabels.map((label) => (
          <h3 key={label} class="lane-column-head">
            {label}
          </h3>
        ))}
        {lanes.lanes.map((lane) => (
          <section key={lane.id} class="lane" aria-label={lane.title}>
            <h4 class="lane-title" title={lane.id}>
              {lane.title}
            </h4>
            {lane.columns.map((cards, step) => (
              <ul key={step} class="lane-cell">
                {cards.map((card) => (
                  <LaneCard key={card.id} card={card} onSelect={onSelect} />
                ))}
              </ul>
            ))}
          </section>
        ))}
      </div>
      <svg class="lane-edges" aria-hidden="true">
        {lines.map((l) => (
          <path key={`${l.from}>${l.to}`} class={lanes.selected === l.from || lanes.selected === l.to ? 'lit' : undefined} d={l.d}>
            <title>{`${l.to} waits on ${l.from}`}</title>
          </path>
        ))}
      </svg>
    </div>
  );
}

function LaneCard({ card, onSelect }: { card: SwimlaneCard; onSelect(id: string): void }) {
  const ctx = contextProps(card.id, card.state, card.session, card.terminal, card.manualClaim, false, card.held);
  return (
    <li class="card-item">
      <button class={`lane-card${card.selected ? ' selected' : ''}`} data-bead={card.id} aria-pressed={card.selected} title={`${card.id}: ${card.title}`} {...ctx} onClick={() => onSelect(card.id)}>
        <span class="id">{card.id}</span>
        <span class="lane-card-title">{card.title}</span>
      </button>
      <MoreActions context={ctx} shown={card.selected} />
    </li>
  );
}
