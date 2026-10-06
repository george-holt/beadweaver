import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { HostMessage } from '../../src/views/dispatchPanelModel';
import { Bar, BeadColumnView, BeadList, EpicPicker, HeldStrip, SlotStrip } from './components';
import './dispatch.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscode = acquireVsCodeApi();

function App() {
  const [message, setMessage] = useState<HostMessage | undefined>();

  useEffect(() => {
    const onMessage = (e: MessageEvent<HostMessage>) => setMessage(e.data);
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Selection and the epic focus are shared with the trees, so the host owns both; the page only asks.
  const focus = (id: string | undefined) => vscode.postMessage({ type: 'focusEpic', id });
  const select = (id: string) => vscode.postMessage({ type: 'select', id });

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
        <Bar bar={view.bar} />
        <SlotStrip slots={view.slots} selectedId={view.selected?.id} onSelect={select} />
        <HeldStrip held={view.held} selectedId={view.selected?.id} onSelect={select} />
        <p class="headline">{view.headline}</p>
        <p class="subline">
          {view.heldLine} · gated: {view.gatedBreakdown.criteria} no criteria · {view.gatedBreakdown.label} gate label
        </p>
      </header>
      <div class="cols">
        <EpicPicker epics={view.epics} focusEpicId={focusEpicId} onFocus={focus} />
        <BeadList beads={view.beads} epics={view.epics} focusEpicId={focusEpicId} selectedId={view.selected?.id} onSelect={select} />
        <BeadColumnView
          column={view.selected}
          epics={view.epics}
          onSelect={select}
          onAction={(kind, id) => vscode.postMessage({ type: 'action', kind, id })}
          onOpenDetails={(id) => vscode.postMessage({ type: 'openDetails', id })}
        />
      </div>
    </div>
  );
}

render(<App />, document.getElementById('root')!);
