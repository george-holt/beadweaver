import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { StripHostMessage } from '../../src/views/dispatchStripModel';
import { StateBar } from './stateBar';
import './strip.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscode = acquireVsCodeApi();

function App() {
  const [message, setMessage] = useState<StripHostMessage | undefined>();

  useEffect(() => {
    const onMessage = (e: MessageEvent<StripHostMessage>) => setMessage(e.data);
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
  const { stateBar, slots, text, next } = message.view;
  return (
    <div class="strip-page">
      <StateBar segments={stateBar} onPin={() => undefined} onHover={() => undefined} />
      <div class="sessions" title={`${slots.used} of ${slots.cap} sessions in use`}>
        <span class="codicon codicon-server-process" aria-hidden="true" />
        <span>Sessions</span>
        <b>
          {slots.used}/{slots.cap}
        </b>
      </div>
      <p class="text">{text}</p>
      <div class="buttons">
        <button disabled={next === undefined} onClick={() => vscode.postMessage({ type: 'sling' })}>
          {next === undefined ? 'Nothing to sling' : `Sling #1 ${next}`}
        </button>
        <button class="secondary" onClick={() => vscode.postMessage({ type: 'open' })}>
          Open
        </button>
      </div>
    </div>
  );
}

render(<App />, document.getElementById('root')!);
