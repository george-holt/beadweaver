import { useEffect, useRef, useState } from 'preact/hooks';
import type {
  ActionKind,
  BeadColumn,
  BeadRow,
  DispatchView,
  EpicCard,
  EpicFilter,
  EpicLink,
  EpicRow,
  MiniMeter,
  PeekRef,
} from '../../src/views/dispatchPanelModel';
import type { Attention, Group } from '../../src/dispatch/model/dispatch';
import type { PriorityGroup, Rect } from '../../src/dispatch/model/epicReorder';
import { contextProps } from '../../src/views/beadContext';
import { EPIC_FILTER_LABEL, STATE_LABEL, STATE_MEANING, UNBLOCK_GROUP_LABEL, filterEpicCards } from '../../src/views/dispatchPanelModel';
import { dropTargetPriority, epicHandleKeyTarget } from '../../src/dispatch/model/epicReorder';
import { type FailureMap, NO_FAILURE, NO_PENDING, type PendingMap } from '../../src/views/pendingSling';
import { StateBar } from './stateBar';
import { BeadweaverMark } from '../shared/BeadweaverMark';
import '../shared/beadweaverMark.css';
import { ACTIVITY_GLYPH_ICON } from '../../src/views/dispatchGraphModel';

/**
 * The small lockup (logo README §3): the 24 px mark, 8 px gap, 15 px "BeadWeaver" wordmark, left of the
 * ledger row. `working` animates the mark only while it is true; the per-card "Working" word stays the
 * real carrier (docs/design/dispatch-views.md §5 "Header lockup" -- motion here is emphasis only).
 */
export function HeaderLockup({ working }: { working: boolean }) {
  return (
    <div class="lockup">
      <BeadweaverMark size={24} working={working} />
      <span class="wordmark">BeadWeaver</span>
    </div>
  );
}

type Select = (id: string) => void;

/** A session id short enough to fit a bead row's chip without hover (bw-vsnu). */
const shortSession = (id: string | undefined): string => (id ?? '').slice(0, 8);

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
 */
function CapacityMeter({ meter }: { meter: MiniMeter }) {
  const accent = meter.projection?.over ? 'over' : 'under';
  const usedMark = meter.hasReading ? meter.usedPct : undefined;
  const projectedMark = meter.projection?.pct;
  return (
    <span class={`capacity-meter accent-${accent}`} title={meter.tooltip}>
      <span class="capacity-meter-row1">
        <span class="capacity-meter-label">{meter.label}</span>
        <span class="capacity-meter-timeleft">{meter.timeLeftLabel}</span>
      </span>
      <span class="capacity-meter-row2" style={usedMark !== undefined ? { left: `${usedMark}%`, transform: `translateX(-${usedMark}%)` } : undefined}>
        {meter.usedLabel}
      </span>
      <span class="capacity-meter-bar" aria-hidden="true">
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
      <span class="sr-only">{meter.tooltip}</span>
    </span>
  );
}

/**
 * The ledger row (rev-4 §2): the one 7-state bar (`StateBar`, bw-reme.3) drawn at each segment's attention level
 * with its count, the two capacity mini-meters (bw-hjrn.2), the pools chip (any `beadweaver.pools`, bw-hjrn.4;
 * the session cap itself shows only in the slot planner, bw-hxxz), and the Sling... button. Replaces the
 * dispatch bar, slot strip, held strip and the seven standalone legend chips.
 */
