import { useEffect, useRef } from 'preact/hooks';
import type {
  ActionKind,
  BeadColumn,
  BeadRow,
  DispatchView,
  EpicCard,
  EpicFilter,
  EpicLink,
  EpicRow,
  PeekRef,
} from '../../src/views/dispatchPanelModel';
import type { Attention, Group } from '../../src/dispatch/model/dispatch';
import { contextProps } from '../../src/views/beadContext';
import { EPIC_FILTER_LABEL, STATE_LABEL, STATE_MEANING, UNBLOCK_GROUP_LABEL, filterEpicCards } from '../../src/views/dispatchPanelModel';

type Select = (id: string) => void;

/** A session id short enough to fit a bead row's chip without hover (bw-vsnu). */
const shortSession = (id: string | undefined): string => (id ?? '').slice(0, 8);

/** The icon each legend chip leads with (rev-4 §1 hue and icon channels). */
const CHIP_ICON: Record<DispatchView['chips'][number]['group'], string> = {
  you: 'bell-dot',
  system: 'sync',
  queue: 'clock',
  yours: 'person',
  ready: 'circle-large-outline',
  blocked: 'circle-slash',
  plan: 'checklist',
};

/**
 * The ledger row (rev-4 §2): seven legend chips drawn at their attention level with counts, the
 * Sessions n/limit count, and the Sling... button. Replaces the dispatch bar, slot strip and held strip.
 */
