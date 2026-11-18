import type { ComponentChildren, ComponentProps, Ref } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { epicColumnTracks } from '../../src/views/epicColumn';
import type {
  ActionKind,
  BeadColumn,
  BeadRow,
  DispatchView,
  EpicRow,
  PeekRef,
  TextSegment,
} from '../../src/views/dispatchPanelModel';
import type { Attention, Group } from '../../src/dispatch/model/dispatch';
import type { Neighbours, RowRect } from '../../src/dispatch/model/epicReorder';
import { contextProps } from '../../src/views/beadContext';
import { STATE_LABEL, STATE_MEANING, UNBLOCK_GROUP_LABEL } from '../../src/views/dispatchPanelModel';
import { dropNeighbours, keyNeighbours } from '../../src/dispatch/model/epicReorder';
import { compareStackRank } from '../../src/dispatch/model/stackRank';
import { type FailureMap, NO_FAILURE, NO_PENDING, type PendingMap } from '../../src/views/pendingSling';
import { StateBar } from './stateBar';
import { CapacityMeters, CapacityWarningRow } from './capacityMeter';
import '../shared/beadweaverMark.css';
import type { LaneCard } from '../../src/views/dispatchGraphModel';
import { type CardKind, KIND_SHAPE } from '../../src/views/cardAnatomy';
import type { CardAction } from './graph';

type Select = (id: string) => void;

/**
 * Free text the host split into mention segments (bw-suxd.6, docs/design/bead-mentions.md): each mention a focusable
 * pill whose context carries every flag explicitly, so right-click gives that bead's verbs and none of the enclosing
 * element's; the rest plain text.
 */
function Mentions({ segments }: { segments: TextSegment[] }) {
  return (
    <>
      {segments.map(({ text, mention: m }, n) =>
        m ? (
          <span key={n} class="bead-pill" tabindex={0} title={`${m.title} -- right-click for its verbs`} {...contextProps(text, m.state, m.session ? text : undefined, m.terminal, m.manual, m.epic, m.held)}>
            {text}
          </span>
        ) : (
          text
        ),
      )}
    </>
  );
}

/** A session id short enough to fit a bead row's chip without hover (bw-vsnu). */
const shortSession = (id: string | undefined): string => (id ?? '').slice(0, 8);

/**
 * The ledger row (rev-4 §2): the one 7-state bar (`StateBar`, bw-reme.3) drawn at each segment's attention level
 * with its count, the two capacity mini-meters (bw-hjrn.2; `CapacityMeters`, shared with the sidebar strip,
 * bw-hjrn.16) and, while a period is running low, the low-fuel row under them (bw-hjrn.9), the pools chip (any `beadweaver.pools`, bw-hjrn.4;
 * the session cap itself shows only in the slot planner, bw-hxxz), and the Sling... button. Replaces the
 * dispatch bar, slot strip, held strip and the seven standalone legend chips.
 */
export function LedgerRow({
  stateBar,
  capacityMeters,
  capacityWarning,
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
  onSortByScore,
}: {
  stateBar: DispatchView['stateBar'];
  capacityMeters: DispatchView['capacityMeters'];
  /** The low-fuel row (bw-hjrn.9), on its own line at the row's end; absent while neither period is running low. */
  capacityWarning?: DispatchView['capacityWarning'];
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
  /** Sort by score… (bw-kkqa.2): asks which list (the epics, or one epic's beads) before rewriting its stack rank. */
  onSortByScore: () => void;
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
      <CapacityMeters meters={capacityMeters} />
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
      <button class="sort-by-score secondary" onClick={onSortByScore} aria-label="Sort by score…" title="Sort by score…: rewrite the stack rank of the epics, or of one epic's beads, by priority then score">
        <span class="codicon codicon-sort-precedence" aria-hidden="true" />
      </button>
      <button class="go-to-bead secondary" onClick={onGoTo} aria-label="Go to bead" title="Go to bead">
        <span class="codicon codicon-search" aria-hidden="true" />
      </button>
      <button class="sling" disabled={!canSling} onClick={onSling}>
        Start…
      </button>
      <CapacityWarningRow warning={capacityWarning} />
    </div>
  );
}