export function LedgerRow({
  stateBar,
  capacityMeters,
  pools,
  canSling,
  pinned,
  shown,
  epicPinned,
  onPin,
  onHover,
  onClear,
  onSling,
  onGoTo,
  onCreateIssue,
}: {
  stateBar: DispatchView['stateBar'];
  capacityMeters: DispatchView['capacityMeters'];
  /** The pools chip (bw-hjrn.4); empty when none is configured, so no chip renders at all (bw-hxxz). */
  pools: DispatchView['pools'];
  canSling: boolean;
  /** The pinned state group, and the group currently shown (a hovered segment overrides the pinned one). */
  pinned?: Group;
  shown?: Group;
  /** An epic is spotlighted, so Clear spotlight applies even with no segment pinned. */
  epicPinned: boolean;
  onPin: (group: Group) => void;
  onHover: (group: Group | undefined) => void;
  onClear: () => void;
  onSling: () => void;
  onGoTo: () => void;
  /** Create Issue… (bw-eazq.3): the sidebar's own `view/title` header control, now also in the panel. */
  onCreateIssue: () => void;
}) {
  return (
    <div class="ledger" role="group" aria-label="Dispatch ledger">
      <StateBar segments={stateBar} pinned={pinned} shown={shown} onPin={onPin} onHover={onHover} />
      {(pinned !== undefined || epicPinned) && (
        <button type="button" class="clear-spotlight secondary" onClick={onClear}>
          <span class="codicon codicon-close" aria-hidden="true" /> Clear spotlight
        </button>
      )}
      <span class="spacer" />
      <span class="capacity-meters">
        {capacityMeters.map((m) => (
          <CapacityMeter key={m.label} meter={m} />
        ))}
      </span>
      {pools.length > 0 && (
        <span class="count-chip" title={pools.map((p) => `${p.used} of ${p.size} ${p.name} in use`).join('; ')}>
          {pools.map((p) => (
            <span key={p.name} class="pool-count">
              <span>{p.name}</span>
              <b>
                {p.used}/{p.size}
              </b>
            </span>
          ))}
        </span>
      )}
      <button class="create-issue secondary" onClick={onCreateIssue} aria-label="Create Issue…" title="Create Issue…">
        <span class="codicon codicon-add" aria-hidden="true" /> Create Issue…
      </button>
      <button class="go-to-bead secondary" onClick={onGoTo} aria-label="Go to bead" title="Go to bead">
        <span class="codicon codicon-search" aria-hidden="true" />
      </button>
      <button class="sling" disabled={!canSling} onClick={onSling}>
        Sling…
      </button>
    </div>
  );
}

/** The five bd priority bands the epic list groups by (bw-reme.6). */
const EPIC_PRIORITIES = [0, 1, 2, 3, 4];

