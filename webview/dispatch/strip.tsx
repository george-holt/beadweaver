import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { StripHostMessage } from '../../src/views/dispatchStripModel';
import { StateBar } from './stateBar';
import { CapacityMeters, CapacityWarningRow } from './capacityMeter';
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
  const { stateBar, text, capacityMeters, capacityWarning } = message.view;
  // No buttons: a bead starts from its own context menu in Active Beads or All Issues (bw-zqwg), and the
  // Dispatch panel opens from the view title bar and the palette (bw-qenv).
  return (
    <div class="strip-page">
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
