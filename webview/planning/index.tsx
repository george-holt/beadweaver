import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { HostMessage } from '../../src/views/planningPanelModel';
import { Board } from './board';
import { GoalBack } from './goalback';
import { Lanes } from './lanes';
import { Ledger } from './ledger';
import { Options } from './options';
import { Progress } from './progress';
import type { PlanningTab } from '../../src/views/panelState';
import { installZoom } from '../../src/views/zoom';
import './planning.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void; getState(): unknown; setState(state: unknown): void };

const vscode = acquireVsCodeApi();
installZoom(vscode, window, document);

type RenderMessage = Exclude<HostMessage, { type: 'restoreView' }>;

function App() {
  const [message, setMessage] = useState<RenderMessage | undefined>();
  const [tab, setTab] = useState<PlanningTab>('progress');
  // The host keeps the tab across a reload (bw-1wr.12): told of each choice, it hands the tab back as `restoreView`.
  const chooseTab = (next: PlanningTab) => {
    setTab(next);
    vscode.postMessage({ type: 'setTab', tab: next });
  };

  useEffect(() => {
    const onMessage = (e: MessageEvent<HostMessage>) => (e.data.type === 'restoreView' ? setTab(e.data.tab) : setMessage(e.data));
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
        <button role="tab" aria-selected={tab === 'progress'} onClick={() => chooseTab('progress')}>
          Progress
        </button>
        <button role="tab" aria-selected={tab === 'goalback'} onClick={() => chooseTab('goalback')}>
          Goal-back
        </button>
        <button role="tab" aria-selected={tab === 'board'} onClick={() => chooseTab('board')}>
          Board
        </button>
        <button role="tab" aria-selected={tab === 'lanes'} onClick={() => chooseTab('lanes')}>
          Lanes
        </button>
        <button role="tab" aria-selected={tab === 'ledger'} onClick={() => chooseTab('ledger')}>
          Ledger
        </button>
        <button role="tab" aria-selected={tab === 'options'} onClick={() => chooseTab('options')}>
          Options
        </button>
      </div>
      {tab === 'progress' ? (
        <Progress
          view={view}
          onIncludeClosed={(value) => vscode.postMessage({ type: 'setIncludeClosed', value })}
          onSort={(sort) => vscode.postMessage({ type: 'setSort', sort })}
          onOpen={(id) => vscode.postMessage({ type: 'openEpic', id })}
        />
      ) : tab === 'goalback' ? (
        <GoalBack view={view.goalBack} onPick={(id) => vscode.postMessage({ type: 'setGoalBackTarget', id })} />
      ) : tab === 'lanes' ? (
        // Selection is shared with the trees and the Dispatch panel, so the host owns it; the page only asks.
        <Lanes lanes={view.lanes} onSelect={(id) => vscode.postMessage({ type: 'select', id })} />
      ) : tab === 'ledger' ? (
        <Ledger ledger={view.ledger} onOpen={(id) => vscode.postMessage({ type: 'openBead', id })} />
      ) : tab === 'options' ? (
        <Options
          options={view.options}
          onOpen={(id) => vscode.postMessage({ type: 'openBead', id })}
          onSling={(id) => vscode.postMessage({ type: 'sling', id })}
        />
      ) : (
        <Board
          board={view.board}
          onFilter={(filter) => vscode.postMessage({ type: 'setBoardFilter', filter })}
          onOpen={(id) => vscode.postMessage({ type: 'openBead', id })}
        />
      )}
      {message.stale !== undefined && (
        <p class="note" role="status">
          Showing the last good read. {message.stale}
        </p>
      )}
    </div>
  );
}

render(<App />, document.getElementById('root')!);
