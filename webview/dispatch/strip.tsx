import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { StripHostMessage } from '../../src/views/dispatchStripModel';
import { announceSlingDone, announceSlingStart } from '../../src/views/pendingSling';
import { StateBar } from './stateBar';
import { CapacityMeters, CapacityWarningRow } from './capacityMeter';
import './strip.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscode = acquireVsCodeApi();

/** `slingProgress`/`slingDone` are folded into local pending state, never stored as the page's message. */
type RenderMessage = Extract<StripHostMessage, { type: 'strip' | 'message' }>;

function App() {
  const [message, setMessage] = useState<RenderMessage | undefined>();
  // Pending sling (bw-xuhh): Sling #1 always targets the queue's own #1, so one id is enough; `phase` is the
  // launcher's own text once it reports one. Resolved by the next `strip` model once it no longer names this
  // id as #1 (AC5's "the posted model shows the new state", read off the one field this page has).
  const [pendingId, setPendingId] = useState<string | undefined>();
  const [phase, setPhase] = useState<string | undefined>();
  // A failed sling's reason (AC6): shown inline until the next Sling #1 click.
  const [failure, setFailure] = useState<{ id: string; message: string } | undefined>();
  const [announcement, setAnnouncement] = useState('');
  // The message listener is registered once; it reads the latest pendingId through this ref rather than
  // re-subscribing (and re-sending `ready`) on every pending-state change.
  const pendingRef = useRef(pendingId);
  pendingRef.current = pendingId;

  useEffect(() => {
    const onMessage = (e: MessageEvent<StripHostMessage>) => {
      const m = e.data;
      const pending = pendingRef.current;
      if (m.type === 'slingProgress') {
        if (m.id === pending) {
          setPhase(m.phase);
          setAnnouncement(announceSlingStart(m.id, m.phase));
        }
        return;
      }
      if (m.type === 'slingDone') {
        if (m.id === pending) {
          setAnnouncement(announceSlingDone(m.id, m.ok, { queued: m.queued, message: m.message }));
          if (!m.ok) {
            setPendingId(undefined);
            setPhase(undefined);
            setFailure({ id: m.id, message: m.message ?? '' });
          }
        }
        return;
      }
      if (m.type === 'strip' && pending !== undefined && m.view.next !== pending) {
        setPendingId(undefined);
        setPhase(undefined);
      }
      setMessage(m);
    };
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
  const { stateBar, text, next, capacityMeters, capacityWarning } = message.view;
  const sling = () => {
    if (pendingId !== undefined || next === undefined) {
      return; // already slinging #1, or nothing to sling: a repeat click is a no-op (AC3).
    }
    setPendingId(next);
    setFailure(undefined);
    setAnnouncement(announceSlingStart(next));
    vscode.postMessage({ type: 'sling' });
  };
  return (
    <div class="strip-page">
      {/* Pending sling (bw-xuhh AC7). */}
      <div class="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      <StateBar segments={stateBar} onPin={() => undefined} onHover={() => undefined} />
      <p class="text">{text}</p>
      {/* The panel ledger row's own meters (bw-hjrn.16): the status bar no longer shows Window/Week. */}
      <CapacityMeters meters={capacityMeters} />
      {/* The panel's own low-fuel row (bw-hjrn.9), same words, so a sidebar-only user sees it too. */}
      <CapacityWarningRow warning={capacityWarning} />
      <div class="buttons">
        <button class={pendingId !== undefined ? 'pending-sling' : ''} aria-disabled={pendingId !== undefined || next === undefined} aria-busy={pendingId !== undefined} onClick={sling}>
          {pendingId !== undefined ? (
            <>
              <span class="codicon codicon-sync spin codicon-modifier-spin" aria-hidden="true" /> {phase ?? `Starting ${pendingId}…`}
            </>
          ) : next === undefined ? (
            'Nothing to start'
          ) : (
            `Start #1 ${next}`
          )}
        </button>
        <button class="secondary" onClick={() => vscode.postMessage({ type: 'open' })}>
          Open
        </button>
      </div>
      {failure && (
        <p class="note sling-failed">
          <span class="codicon codicon-warning" aria-hidden="true" /> Not started {failure.id}: {failure.message}
        </p>
      )}
    </div>
  );
}

render(<App />, document.getElementById('root')!);
