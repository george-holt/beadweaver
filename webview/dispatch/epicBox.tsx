import { contextProps } from '../../src/views/beadContext';
import { MoreActions } from '../shared/MoreActions';
import type { Box } from '../../src/views/dependencyLayout';
import type { EpicRow } from '../../src/views/dispatchPanelModel';
import { type CardKind, KIND_LABEL, doneText, kindCounts } from '../../src/views/cardAnatomy';
import { collapseAllRule } from '../../src/views/epicCollapse';
import { StateBar } from './stateBar';

/** One epic's (or Other's, or No epic's) box: the epic row it comes from (unset for Other / No epic), plus what the
 * box draws that `EpicRow` does not already carry. */
export interface EpicBox {
  id: string;
  title: string;
  other: boolean;
  epic?: EpicRow;
  open: number;
  done: number;
  /** The longest chain of open blockers (`DispatchItem.steps`) among this group's own open beads. */
  steps: number;
  /** Every bead in the group, one entry each, closed ones as 'done' (bw-zwhb): the header's one-segment-per-bead bar and legend. Unset: the epic's own mini state bar. */
  kinds?: CardKind[];
}

/** The collapse control of an epic group (bw-tujc): `collapsed` is the group's state, `onToggle` flips it in the page state. */
export interface Fold {
  collapsed: boolean;
  onToggle: () => void;
}

