import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { EpicFilter, HostMessage } from '../../src/views/dispatchPanelModel';
import { Bar, BeadColumnView, BeadList, EpicMap, EpicPicker, HeldStrip, SlotStrip } from './components';
import { BeadGraph } from './graph';
import { Planner } from './planner';
import { installZoom, keepZoom } from '../../src/views/zoom';
import './dispatch.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void; getState(): unknown; setState(state: unknown): void };

const vscode = acquireVsCodeApi();
installZoom(vscode, window, document);

type Centre = 'list' | 'graph';
/** `showGraph` is handled as a nudge, never stored as the page's message. */
type RenderMessage = Exclude<HostMessage, { type: 'showGraph' }>;

function App() {
  const [message, setMessage] = useState<RenderMessage | undefined>();
  const [centre, setCentre] = useState<Centre>(() => ((vscode.getState() as { centre?: Centre } | undefined)?.centre === 'graph' ? 'graph' : 'list'));
  const choose = (next: Centre) => {
    setCentre(next);
    vscode.setState(keepZoom(vscode, { ...(vscode.getState() as object), centre: next }));
  };
  const [tab, setTab] = useState<'dispatch' | 'map'>('dispatch');
  const [filter, setFilter] = useState<EpicFilter>('all');

  useEffect(() => {
    const onMessage = (e: MessageEvent<HostMessage>) => {
      // The Planning panel's "open Dispatch on the graph": a one-shot nudge, not part of the model.
      if (e.data.type === 'showGraph') {
        choose('graph');
        setTab('dispatch');
        return;
      }
      setMessage(e.data);
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Selection and the epic focus are shared with the trees, so the host owns both; the page only asks.
  const focus = (id: string | undefined) => vscode.postMessage({ type: 'focusEpic', id });
  const select = (id: string) => vscode.postMessage({ type: 'select', id });
  // An epic card opens that epic in the bead graph.
  const openEpic = (id: string) => {
    focus(id);
    choose('graph');
    setTab('dispatch');
  };
  const pick = (id: string) => vscode.postMessage({ type: 'planSelect', id });

  if (!message) {
    return <p class="note">Reading beads…</p>;
  }
  if (message.type === 'message') {
    return <p class="note">{message.text}</p>;
  }
  const { view } = message;
  const { focusEpicId } = view;
  return (
    <div class="dispatch">
      <header class="top">
        <div class="top-row">
          <Bar bar={view.bar} />
          <button class="go-to-bead" onClick={() => vscode.postMessage({ type: 'showBead' })} title="Go to Bead…">
            Go to Bead…
          </button>
        </div>
        <SlotStrip slots={view.slots} selectedId={view.selected?.id} onSelect={select} />
        <HeldStrip held={view.held} selectedId={view.selected?.id} onSelect={select} />
        <p class="headline">{view.headline}</p>
        <p class="subline">
          {view.heldLine} · gated: {view.gatedBreakdown.criteria} no criteria · {view.gatedBreakdown.label} gate label
        </p>
      </header>
      <div class="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'dispatch'} onClick={() => setTab('dispatch')}>
          Dispatch
        </button>
        <button role="tab" aria-selected={tab === 'map'} onClick={() => setTab('map')}>
          Epic map
        </button>
      </div>
      {tab === 'map' ? (
        <EpicMap cards={view.epicMap} filter={filter} onFilter={setFilter} onOpen={openEpic} />
      ) : (
      <>
      <div class="cols">
        <EpicPicker
          epics={view.epics}
          focusEpicId={focusEpicId}
          onFocus={focus}
          onReorder={(id, order) => vscode.postMessage({ type: 'reorderEpics', id, order })}
          onReset={() => vscode.postMessage({ type: 'resetEpicOrder' })}
        />
        <div class="centre">
          <div class="views" role="group" aria-label="Centre view">
            <button aria-pressed={centre === 'list'} onClick={() => choose('list')}>
              Beads
            </button>
            <button aria-pressed={centre === 'graph'} onClick={() => choose('graph')}>
              Graph
            </button>
          </div>
          {centre === 'graph' ? (
            <BeadGraph graph={view.graph} onSelect={select} />
          ) : (
            <BeadList beads={view.beads} epics={view.epics} focusEpicId={focusEpicId} selectedId={view.selected?.id} onSelect={select} />
          )}
        </div>
        <BeadColumnView
          column={view.selected}
          epics={view.epics}
          onSelect={select}
          onAction={(kind, id) => vscode.postMessage({ type: 'action', kind, id })}
          onOpenDetails={(id) => vscode.postMessage({ type: 'openDetails', id })}
        />
      </div>
      <Planner view={view} selectedId={view.selected?.id} onPick={pick} onSling={(ids) => vscode.postMessage({ type: 'slingBatch', ids })} />
      </>
      )}
    </div>
  );
}

render(<App />, document.getElementById('root')!);
