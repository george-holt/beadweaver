import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { HostMessage } from '../../src/views/planningPanelModel';
import { Progress } from './progress';
import { installZoom } from '../../src/views/zoom';
import './planning.css';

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

  if (!message) {
    return <p class="note">Reading beads…</p>;
  }
  if (message.type === 'message') {
    return <p class="note">{message.text}</p>;
  }
  const { view } = message;
  return (
    <div class="planning">
      <div class="tabs" role="tablist">
        <button role="tab" aria-selected="true">
          Progress
        </button>
      </div>
      <Progress
        view={view}
        onIncludeClosed={(value) => vscode.postMessage({ type: 'setIncludeClosed', value })}
        onSort={(sort) => vscode.postMessage({ type: 'setSort', sort })}
        onOpen={(id) => vscode.postMessage({ type: 'openEpic', id })}
      />
    </div>
  );
}

render(<App />, document.getElementById('root')!);