/**
 * The Dispatch grid's left side (bw-tzap.2, bw-peny): the epic column and its splitter, which also folds it (dragged
 * past the minimum width, or Left at the minimum) and, folded, stays as a thin divider at the left edge that reopens
 * it. Controlled: the page owns `collapsed` and the dragged `width` (kept apart, so expanding restores the width),
 * and persists both.
 */
export function EpicCols({
  collapsed,
  width,
  colsRef,
  picker,
  splitter,
  children,
}: {
  collapsed: boolean;
  width: number;
  colsRef?: Ref<HTMLDivElement>;
  picker: ComponentProps<typeof EpicPicker>;
  splitter: { onPointerDown: (e: PointerEvent) => void; onKeyDown: (e: KeyboardEvent) => void };
  /** The centre column. */
  children?: ComponentChildren;
}) {
  return (
    <div class="cols" ref={colsRef} style={{ gridTemplateColumns: epicColumnTracks(collapsed, width) }}>
      {!collapsed && (
        <div class="epic-col">
          <EpicPicker {...picker} />
        </div>
      )}
      <div
        class={collapsed ? 'col-splitter collapsed' : 'col-splitter'}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the epic column"
        aria-valuenow={collapsed ? 0 : width}
        aria-valuemin={0}
        tabIndex={0}
        onPointerDown={splitter.onPointerDown}
        onKeyDown={splitter.onKeyDown}
      />
      {children}
    </div>
  );
}

/**
 * Left column at full width; below ~1200 px the stylesheet hides the list and shows the dropdown.
 * One flat list in stack-rank order (the order `epics` arrives in; bw-kkqa.1). A drag of the handle, or
 * Alt+Up/Down on it, ends in `onReorder` with the moved epic's new neighbours; the host rewrites that
 * epic's stack rank only, never its bd priority (the P-number on each row is display only).
 */