export function LedgerRow({
  chips,
  sessions,
  canSling,
  pinned,
  shown,
  epicPinned,
  onPin,
  onHover,
  onClear,
  onSling,
  onGoTo,
}: {
  chips: DispatchView['chips'];
  sessions: DispatchView['sessions'];
  canSling: boolean;
  /** The pinned state group, and the group currently shown (a hovered chip overrides the pinned one). */
  pinned?: Group;
  shown?: Group;
  /** An epic is spotlighted, so Clear spotlight applies even with no chip pinned. */
  epicPinned: boolean;
  onPin: (group: Group) => void;
  onHover: (group: Group | undefined) => void;
  onClear: () => void;
  onSling: () => void;
  onGoTo: () => void;
}) {
  return (
    <div class="ledger" role="group" aria-label="Dispatch ledger">
      {chips.map((c) => (
        <button
          type="button"
          key={c.group}
          class={`legend-chip attn-${c.attention} grp-${c.group}${pinned === c.group ? ' pinned' : ''}${shown !== undefined && shown !== c.group ? ' dimmed' : ''}`}
          aria-pressed={pinned === c.group}
          title={`${c.count} ${c.label.toLowerCase()}: ${pinned === c.group ? 'click to unpin' : 'click to spotlight'}`}
          onClick={() => onPin(c.group)}
          onMouseEnter={() => onHover(c.group)}
          onMouseLeave={() => onHover(undefined)}
          onFocus={() => onHover(c.group)}
          onBlur={() => onHover(undefined)}
        >
          <span class={`codicon codicon-${CHIP_ICON[c.group]}`} aria-hidden="true" />
          <b>{c.count}</b>
          <span>{c.label}</span>
        </button>
      ))}
      {(pinned !== undefined || epicPinned) && (
        <button type="button" class="clear-spotlight secondary" onClick={onClear}>
          <span class="codicon codicon-close" aria-hidden="true" /> Clear spotlight
        </button>
      )}
      <span class="spacer" />
      <span class="legend-chip count-chip" title={`${sessions.used} of ${sessions.limit} sessions in use`}>
        <span class="codicon codicon-server-process" aria-hidden="true" />
        <span>Sessions</span>
        <b>
          {sessions.used}/{sessions.limit}
        </b>
      </span>
      <button class="go-to-bead secondary" onClick={onGoTo} aria-label="Go to bead (Ctrl+Alt+B)" title="Go to bead (Ctrl+Alt+B)">
        <span class="codicon codicon-search" aria-hidden="true" />
      </button>
      <button class="sling" disabled={!canSling} onClick={onSling}>
        Sling…
      </button>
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
  spotlightEpic,
  spotlighting,
  onFocus,
  onSpotlight,
  onReorder,
  onReset,
}: {
  epics: EpicRow[];
  focusEpicId?: string;
  /** The spotlighted epic; a row click pins it while `spotlighting` (the graph in the all-epics view), else focuses it. */
  spotlightEpic?: string;
  spotlighting: boolean;
  onFocus: (id: string | undefined) => void;
  onSpotlight: (id: string | undefined) => void;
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
          <button
            class="epic"
            aria-pressed={focusEpicId === undefined && spotlightEpic === undefined}
            onClick={() => {
              onSpotlight(undefined);
              onFocus(undefined);
            }}
          >
            <span class="rank">∗</span> All epics
          </button>
        </li>
        {epics.map((e, n) => (
          <li
            key={e.id}
            class={`epic-row${spotlightEpic !== undefined && spotlightEpic !== e.id ? ' dimmed' : ''}`}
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
            <button
              class={`epic stripe-${e.stripe}`}
              aria-pressed={spotlighting && focusEpicId === undefined ? e.id === spotlightEpic : e.id === focusEpicId}
              {...contextProps(e.id, undefined)}
              onClick={() => (spotlighting && focusEpicId === undefined ? onSpotlight(e.id === spotlightEpic ? undefined : e.id) : onFocus(e.id))}
            >
              <span class="grow">
                <span class="title">
                  <span class="id">{e.id}</span> <span class="epic-prio">P{e.priority}</span> {e.title}
                </span>
                <span class="counts">
                  <span class="count-need" title={`${e.needYou} need you`}>
                    <span class="codicon codicon-bell-dot" aria-hidden="true" />
                    {e.needYou}
                    <span class="sr-only"> need you</span>
                  </span>
                  <span class="count-system" title={`${e.systemQueue} system working or queued`}>
                    <span class="codicon codicon-sync" aria-hidden="true" />
                    {e.systemQueue}
                    <span class="sr-only"> system working or queued</span>
                  </span>
                  <span class="count-yours" title={`${e.yours} yours`}>
                    <span class="codicon codicon-person" aria-hidden="true" />
                    {e.yours}
                    <span class="sr-only"> yours</span>
                  </span>
                  <span class="count-ready">{e.ready} ready</span>
                </span>
              </span>
            </button>
            <button
              class="epic-open"
              aria-label={e.id === focusEpicId ? `Back to all epics from ${e.id}` : `Open ${e.id} on its own`}
              title={e.id === focusEpicId ? 'All epics' : 'Open this epic on its own'}
              onClick={() => onFocus(e.id === focusEpicId ? undefined : e.id)}
            >
              <span class={`codicon codicon-arrow-${e.id === focusEpicId ? 'left' : 'right'}`} aria-hidden="true" />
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

/** The selected bead's detail under its row (bw-pqcq): why it is or is not ready, then its verbs. */
export function BeadList({
  beads,
  epics,
  focusEpicId,
  selected,
  onSelect,
  onAction,
  onOpenDetails,
}: {
  beads: BeadRow[];
  epics: EpicRow[];
  focusEpicId?: string;
  selected?: BeadColumn;
  onSelect: Select;
  onAction: (kind: ActionKind, id: string) => void;
  onOpenDetails: Select;
}) {
  const selectedId = selected?.id;
  const detailRef = useRef<HTMLDivElement>(null);
  // An expanded row low on the page would open its detail off-screen: bring it into view.
  useEffect(() => detailRef.current?.scrollIntoView({ block: 'nearest' }), [selectedId]);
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
                const open = b.id === selectedId;
                return (
                  <li key={b.id}>
                    <button
                      class={`row state-${b.state}${epic ? ` stripe-${epic.stripe}` : ''}`}
                      aria-pressed={open}
                      aria-expanded={open}
                      aria-controls={open ? `detail-${b.id}` : undefined}
                      {...contextProps(b.id, b.state, b.session, b.terminal === true, b.manualClaim)}
                      onClick={() => onSelect(b.id)}
                    >
                      <span class="rank">{b.rank !== undefined ? `#${b.rank}` : epic ? epic.rank : ''}</span>
                      <span class="grow">
                        <span class="title">{b.title}</span>
                        <span class="meta">
                          {b.id} · P{b.effectivePriority}
                        </span>
                      </span>
                      <span class={`chip state-${b.state}`}>
                        {b.stateLabel}
                        {b.manualClaim ? ` · in chat ${shortSession(b.session)}` : ''}
                        {b.sessionDead ? ' · ended' : ''}
                        {b.stale ? ' · stale' : ''}
                      </span>
                    </button>
                    {open && selected && (
                      <div class={`bead-detail${epic ? ` stripe-${epic.stripe}` : ''}`} id={`detail-${b.id}`} ref={detailRef} role="region" aria-label={`Bead ${b.id}`} {...contextProps(b.id, b.state, b.session, b.terminal === true, b.manualClaim)}>
                        <BeadWhy column={selected} epics={epics} onSelect={onSelect} />
                        <div class="actions">
                          {selected.actions.map((a, n) => (
                            <button key={a.kind + n} class={n === 0 ? 'primary' : 'secondary'} onClick={() => onAction(a.kind, selected.id)}>
                              {a.label}
                            </button>
                          ))}
                          <button class="secondary" onClick={() => onOpenDetails(selected.id)}>
                            Open details
                          </button>
                        </div>
                      </div>
                    )}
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

/**
 * Why the selected bead is, or is not, ready to start (bw-pqcq; the body of the former inspector column): its
 * type, epic and any raised priority, its gates, the reason, its unblock path and what it opens. The row or card it
 * belongs to already shows its title, id and state. No verbs: the list adds them; the graph leaves them to the
 * card's context menu.
 */
export function BeadWhy({ column, epics, onSelect }: { column: BeadColumn; epics: EpicRow[]; onSelect: Select }) {
  const epic = epics.find((e) => e.id === column.epicId);
  return (
    <>
      <p class="meta detail-meta">
        {column.issueType}
        {epic ? ` · epic ${epic.rank} ${epic.title}` : ''}
        {column.effectivePriority < column.priority ? ` · P${column.effectivePriority} ↑ via ${column.priorityFrom} (own P${column.priority})` : ''}
      </p>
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
    </>
  );
}

/** rev-4 §1 attention levels, as Peek's state line names them. */
const ATTENTION_WORD: Record<Attention, string> = { act: 'Act now', glance: 'Glance', ignore: 'Ignore' };

function PeekColumn({ title, refs, onSelect }: { title: string; refs: PeekRef[]; onSelect: Select }) {
  return (
    <section class="peek-col" aria-label={title}>
      <h2>
        {title} · {refs.length}
      </h2>
      {refs.length === 0 ? (
        <p class="meta">Nothing</p>
      ) : (
        <ul>
          {refs.map((r) => (
            <li key={r.id}>
              <button class="link" title={r.title} {...contextProps(r.id, r.state)} onClick={() => onSelect(r.id)}>
                {r.id}
              </button>{' '}
              {r.state && <span class="meta">{STATE_LABEL[r.state]}</span>} <span class="ref-title">{r.title}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Peek (rev-4 §3, bw-vczt.7): the selected card's state line and attention level, title, id · epic · priority, the
 * reason, the session it records, what it waits on and what it unblocks, and the keys. No verb buttons: the card's
 * context menu has them (bw-pqcq, kept by the human on 2026-10-09). `icon` and `word` are the card's own.
 */
export function Peek({ column, epics, icon, word, onClose, onSelect }: { column: BeadColumn; epics: EpicRow[]; icon: string; word: string; onClose: () => void; onSelect: Select }) {
  const epic = epics.find((e) => e.id === column.epicId);
  return (
    <>
      <p class="peek-state">
        <span class={`codicon codicon-${icon}`} aria-hidden="true" /> <b>{word}</b> <span class="meta">· {ATTENTION_WORD[column.attention]}</span>
        <button type="button" class="close" aria-label="Close" title="Close (Space or Escape)" onClick={onClose}>
          <span class="codicon codicon-close" aria-hidden="true" />
        </button>
      </p>
      <h3 class="peek-title">{column.title}</h3>
      <p class="meta">
        {column.id}
        {epic ? ` · ${epic.title}` : ''} · P{column.priority}
      </p>
      <p class="reason">{column.reason}</p>
      {column.session !== undefined && (
        <p class="meta peek-session">
          <span class="codicon codicon-terminal" aria-hidden="true" /> Session {column.session.slice(0, 8)}
          {column.state === 'in-session' ? ' · live' : ''}
        </p>
      )}
      <div class="peek-cols">
        <PeekColumn title="Waiting on" refs={column.waitingOn} onSelect={onSelect} />
        <PeekColumn title="Unblocks" refs={column.unblocks} onSelect={onSelect} />
      </div>
      <p class="meta peek-hint">Space or Esc closes · Enter opens the bead</p>
    </>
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
