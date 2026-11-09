import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { StripHostMessage } from '../../src/views/dispatchStripModel';
import { StateBar } from './stateBar';
import { CapacityMeters, CapacityWarningRow } from './capacityMeter';
import './strip.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscode = acquireVsCodeApi();

/** The search box (bw-fffn): a real form, so Enter submits and Tab reaches the box then the button. */
function SearchBox() {
  const [text, setText] = useState('');
  const submit = (e: Event) => {
    e.preventDefault();
    if (text.trim() !== '') {
      vscode.postMessage({ type: 'search', text });
    }
  };
  return (
    <form class="search" role="search" onSubmit={submit}>
      <input
        type="text"
        class="search-input"
        aria-label="Search beads by id or title"
        placeholder="Bead id or title"
        value={text}
        onInput={(e) => setText((e.target as HTMLInputElement).value)}
      />
      <button type="submit" class="search-button">Search</button>
    </form>
  );
}

function App() {
  const [message, setMessage] = useState<StripHostMessage | undefined>();

  useEffect(() => {
    const onMessage = (e: MessageEvent<StripHostMessage>) => setMessage(e.data);
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  if (!message) {
    return (
      <div class="strip-page">
        <SearchBox />
        <p class="note">Reading beads…</p>
      </div>
    );
  }
  if (message.type === 'message') {
    return (
      <div class="strip-page">
        <SearchBox />
        <p class="note">{message.text}</p>
      </div>
    );
  }
  const { stateBar, text, capacityMeters, capacityWarning } = message.view;
  // Beyond the search box, no buttons: a bead starts from its own context menu in Active Beads or All Issues (bw-zqwg), and the
  // Dispatch panel opens from the view title bar and the palette (bw-qenv).
  return (
    <div class="strip-page">
      <SearchBox />
      <StateBar segments={stateBar} onPin={() => undefined} onHover={() => undefined} />
      <p class="text">{text}</p>
      {/* The panel ledger row's own meters (bw-hjrn.16): the status bar no longer shows Window/Week. */}
      <CapacityMeters meters={capacityMeters} />
      {/* The panel's own low-fuel row (bw-hjrn.9), same words, so a sidebar-only user sees it too. */}
      <CapacityWarningRow warning={capacityWarning} />
      {message.stale !== undefined && (
        <p class="note" role="status">
          Showing the last good read. {message.stale}
        </p>
      )}
    </div>
  );
}

render(<App />, document.getElementById('root')!);