export function EpicPicker({
  epics,
  focusEpicId,
  spotlightEpic,
  spotlighting,
  onFocus,
  onSpotlight,
  onReorder,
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
  /** The spotlighted epic; the row's filter button pins it (bw-hanx); a row click focuses (navigates to) the epic. */
  spotlightEpic?: string;
  spotlighting: boolean;
  onFocus: (id: string | undefined) => void;
  onSpotlight: (id: string | undefined) => void;
  onReorder: (id: string, to: Neighbours) => void;
}) {
  const [dragId, setDragId] = useState<string | undefined>(undefined);
  const [drop, setDrop] = useState<Neighbours | undefined>(undefined);

  // Populated by ref callbacks as this render commits; read back by the drag handlers created in
  // this same render, so they always see this render's elements, never a stale one.
  const rowEls = new Map<string, HTMLElement>();
  const currentRows = (): RowRect[] =>
    epics.map((e) => {
      const r = rowEls.get(e.id)?.getBoundingClientRect();
      return { id: e.id, top: r?.top ?? 0, bottom: r?.bottom ?? 0 };
    });

  const onListDragOver = (ev: DragEvent) => {
    if (dragId === undefined) {
      return;
    }
    ev.preventDefault();
    setDrop(dropNeighbours(ev.clientY, currentRows(), dragId));
  };

  const onListDrop = (ev: DragEvent) => {
    if (dragId === undefined) {
      return;
    }
    ev.preventDefault();
    const id = dragId;
    const target = drop;
    setDragId(undefined);
    setDrop(undefined);
    if (target !== undefined) {
      onReorder(id, target);
    }
  };

  const onHandleKeyDown = (ev: KeyboardEvent, e: EpicRow) => {
    const target = keyNeighbours(ev.key, ev.altKey, epics.map((x) => x.id), e.id);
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
        <section class="epic-group">
              <ul>
                {epics.map((e) => (
                  <li
                    key={e.id}
                    ref={(el) => {
                      if (el) {
                        rowEls.set(e.id, el);
                      }
                    }}
                    class={`epic-row stripe-${e.stripe}${spotlightEpic !== undefined && spotlightEpic !== e.id ? ' dimmed' : ''}${dragId === e.id ? ' dragging' : ''}${drop?.after === e.id ? ' drop-above' : ''}${drop?.before === e.id ? ' drop-below' : ''}`}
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
                          setDrop(undefined);
                        }}
                        onKeyDown={(ev) => onHandleKeyDown(ev, e)}
                      >
                        <span class="grip" aria-hidden="true" />
                      </button>
                    </div>
                    <div class="epic-body">
                    <button
                      class={`epic stripe-${e.stripe}`}
                      aria-pressed={e.id === focusEpicId}
                      {...contextProps(e.id, undefined, undefined, false, false, true)}
                      onClick={() => onFocus(e.id)}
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
                      class="epic-filter"
                      aria-label={`Spotlight ${e.id} in the graph`}
                      title="Spotlight this epic in the graph"
                      aria-pressed={focusEpicId === undefined && spotlighting && e.id === spotlightEpic}
                      onClick={() => {
                        if (focusEpicId !== undefined) {
                          onFocus(undefined);
                          onSpotlight(e.id);
                        } else {
                          onSpotlight(e.id === spotlightEpic ? undefined : e.id);
                        }
                      }}
                    >
                      <span class="codicon codicon-filter" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
        </section>
      </div>
    </nav>
  );
}

const GROUPS: Array<{ title: string; of: (b: BeadRow) => boolean }> = [
  { title: 'Eligible', of: (b) => b.state === 'ready' },
  { title: 'In flight', of: (b) => ['in-session', 'session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'outside'].includes(b.state) },
  { title: 'Gated', of: (b) => b.state === 'gated' },
  { title: 'Blocked', of: (b) => b.state === 'waiting' },
  { title: 'Deferred', of: (b) => b.state === 'deferred' },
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
  onReorder,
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
  /** A drag or Alt+Up/Down of a bead among the beads of its epic in the same group (bw-kkqa.1). */
  onReorder: (id: string, to: Neighbours) => void;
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
  const [dragId, setDragId] = useState<string | undefined>(undefined);
  const [drop, setDrop] = useState<Neighbours | undefined>(undefined);
  // This render's row elements, read back by this render's drag handlers (as in EpicPicker).
  const rowEls = new Map<string, HTMLElement>();
  /** The visible rows of `moved`'s epic in its group, top to bottom: the only neighbours a drop can name. */
  const siblingRects = (rows: BeadRow[], moved: BeadRow): RowRect[] =>
    rows
      .filter((r) => r.epicId === moved.epicId)
      .map((r) => {
        const rect = rowEls.get(r.id)?.getBoundingClientRect();
        return { id: r.id, top: rect?.top ?? 0, bottom: rect?.bottom ?? 0 };
      });
  return (
    <main class="beads">
      {GROUPS.map((g) => {
        const rows = shown
          .filter(g.of)
          .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || compareStackRank(a.stackRank, b.stackRank) || a.effectivePriority - b.effectivePriority || (a.id < b.id ? -1 : 1));
        const dragged = dragId !== undefined ? rows.find((r) => r.id === dragId) : undefined;
        return rows.length === 0 ? null : (
          <section
            key={g.title}
            onDragOver={(ev: DragEvent) => {
              if (dragged?.epicId !== undefined) {
                ev.preventDefault();
                setDrop(dropNeighbours(ev.clientY, siblingRects(rows, dragged), dragged.id));
              }
            }}
            onDrop={(ev: DragEvent) => {
              if (dragged?.epicId === undefined) {
                return;
              }
              ev.preventDefault();
              const target = drop;
              setDragId(undefined);
              setDrop(undefined);
              if (target !== undefined) {
                onReorder(dragged.id, target);
              }
            }}
          >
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
                    <div
                      class={`bead-row${dragId === b.id ? ' dragging' : ''}${drop?.after === b.id ? ' drop-above' : ''}${drop?.before === b.id ? ' drop-below' : ''}`}
                      ref={(el) => {
                        if (el) {
                          rowEls.set(b.id, el);
                        }
                      }}
                    >
                    {b.epicId !== undefined && (
                      <button
                        class="handle"
                        draggable
                        aria-label={`Move ${b.id} (drag, or Alt+Up or Alt+Down)`}
                        title="Move within its epic (drag, or Alt+Up / Alt+Down)"
                        onDragStart={(ev) => {
                          ev.dataTransfer?.setData('text/plain', b.id);
                          setDragId(b.id);
                        }}
                        onDragEnd={() => {
                          setDragId(undefined);
                          setDrop(undefined);
                        }}
                        onKeyDown={(ev) => {
                          const target = keyNeighbours(ev.key, ev.altKey, rows.filter((r) => r.epicId === b.epicId).map((r) => r.id), b.id);
                          if (target !== undefined) {
                            ev.preventDefault();
                            onReorder(b.id, target);
                          }
                        }}
                      >
                        <span class="grip" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      class={`row state-${b.state}${epic ? ` stripe-${epic.stripe}` : ''}${rowPending ? ' pending-sling' : ''}${rowFailure ? ' sling-failed' : ''}`}
                      aria-pressed={open}
                      aria-expanded={open}
                      aria-controls={open ? `detail-${b.id}` : undefined}
                      aria-busy={rowPending ? true : undefined}
                      {...contextProps(b.id, b.state, b.session, b.terminal === true, b.manualClaim, false, b.held, b.ended === true, b.stalled === true, b.neverStarted === true)}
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
                            <span class="codicon codicon-sync spin codicon-modifier-spin" aria-hidden="true" /> {rowPending.phase ?? 'Starting…'}
                          </>
                        ) : rowFailure ? (
                          <>
                            <span class="codicon codicon-warning" aria-hidden="true" /> Not started: {rowFailure}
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
                    </div>
                    {open && selected && (
                      <div class={`bead-detail${epic ? ` stripe-${epic.stripe}` : ''}`} id={`detail-${b.id}`} ref={detailRef} role="region" aria-label={`Bead ${b.id}`} {...contextProps(b.id, b.state, b.session, b.terminal === true, b.manualClaim, false, b.held, b.ended === true, b.stalled === true, b.neverStarted === true)}>
                        <BeadWhy column={selected} epics={epics} onSelect={onSelect} />
                        <div class="actions">
                          {selected.actions.map((a, n) => {
                            const slinging = a.kind === 'sling' && pending[selected.id] !== undefined;
                            return (
                              <button key={a.kind + n} class={n === 0 ? 'primary' : 'secondary'} aria-disabled={slinging} onClick={() => onAction(a.kind, selected.id)}>
                                {slinging ? (pending[selected.id]?.phase ?? 'Starting…') : a.label}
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
      {column.whyBar && <WhyBarView bar={column.whyBar} />}
      {column.gates.length > 0 && (
        <div class="gates" aria-label="Gates">
          {column.gates.map((g) => (
            <span key={g.gate} class={`gate ${g.ok ? 'ok' : 'fail'}`} title={g.detail}>
              {g.ok ? '✓' : '✕'} {g.gate}
            </span>
          ))}
        </div>
      )}
      <p class="reason">
        <Mentions segments={column.reasonText} />
      </p>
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

const WHY_LABEL: Record<string, string> = { value: 'Value', flywheel: 'Flywheel', unblocks: 'Unblocks', inflight: 'In flight', age: 'Age' };

/** The score as stacked contributions (bw-1wr.15); hatched where unjudged, with the trust marks beneath. Draws the model's `WhyBar` as is. */
function WhyBarView({ bar }: { bar: NonNullable<BeadColumn['whyBar']> }) {
  const marks = [bar.unjudged && 'Unjudged', bar.stale && 'Judgment stale', bar.humanSet && 'Human-set', bar.moved && 'Planner moved this'].filter(Boolean);
  return (
    <div class="why-bar" aria-label={`Score ${bar.score.toFixed(1)}`}>
      <div class="why-bar-track">
        {bar.segments.map((s) => (
          <span
            class={`why-seg why-${s.term}${s.hatched ? ' hatched' : ''}`}
            style={{ flexGrow: s.width }}
            title={`${WHY_LABEL[s.term]} ${s.width.toFixed(1)}${s.hatched ? ' (unjudged)' : ''}`}
          />
        ))}
      </div>
      <p class="meta">
        Score {bar.score.toFixed(1)}
        {marks.length > 0 ? ` · ${marks.join(' · ')}` : ''}
      </p>
    </div>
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

/** The icon shape of a kind (bw-zwhb), shared by the card header and Peek's. */
function PeekKindIcon({ kind }: { kind: CardKind }) {
  return <span class={`kind-icon kind-${KIND_SHAPE[kind]}`} aria-hidden="true" />;
}

/**
 * Peek (rev-4 §3, bw-vczt.7; docked beside the board since bw-zwhb): the selected card's state, id chip (click to copy),
 * title, description and the metadata the card has no room for -- Epic, Depends on, Verify -- with the primary verb
 * as a button, then View verify log and Open in panel. `card` is the board's own card for the bead, so its kind, icon
 * and word are the card's.
 */
export function Peek({
  column,
  epics,
  card,
  onClose,
  onSelect,
  onSling,
  onOpen,
  onAction,
}: {
  column: BeadColumn;
  epics: EpicRow[];
  card: LaneCard;
  onClose: () => void;
  onSelect: Select;
  onSling: Select;
  onOpen: Select;
  onAction: CardAction;
}) {
  const epic = epics.find((e) => e.id === column.epicId);
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [column.id]);
  const copy = () => {
    void navigator.clipboard?.writeText(column.id);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };
  const primary =
    card.state === 'ready' || card.state === 'waiting'
      ? { label: card.state === 'ready' ? 'Start' : 'Queue', run: () => onSling(column.id) }
      : card.kind === 'decision'
        ? { label: 'Decide…', run: () => onAction(column.id, card.state === 'awaiting-merge' ? 'mergeReview' : 'viewDecision') }
        : card.kind === 'running'
          ? { label: 'Open session', run: () => onAction(column.id, 'showSession') }
          : undefined;
  return (
    <>
      <span class={`peek-edge kind-${card.kind}`} aria-hidden="true" />
      <p class="peek-state">
        <PeekKindIcon kind={card.kind} />
        <button type="button" class="id-chip" title="Copy the bead id" onClick={copy}>
          {copied ? 'Copied' : column.id}
        </button>
        <b class="state-label">{card.word}</b>
        <button type="button" class="close" aria-label="Close" title="Close (Space or Escape)" onClick={onClose}>
          <span class="codicon codicon-close" aria-hidden="true" />
        </button>
      </p>
      <h3 class="peek-title">{column.title}</h3>
      <p class="reason">
        <Mentions segments={column.reasonText} />
      </p>
      {card.excerpt !== undefined && <p class="meta peek-description">{card.excerpt}</p>}
      <dl class="peek-meta">
        <dt>Epic</dt>
        <dd>{epic ? epic.title : 'No epic'}</dd>
        <dt>Depends on</dt>
        <dd>{column.waitingOn.length === 0 ? 'Nothing' : column.waitingOn.map((r) => r.id).join(', ')}</dd>
        <dt>Verify</dt>
        <dd>{card.kind === 'done' ? 'Passed' : card.kind === 'failed' ? 'Failed' : card.state === 'verifying' ? 'Running' : 'Not yet'}</dd>
      </dl>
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
      <div class="peek-actions">
        {primary && (
          <button type="button" class="primary" onClick={primary.run}>
            {primary.label}
          </button>
        )}
        <button type="button" class="secondary" onClick={() => onAction(column.id, 'viewVerifyLog')}>
          View verify log
        </button>
        <button type="button" class="secondary" onClick={() => onOpen(column.id)}>
          Open in panel
        </button>
      </div>
      <p class="meta peek-hint">↑ ↓ ← → peek the next bead · Esc close</p>
    </>
  );
}
