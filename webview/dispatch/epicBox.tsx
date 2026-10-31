import { contextProps } from '../../src/views/beadContext';
import type { Box } from '../../src/views/dependencyLayout';
import type { EpicRow } from '../../src/views/dispatchPanelModel';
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
}

/**
 * The one epic header control (bw-tzap.6): rank, title, the "need you" flag, the mini state bar, the open / done counts
 * and the step count. The Dependencies view's epics level draws it as the epic's box (`onOpen` set: the title opens the
 * epic at the beads level); the beads level and the Graph view's lanes draw it as the header of each epic's group
 * (no `onOpen`: the title is plain). Right-click opens the epic's context menu; Other / No epic get none.
 */
export function EpicBoxView({ box, data, onOpen }: { box: Box; data: EpicBox; onOpen?: () => void }) {
  const e = data.epic;
  const needsYou = e?.stateBar.find((s) => s.group === 'you');
  const act = (needsYou?.count ?? 0) > 0;
  const cls = ['dep-box', data.other ? 'other' : e ? `stripe-${e.stripe}` : '', act ? 'act' : ''].filter(Boolean).join(' ');
  const content = (
    <>
      {!data.other && e && <b class="rank">#{e.rank}</b>}
      <span class="title" title={data.title}>
        {data.title}
      </span>
      {act && (
        <span class="flag" title={`${needsYou!.count} need you`}>
          <span class="codicon codicon-bell-dot" aria-hidden="true" /> {needsYou!.count}
        </span>
      )}
    </>
  );
  return (
    <div class={cls} style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }} {...(data.other ? {} : contextProps(data.id, undefined, undefined, false, false, true))}>
      {onOpen ? (
        <button type="button" class="dep-box-title" title={data.other ? 'Open the beads with no epic' : `Open ${data.title} at the beads level`} onClick={onOpen}>
          {content}
        </button>
      ) : (
        <div class="dep-box-title">{content}</div>
      )}
      {e && <StateBar mini segments={e.stateBar} onPin={() => {}} onHover={() => {}} />}
      <span class="dep-box-meta">
        <span class="meta">
          {data.open} open{data.done > 0 ? ` · ${data.done} done` : ''}
        </span>
        <span class="meta chain">
          <span class="codicon codicon-list-ordered" aria-hidden="true" /> {data.steps} step{data.steps === 1 ? '' : 's'}
        </span>
      </span>
    </div>
  );
}
