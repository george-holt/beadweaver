import type { EpicProgressRow, PlanningView, SortKey } from '../../src/views/planningPanelModel';
import { Burnup } from './burnup';

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'priority', label: 'Priority' },
  { key: 'percentDone', label: 'Percent done' },
  { key: 'lastActivity', label: 'Last activity' },
];

export function Progress(props: {
  view: PlanningView;
  onIncludeClosed(value: boolean): void;
  onSort(sort: SortKey): void;
  onOpen(id: string): void;
}) {
  const { view, onIncludeClosed, onSort, onOpen } = props;
  const up = view.sortDirection === 'asc';
  return (
    <div class="progress-tab">
      <div class="controls">
        <label class="include-closed">
          <input type="checkbox" checked={view.includeClosed} onChange={(e) => onIncludeClosed((e.target as HTMLInputElement).checked)} />
          Include closed
        </label>
        <div class="sort" role="group" aria-label="Sort epics by">
          {SORTS.map((s) => {
            const active = view.sort === s.key;
            return (
              <button key={s.key} aria-pressed={active} aria-label={active ? `${s.label}, ${up ? 'ascending' : 'descending'}` : undefined} onClick={() => onSort(s.key)}>
                {s.label}
                {active && <span class={`codicon codicon-arrow-${up ? 'up' : 'down'}`} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </div>
      {view.epics.length === 0 ? (
        <p class="note">No epics{view.includeClosed ? '' : ' open'}.</p>
      ) : (
        <ul class="epics">
          {view.epics.map((e) => (
            <EpicRow key={e.id} epic={e} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </div>
  );
}

function EpicRow({ epic, onOpen }: { epic: EpicProgressRow; onOpen(id: string): void }) {
  return (
    <li class={epic.closed ? 'closed' : undefined}>
      <button class="epic-row" onClick={() => onOpen(epic.id)} title={`Open ${epic.id} on the Dispatch graph`}>
        <span class="title">{epic.title}</span>
        <span class="counts">
          {epic.done}/{epic.total} done · {epic.inProgress} in progress · {epic.ready} ready · {epic.blocked} blocked
        </span>
        <div class="bar" role="img" aria-label={`${epic.percentDone}% done`}>
          <div class="fill" style={{ width: `${epic.percentDone}%` }} />
        </div>
        <span class="percent">{epic.percentDone}%</span>
        <Burnup points={epic.burnup} />
      </button>
    </li>
  );
}
