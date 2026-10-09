import type {
  ActionKind,
  BarView,
  BeadColumn,
  BeadRow,
  DispatchView,
  EpicCard,
  EpicFilter,
  EpicLink,
  EpicRow,
  HeldCell,
} from '../../src/views/dispatchPanelModel';
import { contextProps } from '../../src/views/beadContext';
import { EPIC_FILTER_LABEL, STATE_LABEL, STATE_MEANING, UNBLOCK_GROUP_LABEL, filterEpicCards, needsAttention } from '../../src/views/dispatchPanelModel';

type Select = (id: string) => void;

/** The five handoff segments, sized by count; state is carried by the word as well as the colour. */
export function Bar({ bar }: { bar: BarView }) {
  const segments = [
    { cls: 'b-in-session', label: 'in session', n: bar.inSession },
    { cls: 'b-held', label: 'held, no session', n: bar.heldNoSession },
    { cls: 'b-eligible', label: 'eligible', n: bar.eligible },
    { cls: 'b-gated', label: 'gated', n: bar.gated },
    { cls: 'b-blocked-1', label: 'blocked 1', n: bar.blocked1 },
    { cls: 'b-blocked-2', label: 'blocked 2+', n: bar.blocked2plus },
  ];
  return (
    <div class="bar-wrap">
      <div class="bar" role="img" aria-label={segments.map((s) => `${s.n} ${s.label}`).join(', ')}>
        {segments.filter((s) => s.n > 0).map((s) => (
          <div key={s.cls} class={`seg ${s.cls}`} style={{ flexGrow: s.n }} title={`${s.n} ${s.label}`} />
        ))}
      </div>
      <ul class="legend">
        {segments.map((s) => (
          <li key={s.cls}>
            <span class={`swatch ${s.cls}`} />
            <b>{s.n}</b> {s.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SlotStrip({ slots, selectedId, onSelect }: { slots: DispatchView['slots']; selectedId?: string; onSelect: Select }) {
  return (
    <div class="strip slots" aria-label="Session slots">
      {slots.cells.map((c, n) =>
        c.id ? (
          <button
            key={c.id}
            class={`cell slot ${c.state === 'in-session' || c.state === 'retrying' ? 'in-session' : 'hatch'}${needsAttention(c.state!, false) ? ' attention' : ''}${c.working ? ' working' : ''}`}
            aria-pressed={c.id === selectedId}
            title={`${c.id}: ${c.title} — ${STATE_LABEL[c.state!]}: ${STATE_MEANING[c.state!]}${c.working ? ' (working)' : ''}`}
            {...contextProps(c.id, c.state)}
            onClick={() => onSelect(c.id!)}
          >
            {c.state === 'in-session' || c.state === 'retrying' ? '● ' : '◌ '}
            {c.id}
          </button>
        ) : (
          <div key={`free-${n}`} class="cell slot idle">
            idle
          </div>
        ),
      )}
    </div>
  );
}

export function HeldStrip({ held, selectedId, onSelect }: { held: HeldCell[]; selectedId?: string; onSelect: Select }) {
  if (held.length === 0) {
    return null;
  }
  return (
    <div class="strip held" aria-label="Held beads">
      {held.map((h) => (
        <button
          key={h.id}
          class={`cell hatch${h.attention ? ' attention' : ''}${h.stale ? ' stale' : ''}`}
          aria-pressed={h.id === selectedId}
          title={`${h.id}: ${h.title} — ${STATE_LABEL[h.state]}: ${STATE_MEANING[h.state]}${h.stale ? ' (stale)' : ''}`}
          {...contextProps(h.id, h.state)}
          onClick={() => onSelect(h.id)}
        >
          ◌ {h.id}
        </button>
      ))}
    </div>
  );
}

/**
 * Left column at full width; below ~1200 px the stylesheet hides the list and shows the dropdown.
 * Up/down, drag and Reset to suggested (bw-1wr.8) all end up calling `onReorder`/`onReset`, which post
 * the same reorder message the host validates and applies through the Set Epic Priority write path
 * (band-boundary-only: docs/decisions/product.md bw-bhmc.6). Up/down are plain buttons, so the keyboard
 * path needs no drag.
 */
export function EpicPicker({
  epics,
  focusEpicId,
  onFocus,
  onReorder,
  onReset,
}: {
  epics: EpicRow[];
  focusEpicId?: string;
  onFocus: (id: string | undefined) => void;
  onReorder: (id: string, order: string[]) => void;
  onReset: () => void;
}) {
  const ids = epics.map((e) => e.id);

  const withMoved = (from: string, toIndex: number): string[] => {
    const without = ids.filter((id) => id !== from);
    const at = Math.max(0, Math.min(toIndex, without.length));
    return [...without.slice(0, at), from, ...without.slice(at)];
  };

  const swapAdjacent = (id: string, delta: -1 | 1) => {
    const at = ids.indexOf(id);
    const to = at + delta;
    if (to < 0 || to >= ids.length) {
      return;
    }
    onReorder(id, withMoved(id, to));
  };

  const onDrop = (e: DragEvent, targetId: string) => {
    e.preventDefault();
    const from = e.dataTransfer?.getData('text/plain');
    if (!from || from === targetId || !ids.includes(from)) {
      return;
    }
    onReorder(from, withMoved(from, ids.indexOf(targetId)));
  };

  return (
    <nav class="epics" aria-label="Epics">
      <select
        class="epic-select"
        value={focusEpicId ?? ''}
        onChange={(e) => onFocus((e.currentTarget as HTMLSelectElement).value || undefined)}
      >
        <option value="">All epics</option>
        {epics.map((e) => (
          <option key={e.id} value={e.id}>
            {e.rank}. {e.id} {e.title}
          </option>
        ))}
      </select>
      <div class="epic-list-head">
        <button class="reset-order" onClick={onReset}>
          Reset to suggested
        </button>
      </div>
      <ul class="epic-list">
        <li>
          <button class="epic" aria-pressed={focusEpicId === undefined} onClick={() => onFocus(undefined)}>
            <span class="rank">∗</span> All epics
          </button>
        </li>
        {epics.map((e, n) => (
          <li
            key={e.id}
            class="epic-row"
            draggable
            onDragStart={(ev) => ev.dataTransfer?.setData('text/plain', e.id)}
            onDragOver={(ev) => ev.preventDefault()}
            onDrop={(ev) => onDrop(ev, e.id)}
          >
            <div class="epic-reorder" role="group" aria-label={`Move ${e.id}`}>
              <button class="up" aria-label={`Move ${e.id} up`} disabled={n === 0} onClick={() => swapAdjacent(e.id, -1)}>
                ▲
              </button>
              <button class="down" aria-label={`Move ${e.id} down`} disabled={n === epics.length - 1} onClick={() => swapAdjacent(e.id, 1)}>
                ▼
              </button>
            </div>
            <button class={`epic stripe-${e.stripe}`} aria-pressed={e.id === focusEpicId} {...contextProps(e.id, undefined)} onClick={() => onFocus(e.id)}>
              <span class="rank">{e.rank}</span>
              <span class="grow">
                <span class="title">
                  <span class="id">{e.id}</span> {e.title}
                </span>
                <span class="counts">
                  {e.inSession > 0 ? `● ${e.inSession} · ` : ''}
                  {e.held > 0 ? `◌ ${e.held} · ` : ''}
                  {e.eligible} eligible · {e.open} open · {e.done} done
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const GROUPS: Array<{ title: string; of: (b: BeadRow) => boolean }> = [
  { title: 'Eligible', of: (b) => b.state === 'ready' },
  { title: 'In flight', of: (b) => ['in-session', 'session-lost', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'outside'].includes(b.state) },
  { title: 'Gated', of: (b) => b.state === 'gated' },
  { title: 'Blocked', of: (b) => b.state === 'waiting' },
  { title: 'Draft and deferred', of: (b) => b.state === 'draft' || b.state === 'deferred' },
];

export function BeadList({
  beads,
  epics,
  focusEpicId,
  selectedId,
  onSelect,
}: {
  beads: BeadRow[];
  epics: EpicRow[];
  focusEpicId?: string;
  selectedId?: string;
  onSelect: Select;
}) {
  const stripeOf = new Map(epics.map((e) => [e.id, e]));
  const shown = beads.filter((b) => focusEpicId === undefined || b.epicId === focusEpicId);
  return (
    <main class="beads">
      {GROUPS.map((g) => {
        const rows = shown.filter(g.of).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.effectivePriority - b.effectivePriority || (a.id < b.id ? -1 : 1));
        return rows.length === 0 ? null : (
          <section key={g.title}>
            <h2>
              {g.title} <span class="count">{rows.length}</span>
            </h2>
            <ul>
              {rows.map((b) => {
                const epic = b.epicId ? stripeOf.get(b.epicId) : undefined;
                return (
                  <li key={b.id}>
                    <button class={`row state-${b.state}${epic ? ` stripe-${epic.stripe}` : ''}`} aria-pressed={b.id === selectedId} {...contextProps(b.id, b.state)} onClick={() => onSelect(b.id)}>
                      <span class="rank">{b.rank !== undefined ? `#${b.rank}` : epic ? epic.rank : ''}</span>
                      <span class="grow">
                        <span class="title">{b.title}</span>
                        <span class="meta">
                          {b.id} · P{b.effectivePriority}
                        </span>
                      </span>
                      <span class={`chip state-${b.state}`}>
                        {b.stateLabel}
                        {b.stale ? ' · stale' : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {shown.length === 0 && <p class="note">No beads{focusEpicId ? ' in this epic' : ''}.</p>}
    </main>
  );
}

export function BeadColumnView({
  column,
  epics,
  onSelect,
  onAction,
  onOpenDetails,
}: {
  column?: BeadColumn;
  epics: EpicRow[];
  onSelect: Select;
  onAction: (kind: ActionKind, id: string) => void;
  onOpenDetails: Select;
}) {
  if (!column) {
    return (
      <aside class="column">
        <p class="note">Select a bead to see why it is, or is not, ready to start.</p>
      </aside>
    );
  }
  const epic = epics.find((e) => e.id === column.epicId);
  return (
    <aside class="column" aria-label={`Bead ${column.id}`}>
      <div class="column-head" {...contextProps(column.id, column.state)}>
        <span class="priority">
          P{column.effectivePriority}
          {column.effectivePriority < column.priority ? ` ↑ via ${column.priorityFrom} (own P${column.priority})` : ''}
        </span>
        <span class={`chip state-${column.state}`}>
          {column.stateLabel}
          {column.stale ? ' · stale' : ''}
        </span>
      </div>
      <p class="meta">
        {column.id} · {column.issueType}
        {epic ? ` · epic ${epic.rank} ${epic.title}` : ''}
      </p>
      <h1>{column.title}</h1>
      {column.gates.length > 0 && (
        <div class="gates" aria-label="Gates">
          {column.gates.map((g) => (
            <span key={g.gate} class={`gate ${g.ok ? 'ok' : 'fail'}`} title={g.detail}>
              {g.ok ? '✓' : '✕'} {g.gate}
            </span>
          ))}
        </div>
      )}
      <p class="reason">{column.reason}</p>
      {column.unblockPath.map((g) => (
        <section key={g.group} class="path">
          <h2>{UNBLOCK_GROUP_LABEL[g.group]}</h2>
          <ul>
            {g.beads.map((b) => (
              <li key={b.id}>
                <button class="link" title={b.title} {...contextProps(b.id, b.state)} onClick={() => onSelect(b.id)}>
                  {b.id}
                </button>{' '}
                <span class="meta">{b.title}</span>
                {b.fix && <span class="meta fix">{b.fix}</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p class="meta">
        Opens {column.opens.length} · Advances {column.advances.length} · Reach {column.unblockCount}
      </p>
      <div class="actions">
        {column.actions.map((a, n) => (
          <button key={a.kind + n} class={n === 0 ? 'primary' : 'secondary'} onClick={() => onAction(a.kind, column.id)}>
            {a.label}
          </button>
        ))}
        <button class="secondary" onClick={() => onOpenDetails(column.id)}>
          Open details
        </button>
      </div>
    </aside>
  );
}

const CARD_SEGMENTS: Array<{ cls: string; label: string; of: (c: EpicCard) => number }> = [
  { cls: 'b-done', label: 'done', of: (c) => c.bar.done },
  { cls: 'b-in-session', label: 'in session', of: (c) => c.bar.inSession },
  { cls: 'b-held', label: 'held', of: (c) => c.bar.held },
  { cls: 'b-eligible', label: 'eligible', of: (c) => c.bar.eligible },
  { cls: 'b-gated', label: 'gated', of: (c) => c.bar.gated },
  { cls: 'b-blocked-1', label: 'blocked', of: (c) => c.bar.blocked },
];

const linkText = (links: EpicLink[]) => links.map((l) => `${l.rank} ${l.title}`).join(', ');

/** The epic map: one card per epic in epic order; a click opens that epic. */
export function EpicMap({ cards, filter, onFilter, onOpen }: { cards: EpicCard[]; filter: EpicFilter; onFilter: (f: EpicFilter) => void; onOpen: (id: string) => void }) {
  const shown = filterEpicCards(cards, filter);
  return (
    <main class="epic-map" aria-label="Epic map">
      <div class="filters" role="group" aria-label="Filter epics">
        {(Object.keys(EPIC_FILTER_LABEL) as EpicFilter[]).map((f) => (
          <button key={f} class="filter" aria-pressed={f === filter} onClick={() => onFilter(f)}>
            {EPIC_FILTER_LABEL[f]} <span class="count">{filterEpicCards(cards, f).length}</span>
          </button>
        ))}
      </div>
      <ul class="cards">
        {shown.map((c) => {
          const segments = CARD_SEGMENTS.map((s) => ({ ...s, n: s.of(c) }));
          return (
            <li key={c.id}>
              <button class={`card stripe-${c.stripe} live-${c.live}`} {...contextProps(c.id, undefined)} onClick={() => onOpen(c.id)}>
                <span class="card-head">
                  <span class="rank">{c.rank}</span>
                  <span class="title">
                    <span class="id">{c.id}</span> {c.title}
                  </span>
                </span>
                {c.capstone && <span class="capstone">{c.capstone}</span>}
                <span class="bar" role="img" aria-label={segments.map((s) => `${s.n} ${s.label}`).join(', ')}>
                  {segments.filter((s) => s.n > 0).map((s) => (
                    <span key={s.cls} class={`seg ${s.cls}`} style={{ flexGrow: s.n }} title={`${s.n} ${s.label}`} />
                  ))}
                </span>
                <span class="counts">
                  {c.bar.inSession > 0 ? `● ${c.bar.inSession} in session · ` : ''}
                  {c.bar.held > 0 ? `◌ ${c.bar.held} held · ` : ''}
                  {c.bar.eligible} eligible · {c.bar.gated} gated · {c.bar.blocked} blocked · {c.open} open · {c.bar.done} done
                </span>
                {c.needs.length > 0 && <span class="cross">needs {linkText(c.needs)}</span>}
                {c.unblocks.length > 0 && <span class="cross">unblocks {linkText(c.unblocks)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {shown.length === 0 && <p class="note">No epics match this filter.</p>}
    </main>
  );
}
