import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { StripHostMessage } from '../../src/views/dispatchStripModel';
import { STATE_LABEL, STATE_MEANING } from '../../src/views/dispatchPanelModel';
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
  const { bar, slots, text, next } = message.view;
  const segments = [
    { cls: 'b-in-session', label: 'in session', n: bar.inSession },
    { cls: 'b-held', label: 'held, no session', n: bar.heldNoSession },
    { cls: 'b-eligible', label: 'eligible', n: bar.eligible },
    { cls: 'b-gated', label: 'gated', n: bar.gated },
    { cls: 'b-blocked-1', label: 'blocked 1', n: bar.blocked1 },
    { cls: 'b-blocked-2', label: 'blocked 2+', n: bar.blocked2plus },
  ];
  return (
    <div class="strip-page">
      <div class="bar" role="img" aria-label={segments.map((s) => `${s.n} ${s.label}`).join(', ')}>
        {segments.filter((s) => s.n > 0).map((s) => (
          <div key={s.cls} class={`seg ${s.cls}`} style={{ flexGrow: s.n }} title={`${s.n} ${s.label}`} />
        ))}
      </div>
      <div class="slots" aria-label="Session slots">
        {slots.cells.map((c, n) => (
          <span
            key={c.id ?? `free-${n}`}
            class={`slot ${!c.id ? 'idle' : c.state === 'in-session' ? 'in-session' : 'hatch'}`}
            title={c.id ? `${c.id}: ${c.title} — ${STATE_LABEL[c.state!]}: ${STATE_MEANING[c.state!]}` : 'Idle slot: no session running'}
          />
        ))}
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
