import type { RootCause, TraceView } from '../../src/views/rootCause';
import { WHOSE_MOVE_GROUPS } from '../../src/views/rootCause';
import { STATE_LABEL, verbsOf } from '../../src/views/dispatchPanelModel';
import './trace.css';

type RunVerb = (id: string) => void;
type GroupKey = (typeof WHOSE_MOVE_GROUPS)[number];

/** A whose-move group's header text (docs/design/dependency-graph.md §3.1's table, minus its "Yours, in progress" row, which this trace panel's own centre card already shows). */
const GROUP_LABEL: Record<GroupKey, string> = {
  you: 'Waiting on the user',
  nobody: "Nobody's started it",
  notReady: 'Not ready to start',
  system: 'The system has it',
  outside: 'In progress outside the dispatcher',
};

function CauseButton({ cause, primary, onRun }: { cause: RootCause; primary: boolean; onRun: RunVerb }) {
  if (!cause.verb) {
    return null;
  }
  const label = verbsOf({ state: cause.state })[0]?.label ?? 'Open bead';
  return (
    <button class={`trace-verb${primary ? ' primary' : ''}`} onClick={() => onRun(cause.id)}>
      {label}
    </button>
  );
}

function CauseRow({ cause, fastest, onRun }: { cause: RootCause; fastest: boolean; onRun: RunVerb }) {
  return (
    <li class={`trace-cause${fastest ? ' trace-fastest' : ''}`}>
      <span class="grow">
        <span class="title">{cause.title}</span>
        <span class="meta">
          {cause.id} · {STATE_LABEL[cause.state]} · {cause.hops} {cause.hops === 1 ? 'step' : 'steps'} away
        </span>
      </span>
      <CauseButton cause={cause} primary={fastest} onRun={onRun} />
    </li>
  );
}

/**
 * The trace panel (docs/design/dependency-graph.md §3.1, bw-uczr.8), shown beside the Focus view: the
 * selected bead's headline ("N steps from starting"), the fastest root cause to act on, every root
 * cause grouped by whose move (`rootCauses`, uncapped -- unlike the Focus board's hop-capped columns),
 * the whole epics it directly waits on, and how many beads it unlocks. A group's own header is the
 * non-colour channel for who owns it (colour-never-the-only-signal); a root cause's button runs the
 * same command the bead's context menu would (`dispatchPanel.ts`'s `traceVerb`), since the cause is
 * usually several steps upstream and off screen -- reaching its own context menu is the click-hunt
 * this panel exists to remove.
 */
export function TracePane({ view, onRun }: { view: TraceView; onRun: RunVerb }) {
  if (!view.center) {
    return null;
  }
  const { center, fastest } = view;
  const groups = WHOSE_MOVE_GROUPS.map((key) => ({ key, causes: view.causes[key] })).filter((g) => g.causes.length > 0);

  return (
    <div class="trace-panel" role="group" aria-label={`Trace: ${center.title}`}>
      <h2>Trace</h2>
      <p class="trace-headline">
        {center.steps === 0 ? `${center.title} has nothing blocking it.` : `${center.title} is ${center.steps} ${center.steps === 1 ? 'step' : 'steps'} from starting.`}
      </p>
      {fastest && (
        <p class="trace-fastest-line">
          Fastest unblock: <strong>{fastest.title}</strong> <CauseButton cause={fastest} primary onRun={onRun} />
        </p>
      )}
      {groups.map((g) => (
        <div class="trace-group" key={g.key}>
          <h3>{GROUP_LABEL[g.key]}</h3>
          <ul>
            {g.causes.map((c) => (
              <CauseRow key={c.id} cause={c} fastest={fastest?.id === c.id} onRun={onRun} />
            ))}
          </ul>
        </div>
      ))}
      {view.epicWaits.length > 0 && (
        <div class="trace-group trace-epic-waits">
          <h3>Whole-epic waits</h3>
          <ul>
            {view.epicWaits.map((e) => (
              <li class="trace-epic-wait" key={e.id}>
                <span class="codicon codicon-milestone" aria-hidden="true" />
                <span class="title">{e.title}</span>
                <span class="meta">{e.id} · whole epic</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p class="trace-unlocks">unlocks {center.unblockCount}</p>
    </div>
  );
}
