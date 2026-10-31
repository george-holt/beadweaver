import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { HostMessage } from '../../src/views/dispatchPanelModel';
import { announceSlingDone, announceSlingStart, clearPending, isPending, markPending, NO_PENDING, type PendingMap, resolvePending, setPhase } from '../../src/views/pendingSling';
import { Planner } from '../dispatch/planner';
import { installZoom } from '../../src/views/zoom';
import '../dispatch/dispatch.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void; getState(): unknown; setState(state: unknown): void };

const vscode = acquireVsCodeApi();
installZoom(vscode, window, document);

/** `slingProgress`/`slingDone` are folded into local pending state, never stored as the page's message. */
type RenderMessage = Extract<HostMessage, { type: 'model' | 'message' }>;

function App() {
  const [message, setMessage] = useState<RenderMessage | undefined>();
  // Pending sling (bw-xuhh AC8): the batch Sling N just sent, and which of its ids have resolved (success or
  // failure) so far; `batchIds` is empty once every one of them has, which re-enables Sling N.
  const [pending, setPending] = useState<PendingMap>(NO_PENDING);
  const [batchIds, setBatchIds] = useState<readonly string[]>([]);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    const onMessage = (e: MessageEvent<HostMessage>) => {
      const m = e.data;
      if (m.type === 'slingProgress') {
        setPending((p) => setPhase(p, m.id, m.phase));
        setAnnouncement(announceSlingStart(m.id, m.phase));
        return;
      }
      if (m.type === 'slingDone') {
        setAnnouncement(announceSlingDone(m.id, m.ok, { queued: m.queued, message: m.message }));
        // A failure resolves right away; a success waits for the model below to show the new state (AC5).
        if (!m.ok) {
          setPending((p) => clearPending(p, m.id));
        }
        return;
      }
      if (m.type !== 'model' && m.type !== 'message') {
        return; // the Planner panel never posts a graph nudge; nothing else to do with it here.
      }
      if (m.type === 'model') {
        setPending((p) => resolvePending(p, m.view.beads, 'ready'));
      }
      setMessage(m);
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Once every id in the sent batch has resolved, drop it -- re-enabling Sling N (AC8).
  useEffect(() => {
    if (batchIds.length > 0 && batchIds.every((id) => !isPending(pending, id))) {
      setBatchIds([]);
    }
  }, [pending, batchIds]);

  if (!message) {
    return <p class="note">Reading beads…</p>;
  }
  if (message.type === 'message') {
    return <p class="note">{message.text}</p>;
  }
  const { view } = message;
  const onSling = (ids: string[]) => {
    if (batchIds.length > 0) {
      return; // a batch is already in flight: a repeat Sling N is a no-op (AC3's shape for a batch).
    }
    setBatchIds(ids);
    setPending((p) => ids.reduce(markPending, p));
    setAnnouncement(`Starting ${ids.length} bead${ids.length === 1 ? '' : 's'}`);
    vscode.postMessage({ type: 'slingBatch', ids });
  };
  return (
    <div class="dispatch">
      {/* Pending sling (bw-xuhh AC7). */}
      <div class="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      {message.stale !== undefined && (
        <p class="note" role="status">
          Showing the last good read. {message.stale}
        </p>
      )}
      <Planner
        view={view}
        selectedId={view.selected?.id}
        onPick={(id) => vscode.postMessage({ type: 'planSelect', id })}
        onSling={onSling}
        pendingBatch={batchIds.length > 0 ? { total: batchIds.length, done: batchIds.filter((id) => !isPending(pending, id)).length } : undefined}
      />
    </div>
  );
}

render(<App />, document.getElementById('root')!);
