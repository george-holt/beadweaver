import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { HostMessage } from '../../src/views/dispatchPanelModel';
import { Planner } from '../dispatch/planner';
import { installZoom } from '../../src/views/zoom';
import '../dispatch/dispatch.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void; getState(): unknown; setState(state: unknown): void };

const vscode = acquireVsCodeApi();
installZoom(vscode, window, document);

function App() {
  const [message, setMessage] = useState<HostMessage | undefined>();

  useEffect(() => {
    const onMessage = (e: MessageEvent<HostMessage>) => setMessage(e.data);
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  if (message?.type !== 'model' && message?.type !== 'message') {
    return <p class="note">Reading beads…</p>;
  }
  if (message.type === 'message') {
    return <p class="note">{message.text}</p>;
  }
  const { view } = message;
  return (
    <div class="dispatch">
      <Planner
        view={view}
        selectedId={view.selected?.id}
        onPick={(id) => vscode.postMessage({ type: 'planSelect', id })}
        onSling={(ids) => vscode.postMessage({ type: 'slingBatch', ids })}
      />
    </div>
  );
}

render(<App />, document.getElementById('root')!);