/** The reorder control of a Graph lane head (bw-jxpx): `onMove` is called for Alt+Up / Alt+Down on the focused head or its grip, `onDragStart` / `onDragEnd` for the grip's drag. */
export interface Move {
  onMove: (direction: 'up' | 'down') => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

/**
 * The per-epic fold control (bw-wxtv), one component for every render site: a leading twistie left of the epic's title,
 * chevron-down when expanded and chevron-right when collapsed, as in VS Code trees. A native button, so Enter / Space work.
 */
export function FoldButton({ fold, title }: { fold: Fold; title: string }) {
  const verb = fold.collapsed ? 'Expand' : 'Collapse';
  return (
    <button type="button" class="epic-fold" aria-expanded={!fold.collapsed} aria-label={`${verb} ${title}`} title={`${verb} ${title}`} onClick={fold.onToggle}>
      <span class={`codicon codicon-chevron-${fold.collapsed ? 'right' : 'down'}`} aria-hidden="true" />
    </button>
  );
}

/**
 * The toolbar toggle (bw-wxtv): Collapse all while any of the view's epics is expanded, Expand all once every one is
 * collapsed (`collapseAllRule`), with the codicons VS Code tree title bars use. Same size, hover and focus ring as the twistie.
 */
export function CollapseAllToggle({ ids, collapsed, onSet }: { ids: readonly string[]; collapsed: readonly string[]; onSet: (next: string[]) => void }) {
  if (ids.length === 0) {
    return null;
  }
  const rule = collapseAllRule(ids, collapsed);
  return (
    <button type="button" class="fold-toggle" data-action={rule.action} aria-label={rule.label} title={rule.label} onClick={() => onSet(rule.next)}>
      <span class={`codicon codicon-${rule.icon}`} aria-hidden="true" />
    </button>
  );
}

/**
 * The one epic header control (bw-tzap.6): rank, title, the "need you" flag, the mini state bar, the open / done counts
 * and the step count. The Dependencies view's groups and the Graph view's lanes draw it as the header of each epic's group, and a
 * collapsed epic is this box at card size. Right-click opens the epic's context menu; Other / No epic get none.
 */
export function EpicBoxView({ box, data, fold, strip, move }: { box: Box; data: EpicBox; fold?: Fold; strip?: boolean; move?: Move }) {
  const e = data.epic;
  const needsYou = e?.stateBar.find((s) => s.group === 'you');
  const act = (needsYou?.count ?? 0) > 0;
  // `strip` (bw-cdjv): the header drawn as the top strip of its group's boundary, with no border or card look of its own.
  const cls = ['dep-box', strip ? 'strip' : '',data.other ? 'other' : e ? `stripe-${e.stripe}` : '', act ? 'act' : '', fold?.collapsed ? 'collapsed' : ''].filter(Boolean).join(' ');
  const content = (
    <>
      {!data.other && e && (data.kinds ? <b class="rank id-chip">{data.id}</b> : <b class="rank">#{e.rank}</b>)}
      <span class="title" title={data.title}>
        {data.title}
      </span>
      {data.kinds && <span class="group-done">{doneText(data.kinds.filter((k) => k === 'done').length, data.kinds.length)}</span>}
      {act && !data.kinds && (
        <span class="flag" title={`${needsYou!.count} need the user`}>
          <span class="codicon codicon-bell-dot" aria-hidden="true" /> {needsYou!.count}
        </span>
      )}
    </>
  );
  return (
    <div
      class={cls}
      style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }}
      data-epic={data.id}
      data-collapsed={fold ? String(fold.collapsed) : undefined}
      {...(move ? { tabIndex: 0, 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown', onKeyDown: (ev: KeyboardEvent) => onMoveKey(ev, move) } : {})}
      {...(data.other ? {} : contextProps(data.id, undefined, undefined, false, false, true))}
    >
      {move && (
        <button
          type="button"
          class="handle"
          draggable
          aria-label={`Move ${data.id} (drag, or Alt+Up or Alt+Down)`}
          title="Move (drag, or Alt+Up / Alt+Down)"
          onDragStart={(ev) => {
            ev.dataTransfer?.setData('text/plain', data.id);
            move.onDragStart();
          }}
          onDragEnd={move.onDragEnd}
        >
          <span class="grip" aria-hidden="true" />
        </button>
      )}
      {/* The leading twistie of the title row, a sibling of the title text (never inside it): the same control in a lane strip, a collapsed box and a loose-bead tag. */}
      <div class="dep-box-title">
        {fold && <FoldButton fold={fold} title={data.title} />}
        {content}
      </div>
      {/* The ⋯ More Actions button, as a card has (bw-hnwp): the epic's menu opens from the header's right edge, not from wherever it was right-clicked (bw-ddse). Always shown: a header has no hover state to wait for. */}
      {!data.other && <MoreActions context={contextProps(data.id, undefined, undefined, false, false, true)} shown class="epic-more" />}
      {data.kinds ? <GroupBar kinds={data.kinds} /> : e && <StateBar mini segments={e.stateBar} onPin={() => {}} onHover={() => {}} />}
      {!data.kinds && (
        <span class="dep-box-meta">
          <span class="meta">
            {data.open} open{data.done > 0 ? ` · ${data.done} done` : ''}
          </span>
          {data.steps > 0 && (
            <span class="meta chain">
              <span class="codicon codicon-list-ordered" aria-hidden="true" /> {data.steps} step{data.steps === 1 ? '' : 's'}
            </span>
          )}
        </span>
      )}
    </div>
  );
}

function onMoveKey(ev: KeyboardEvent, move: Move): void {
  if (ev.altKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
    ev.preventDefault();
    move.onMove(ev.key === 'ArrowUp' ? 'up' : 'down');
  }
}

/** The group header's bar (bw-zwhb): one 6px segment per bead, done -> running -> needs decision -> ready -> blocked, coloured by state, with a legend counting each state under it. */
function GroupBar({ kinds }: { kinds: CardKind[] }) {
  const counts = kindCounts(kinds);
  return (
    <>
      <span class="group-bar" role="img" aria-label={counts.map((c) => `${c.count} ${KIND_LABEL[c.kind].toLowerCase()}`).join(', ')}>
        {counts.flatMap((c) => Array.from({ length: c.count }, (_, n) => <i key={`${c.kind}${n}`} class={`seg kind-${c.kind}`} />))}
      </span>
      <span class="group-legend">
        {counts.map((c) => (
          <span key={c.kind} class="legend-item">
            <i class={`dot kind-${c.kind}`} aria-hidden="true" /> {c.count} {KIND_LABEL[c.kind].toLowerCase()}
          </span>
        ))}
      </span>
    </>
  );
}