/**
 * Left column at full width; below ~1200 px the stylesheet hides the list and shows the dropdown.
 * Grouped by priority band (Q11: there is no true within-band order, so the picker groups by band
 * with a header per band; within a band, order stays by age, the order `epics` already arrives in).
 * A drag of the three-dots handle, or Alt+Up/Down on it, both end in `onReorder`/`onReset`, which
 * post the same reorder message the host validates and applies through the Set Epic Priority write
 * path (band-boundary-only: docs/decisions/product.md bw-bhmc.6).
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
  onToggleRankingMode,
  pinned,
  shown,
  onPin,
  onHover,
}: {
  epics: EpicRow[];
  focusEpicId?: string;
  /** The page's state spotlight, shared with the ledger bar: the mini bars pin and preview the same group. */
  pinned?: Group;
  shown?: Group;
  onPin: (group: Group) => void;
  onHover: (group: Group | undefined) => void;
  /** The spotlighted epic; a row click pins it while `spotlighting` (the graph in the all-epics view), else focuses it. */
  spotlightEpic?: string;
  spotlighting: boolean;
  onFocus: (id: string | undefined) => void;
  onSpotlight: (id: string | undefined) => void;
  onReorder: (id: string, priority: number) => void;
  onReset: () => void;
  /** Toggle Ranking Mode (bw-eazq.3): the sidebar's own `view/title` header control, beside Reset to suggested. */
  onToggleRankingMode: () => void;
}) {
  const [dragId, setDragId] = useState<string | undefined>(undefined);
  const [dropPriority, setDropPriority] = useState<number | undefined>(undefined);

  const groups = new Map<number, EpicRow[]>(EPIC_PRIORITIES.map((p) => [p, []]));
  for (const e of epics) {
    groups.get(e.priority)?.push(e);
  }

  // Populated by ref callbacks as this render commits; read back by the drag handlers created in
  // this same render, so they always see this render's elements, never a stale one.
  const headerEls = new Map<number, HTMLElement>();
  const rowEls = new Map<string, HTMLElement>();
  const rectOf = (el: HTMLElement | undefined): Rect => (el ? el.getBoundingClientRect() : { top: 0, bottom: 0 });
  const currentGroups = (): PriorityGroup[] =>
    EPIC_PRIORITIES.map((p) => ({
      priority: p,
      header: rectOf(headerEls.get(p)),
      rows: (groups.get(p) ?? []).map((e) => rectOf(rowEls.get(e.id))),
    }));

  const onListDragOver = (ev: DragEvent) => {
    if (dragId === undefined) {
      return;
    }
    ev.preventDefault();
    setDropPriority(dropTargetPriority(ev.clientY, currentGroups()));
  };

  const onListDrop = (ev: DragEvent) => {
    if (dragId === undefined) {
      return;
    }
    ev.preventDefault();
    const id = dragId;
    const target = dropPriority;
    setDragId(undefined);
    setDropPriority(undefined);
    if (target !== undefined) {
      onReorder(id, target);
    }
  };

  const onHandleKeyDown = (ev: KeyboardEvent, e: EpicRow) => {
    const target = epicHandleKeyTarget(ev.key, ev.altKey, e.priority);
    if (target !== undefined) {
      ev.preventDefault();
      onReorder(e.id, target);
    }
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
        <button class="toggle-ranking-mode" onClick={onToggleRankingMode} aria-label="Toggle Ranking Mode" title="Toggle Ranking Mode">
          <span class="codicon codicon-list-ordered" aria-hidden="true" />
        </button>
      </div>
      <div class="epic-list" onDragOver={onListDragOver} onDrop={onListDrop}>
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
        {/* Every band shows while a drag is in progress, an empty one included: it is still a drop target. */}
        {EPIC_PRIORITIES.filter((p) => dragId !== undefined || (groups.get(p)?.length ?? 0) > 0).map((p) => {
          const rows = groups.get(p) ?? [];
          return (
            <section key={`epic-group-${p}`} class="epic-group">
              <h2
                ref={(el) => {
                  if (el) {
                    headerEls.set(p, el);
                  }
                }}
                class={`epic-group-head${dropPriority === p ? ' drop-target' : ''}`}
              >
                P{p} <span class="count">{rows.length}</span>
              </h2>
              <ul>
                {rows.map((e) => (
                  <li
                    key={e.id}
                    ref={(el) => {
                      if (el) {
                        rowEls.set(e.id, el);
                      }
                    }}
                    class={`epic-row stripe-${e.stripe}${spotlightEpic !== undefined && spotlightEpic !== e.id ? ' dimmed' : ''}${dragId === e.id ? ' dragging' : ''}`}
                  >
                    <div class="epic-reorder" role="group" aria-label={`Move ${e.id}`}>
                      <button
                        class="handle"
                        draggable
                        aria-label={`Move ${e.id} (drag, or Alt+Up or Alt+Down)`}
                        title="Move (drag, or Alt+Up / Alt+Down)"
                        onDragStart={(ev) => {
                          ev.dataTransfer?.setData('text/plain', e.id);
                          setDragId(e.id);
                        }}
                        onDragEnd={() => {
                          setDragId(undefined);
                          setDropPriority(undefined);
                        }}
                        onKeyDown={(ev) => onHandleKeyDown(ev, e)}
                      >
                        <span class="grip" aria-hidden="true" />
                      </button>
                    </div>
                    <div class="epic-body">
                    <button
                      class={`epic stripe-${e.stripe}`}
                      aria-pressed={spotlighting && focusEpicId === undefined ? e.id === spotlightEpic : e.id === focusEpicId}
                      {...contextProps(e.id, undefined, undefined, false, false, true)}
                      onClick={() => (spotlighting && focusEpicId === undefined ? onSpotlight(e.id === spotlightEpic ? undefined : e.id) : onFocus(e.id))}
                    >
                      <span class="grow">
                        <span class="title">
                          <span class="id">{e.id}</span> <span class="epic-prio">P{e.priority}</span> {e.title}
                        </span>
                      </span>
                    </button>
                    <StateBar mini segments={e.stateBar} pinned={pinned} shown={shown} onPin={onPin} onHover={onHover} />
                    </div>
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
            </section>
          );
        })}
      </div>
    </nav>
  );
}

const GROUPS: Array<{ title: string; of: (b: BeadRow) => boolean }> = [
  { title: 'Eligible', of: (b) => b.state === 'ready' },
  { title: 'In flight', of: (b) => ['in-session', 'session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'outside'].includes(b.state) },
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
  pending = NO_PENDING,
  failures = NO_FAILURE,
}: {
  beads: BeadRow[];
  epics: EpicRow[];
  focusEpicId?: string;
  selected?: BeadColumn;
  onSelect: Select;
  onAction: (kind: ActionKind, id: string) => void;
  onOpenDetails: Select;
  /** Pending sling (bw-xuhh): which rows are mid-sling, and their current phase text. */
  pending?: PendingMap;
  /** Pending sling (bw-xuhh AC6): which rows' last sling was refused, and why. */
  failures?: FailureMap;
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
                const rowPending = pending[b.id];
                const rowFailure = !rowPending ? failures[b.id] : undefined;
                return (
                  <li key={b.id}>
                    <button
                      class={`row state-${b.state}${epic ? ` stripe-${epic.stripe}` : ''}${rowPending ? ' pending-sling' : ''}${rowFailure ? ' sling-failed' : ''}`}
                      aria-pressed={open}
                      aria-expanded={open}
                      aria-controls={open ? `detail-${b.id}` : undefined}
                      aria-busy={rowPending ? true : undefined}
                      {...contextProps(b.id, b.state, b.session, b.terminal === true, b.manualClaim, false, b.held, b.ended === true, b.stalled === true)}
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
                        {rowPending ? (
                          <>
                            <span class="codicon codicon-sync spin codicon-modifier-spin" aria-hidden="true" /> {rowPending.phase ?? 'Slinging…'}
                          </>
                        ) : rowFailure ? (
                          <>
                            <span class="codicon codicon-warning" aria-hidden="true" /> Not slung: {rowFailure}
                          </>
                        ) : (
                          <>
                            {b.stateLabel}
                            {b.manualClaim ? ` · in chat ${shortSession(b.session)}` : ''}
                            {b.sessionDead ? ' · ended' : ''}
                            {b.stale ? ' · stale' : ''}
                          </>
                        )}
                      </span>
                    </button>
                    {open && selected && (
                      <div class={`bead-detail${epic ? ` stripe-${epic.stripe}` : ''}`} id={`detail-${b.id}`} ref={detailRef} role="region" aria-label={`Bead ${b.id}`} {...contextProps(b.id, b.state, b.session, b.terminal === true, b.manualClaim, false, b.held, b.ended === true, b.stalled === true)}>
                        <BeadWhy column={selected} epics={epics} onSelect={onSelect} />
                        <div class="actions">
                          {selected.actions.map((a, n) => {
                            const slinging = a.kind === 'sling' && pending[selected.id] !== undefined;
                            return (
                              <button key={a.kind + n} class={n === 0 ? 'primary' : 'secondary'} aria-disabled={slinging} onClick={() => onAction(a.kind, selected.id)}>
                                {slinging ? (pending[selected.id]?.phase ?? 'Slinging…') : a.label}
                              </button>
                            );
                          })}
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
        {icon === ACTIVITY_GLYPH_ICON ? <BeadweaverMark size={16} working={false} /> : <span class={`codicon codicon-${icon}`} aria-hidden="true" />} <b>{word}</b> <span class="meta">· {ATTENTION_WORD[column.attention]}</span>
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
              <button class={`epic-card stripe-${c.stripe} live-${c.live}`} {...contextProps(c.id, undefined, undefined, false, false, true)} onClick={() => onOpen(c.id)}>
                <span class="card-head">
                  <span class="rank">{c.rank}</span>
                  <span class="title">
                    <span class="id">{c.id}</span> {c.title}
                  </span>
                </span>
                {c.capstone && <span class="capstone">{c.capstone}</span>}
                {segments.every((s) => s.n === 0) ? (
                  <p class="bar-empty">No open beads</p>
                ) : (
                  <span class="bar" role="img" aria-label={segments.map((s) => `${s.n} ${s.label}`).join(', ')}>
                    {segments.filter((s) => s.n > 0).map((s) => (
                      <span key={s.cls} class={`seg ${s.cls}`} style={{ flexGrow: s.n }} title={`${s.n} ${s.label}`} />
                    ))}
                  </span>
                )}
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
