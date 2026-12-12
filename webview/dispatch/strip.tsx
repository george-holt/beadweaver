import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { StripHostMessage } from '../../src/views/dispatchStripModel';
import { StateBar } from './stateBar';
import { CapacityMeters, CapacityWarningRow } from './capacityMeter';
import { CapacityStatementRow, restoreStatementOpen } from './capacityStatement';
import { SetupWelcome } from './setupWelcome';
import { VIEW_ENTRIES } from '../../src/views/viewsTree';
import './strip.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void; getState(): unknown; setState(state: unknown): void };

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

/** The four open-panel buttons (bw-zatx): native <button>s, so keyboard-operable; the name is the hover text and aria-label. */
function ViewButtons() {
  return (
    <div class="view-buttons" role="toolbar" aria-label="Beadweaver views">
      {VIEW_ENTRIES.map((e) => (
        <button type="button" class="view-button" data-command={e.command} title={e.label} aria-label={e.label} onClick={() => vscode.postMessage({ type: 'open', command: e.command })}>
          <span class={`codicon codicon-${e.icon}`} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

function App() {
  const [message, setMessage] = useState<StripHostMessage | undefined>();
  // The statement starts collapsed; the choice survives the view being rebuilt (webview state, bw-yhzq).
  const [statementOpen, setStatementOpen] = useState<boolean>(() => restoreStatementOpen((vscode.getState() as { statementOpen?: unknown } | undefined)?.statementOpen));
  const toggleStatement = () => {
    const next = !statementOpen;
    setStatementOpen(next);
    vscode.setState({ ...(vscode.getState() as object | undefined), statementOpen: next });
  };

  useEffect(() => {
    const onMessage = (e: MessageEvent<StripHostMessage>) => setMessage(e.data);
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  if (!message) {
    return (
      <div class="strip-page">
        <ViewButtons />
        <SearchBox />
        <p class="note">Reading beads…</p>
      </div>
    );
  }
  if (message.type === 'setup' || message.type === 'message') {
    // A folder with no store (bw-feqw): the welcome in place of the counts; the button opens the setup page.
    return (
      <div class="strip-page">
        <ViewButtons />
        <SearchBox />
        {message.type === 'setup' ? <SetupWelcome state={message.state} onSetup={() => vscode.postMessage({ type: 'setup' })} /> : <p class="note">{message.text}</p>}
      </div>
    );
  }
  const { stateBar, text, capacityMeters, capacityWarning, apiBudget, capacityStatement, welcome } = message.view;
  if (welcome) {
    // An empty store (bw-thax.2): say what to do first instead of showing zeros and a disabled sling.
    return (
      <div class="strip-page">
        <ViewButtons />
        <SearchBox />
        <div class="welcome" role="region" aria-label="Welcome">
          <p class="welcome-loop">{welcome.loop}</p>
          <p class="note">{welcome.criteriaNote}</p>
          <button type="button" class="search-button welcome-action" onClick={() => vscode.postMessage({ type: 'open', command: welcome.action.command })}>
            {welcome.action.label}
          </button>
        </div>
      </div>
    );
  }
  // Beyond the open-panel row and the search box, no buttons: a bead starts from its own context menu in Active Beads or
  // All Issues (bw-zqwg).
  return (
    <div class="strip-page">
      <ViewButtons />
      <SearchBox />
      <StateBar segments={stateBar} onPin={() => undefined} onHover={() => undefined} />
      <p class="text">{text}</p>
      {/* The panel ledger row's own meters (bw-hjrn.16): the status bar no longer shows Window/Week. */}
      <CapacityMeters meters={capacityMeters} apiBudget={apiBudget} />
      {/* The panel's own low-fuel row (bw-hjrn.9), same words, so a sidebar-only user sees it too. */}
      <CapacityWarningRow warning={capacityWarning} />
      {/* The weekly statement (bw-stxq.3): capacity first; dollars only ever "of your plan". */}
      {capacityStatement && <CapacityStatementRow statement={capacityStatement} open={statementOpen} onToggle={toggleStatement} />}
      {message.stale !== undefined && (
        <p class="note" role="status">
          Showing the last good read. {message.stale}
        </p>
      )}
    </div>
  );
}

render(<App />, document.getElementById('root')!);
