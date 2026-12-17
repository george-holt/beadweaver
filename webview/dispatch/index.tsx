import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Group } from '../../src/dispatch/model/dispatch';
import type { HostMessage } from '../../src/views/dispatchPanelModel';
import { shownGroup, togglePin } from '../../src/views/dispatchSpotlight';
import { Centre, DISPATCH_TAB_LIST, type DispatchTab, opensFocusOnEnter, tabAfterKey } from '../../src/views/centreView';
import { MinimapMode, restoreMinimapMode } from '../../src/views/minimapModel';
import { BeadList, LedgerRow } from './components';
import { restoreCollapsedEpics, revealNeeds, toggleCollapsed } from '../../src/views/epicCollapse';
import { type StoryMode, restoreStoryModes } from '../../src/views/epicStory';
import { DepGraph } from './depGraph';
import { BeadGraph, type PeekRequest } from './graph';
import { Matrix } from './matrix';
import { FocusPane } from './focus';
import { NowTab } from './now';
import type { QueueRequest } from './queue';
import { installZoom, keepZoom } from '../../src/views/zoom';
import {
  adoptPending,
  announceSlingDone,
  announceSlingStart,
  clearFailure,
  clearPending,
  type FailureMap,
  isPending,
  markFailure,
  markPending,
  NO_FAILURE,
  NO_PENDING,
  type PendingMap,
  pruneToKnownIds,
  resolvePending,
} from '../../src/views/pendingSling';
import { PENDING_FROM_STATES } from '../../src/dispatch/pendingActions';
import { checkCopies, type ErrorWhere, installErrorReporting, type WebviewErrorMessage } from '../../src/views/webviewErrors';
import { ErrorBoundary } from './errorBoundary';
import { probeView } from './probe';
import './dispatch.css';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void; getState(): unknown; setState(state: unknown): void };

const vscode = acquireVsCodeApi();
installZoom(vscode, window, document);
// bw-eekz: every error on this page reaches the host's output channel, tagged with where the page was.
// App keeps `where` current on each render; the reporters only read it.
const where: ErrorWhere = {};
const reportError = (m: WebviewErrorMessage) => vscode.postMessage(m);
installErrorReporting(reportError, window, () => where);

/** `showGraph`, `showCentre`, `peek` and `spotlight` are handled as nudges, never stored as the page's message. */
type RenderMessage = Extract<HostMessage, { type: 'model' | 'message' }>;

function App() {
  const [message, setMessage] = useState<RenderMessage | undefined>();
  // Whether the model on screen is a stale one (bw-mysd.2), for `probeView`, whose handler is set up once.
  const staleRef = useRef(false);
  // Pending sling (bw-xuhh): marked the instant a sling control fires, before the host answers; `pending`
  // resolves via the next posted model (see the `model` branch below), never a timer (AC5). `announcement`
  // is the aria-live polite region's text (AC7).
  const [pending, setPending] = useState<PendingMap>(NO_PENDING);
  // A failed sling's reason (AC6): shown inline on the card, cleared the moment that bead is slung again.
  const [failures, setFailures] = useState<FailureMap>(NO_FAILURE);
  const [announcement, setAnnouncement] = useState('');
  const sling = (id: string) => {
    if (isPending(pending, id)) {
      return; // a repeat click/S press while pending is a no-op (AC3): the page's own guard, the host's is defence in depth.
    }
    setPending((p) => markPending(p, id));
    setFailures((f) => clearFailure(f, id));
    setAnnouncement(announceSlingStart(id));
    vscode.postMessage({ type: 'sling', id });
  };
  // One tab bar (bw-rdad): Now, then the five former centre views. Now is the panel's default (bw-vkgh.2).
  const [tab, setTabState] = useState<DispatchTab>('now');
  // The other tab starts at its top, not wherever the pane was scrolled in this one (bw-gptn).
  const setTab = (next: DispatchTab) => {
    if (next !== tab) {
      document.querySelector('.page-scroll')?.scrollTo(0, 0);
    }
    setTabState(next);
  };
  // The centre view on screen; Now has none, so Graph stands in for the handlers that need one.
  const centre: Centre = tab === 'now' ? 'graph' : tab;
  const choose = setTab;
  where.view = tab;
  where.centre = centre;
  // The Focus mini-map's own Map/List toggle (bw-uczr.9), saved beside the centre choice.
  const [minimapMode, setMinimapMode] = useState<MinimapMode>(() => restoreMinimapMode((vscode.getState() as { minimapMode?: unknown } | undefined)?.minimapMode));
  const chooseMinimapMode = (next: MinimapMode) => {
    setMinimapMode(next);
    vscode.setState(keepZoom(vscode, { ...(vscode.getState() as object), minimapMode: next }));
  };
  // The host keeps the tab across a reload (bw-1wr.12): told of each change, it hands
  // them back as `restoreView`. The first run is the initial default, not a choice, so it is not reported.
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) {
      vscode.postMessage({ type: 'viewState', tab });
    }
    reported.current = true;
  }, [tab]);
  // Epic groups collapsed to one box (bw-tujc): one list in the page state, shared by the Graph and the Dependencies view.
  const [collapsedEpics, setCollapsedEpics] = useState<string[]>(() =>
    restoreCollapsedEpics((vscode.getState() as { collapsedEpics?: unknown } | undefined)?.collapsedEpics),
  );
  const setEpicsCollapsed = (next: string[]) => {
    setCollapsedEpics(next);
    vscode.setState(keepZoom(vscode, { ...(vscode.getState() as object), collapsedEpics: next }));
  };
  const toggleEpicCollapsed = (id: string) => setEpicsCollapsed(toggleCollapsed(collapsedEpics, id));
  // Which epics' stories are opened in the Dependencies view (bw-wwfh): remembered per epic in the page state, all closed by default.
  const [storyModes, setStoryModes] = useState<Record<string, StoryMode>>(() => restoreStoryModes((vscode.getState() as { storyModes?: unknown } | undefined)?.storyModes));
  const setEpicStories = (next: Record<string, StoryMode>) => {
    setStoryModes(next);
    vscode.setState(keepZoom(vscode, { ...(vscode.getState() as object), storyModes: next }));
  };
  // The spotlight (rev-4 §2) is page state: a pinned chip, the chip under the pointer, a pinned epic row.
  const [pinned, setPinned] = useState<Group | undefined>();
  const [hover, setHover] = useState<Group | undefined>();
  const [epicSpot, setEpicSpot] = useState<string | undefined>();
  const [peekRequest, setPeekRequest] = useState<PeekRequest | undefined>();
  const [queueRequest, setQueueRequest] = useState<QueueRequest | undefined>();
  // Show Bead… (bw-twjg): the request and the last one the graph acted on, kept here so re-opening the graph does not replay it.
  const [revealRequest, setRevealRequest] = useState<PeekRequest | undefined>();
  const [revealHandled, setRevealHandled] = useState(0);

  useEffect(() => {
    const onMessage = (e: MessageEvent<HostMessage>) => {
      const m = e.data;
      // bw-mysd.2: a test seam, answered from the DOM as it is right now; it changes nothing.
      if (m.type === 'probeView') {
        // bw-mysd.3: a test may ask for one click or scroll first; the answer waits a frame for what that redrew.
        if (m.act?.click) {
          document.querySelector<HTMLElement>(m.act.click)?.click();
        }
        if (m.act?.focus) {
          document.querySelector<HTMLElement>(m.act.focus)?.focus();
        }
        if (m.act?.zoomDeltaY !== undefined) {
          const box = document.querySelector('.tree-viewport');
          const r = box?.getBoundingClientRect();
          box?.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: m.act.zoomDeltaY, clientX: r?.left, clientY: r?.top, bubbles: true, cancelable: true }));
        }
        if (m.act?.scrollTop !== undefined) {
          document.querySelector('.page-scroll')?.scrollTo({ top: m.act.scrollTop });
        }
        const answer = () => vscode.postMessage(probeView(document, m.nonce, staleRef.current));
        if (m.act) {
          setTimeout(answer, 50);
        } else {
          answer();
        }
        return;
      }
      if (m.type === 'restoreView') {
        setTabState(m.tab);
        return;
      }
      // One-shot nudges, not part of the model: the Planning panel's "open Dispatch on the graph", and the
      // context menu's Peek and Spotlight (bw-vczt.7), and Show Bead… (bw-twjg), which all act on the graph.
      if (m.type === 'showCentre') {
        setTab(m.centre);
        return;
      }
      // bw-szyr.5: a sidebar fold row opens an epic's queue list on the Now tab.
      if (m.type === 'showQueue') {
        setTab('now');
        setQueueRequest((r) => ({ epicId: m.epicId, n: (r?.n ?? 0) + 1 }));
        return;
      }
      if (m.type === 'showGraph' || m.type === 'peek' || m.type === 'spotlight' || m.type === 'reveal') {
        setTab('graph');
        if (m.type === 'reveal') {
          setRevealRequest((r) => ({ id: m.id, n: (r?.n ?? 0) + 1 }));
        } else if (m.type === 'peek') {
          setPeekRequest((r) => ({ id: m.id, n: (r?.n ?? 0) + 1 }));
        } else if (m.type === 'spotlight') {
          if (m.group !== undefined) {
            setPinned(m.group);
          }
          if (m.epic !== undefined) {
            setEpicSpot(m.epic);
          }
        }
        return;
      }
      // Pending sling (bw-xuhh): the launcher's phase text (`slingProgress`), and the terminal outcome
      // (`slingDone`), for whichever bead this page marked pending. Neither is part of the model.
      if (m.type === 'slingProgress') {
        setPending((p) => adoptPending(p, m.id, m.phase));
        setAnnouncement(announceSlingStart(m.id, m.phase));
        return;
      }
      if (m.type === 'slingDone') {
        setAnnouncement(announceSlingDone(m.id, m.ok, { queued: m.queued, message: m.message }));
        // A failure returns to Ready right away, with the reason inline (AC6); a success waits for the model
        // below to show the new state, so the card never flips back to Ready for a frame while the refresh is
        // still in flight (AC5).
        if (!m.ok) {
          setPending((p) => clearPending(p, m.id));
          setFailures((f) => markFailure(f, m.id, m.message ?? ''));
        }
        return;
      }
      if (m.type === 'model') {
        setFailures((f) => pruneToKnownIds(f, new Set(m.view.ids)) as FailureMap);
        // A bead the host already shows as started (`starting`) keeps its "Starting…" until the launch ends (bw-gyke.1):
        // it is in Working, so its state no longer says "ready", and the host's flag stands in for the old state.
        setPending((p) =>
          m.view.beads
            .filter((b) => b.starting)
            .reduce(
              (acc, b) => adoptPending(acc, b.id, ''),
              resolvePending<string>(p, m.view.beads.map((b) => ({ id: b.id, state: b.starting ? 'ready' : b.state })), PENDING_FROM_STATES.sling),
            ),
        );
      }
      staleRef.current = m.type === 'model' && m.stale !== undefined;
      setMessage(m);
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // The shared selection (bw-uczr.3): made in any view, then a plain Enter opens it in Focus.
  const hasSelection = message?.type === 'model' && message.view.selected !== undefined;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const info = active ? { tagName: active.tagName, isContentEditable: active.isContentEditable, closesCard: active.closest('.card') !== null } : null;
      if (opensFocusOnEnter(e, info, hasSelection, centre)) {
        e.preventDefault();
        choose('focus');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [centre, hasSelection]);

  // bw-umqu: a bead Show Bead… names, or the selected one when a view is switched to, is never left inside a collapsed epic.
  const lanesNow = message?.type === 'model' ? message.view.lanes.lanes : undefined;
  const wantedId = message?.type === 'model' ? message.view.selected?.id : undefined;
  useEffect(() => {
    if (!lanesNow || (centre !== 'graph' && centre !== 'dependencies') || tab === 'now') {
      return;
    }
    for (const id of [wantedId, revealRequest?.id]) {
      const need = id !== undefined ? revealNeeds(lanesNow, id, collapsedEpics) : undefined;
      if (need && need.collapsed !== collapsedEpics) {
        setEpicsCollapsed(need.collapsed);
        return;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, wantedId, revealRequest?.n, lanesNow !== undefined]);

  // Selection and the epic focus are shared with the trees, so the host owns both; the page only asks.
  const select = (id: string) => vscode.postMessage({ type: 'select', id });
  if (!message) {
    return <p class="note">Reading beads…</p>;
  }
  if (message.type === 'message') {
    return <p class="note">{message.text}</p>;
  }
  const { view } = message;
  // A failure the host holds (bw-gyke.4) shows beside the ones this page saw itself, on every list, card and strip.
  const hostFailures = view.beads.filter((b) => b.failure !== undefined);
  const shownFailures: FailureMap = hostFailures.length === 0 ? failures : { ...failures, ...Object.fromEntries(hostFailures.map((b) => [b.id, b.failure!])) };
  const spotlighting = centre === 'graph';
  const spotEpic = spotlighting && view.epics.some((e) => e.id === epicSpot) ? epicSpot : undefined;
  const spotGroup = shownGroup(pinned, hover);
  const clearSpotlight = () => {
    setPinned(undefined);
    setHover(undefined);
    setEpicSpot(undefined);
  };
  // Arrow keys move between tabs (WAI-ARIA tabs, automatic activation): focus follows the selected tab.
  const onTabKeyDown = (e: KeyboardEvent) => {
    const next = tabAfterKey(tab, e.key);
    if (next !== undefined) {
      e.preventDefault();
      setTab(next);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`.tabs [data-tab="${next}"]`)?.focus());
    }
  };
  return (
    <div class="dispatch">
      {message.stale !== undefined && (
        <p class="stale-banner" role="status">
          Showing the last good read. {message.stale}
        </p>
      )}
      {/* Pending sling (bw-xuhh AC7): announces "Slinging <id>" then its outcome, for assistive tech. */}
      <div class="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      <header class="top">
        <LedgerRow
          stateBar={view.stateBar}
          capacityMeters={view.capacityMeters}
          capacityWarning={view.capacityWarning}
          apiBudget={view.apiBudget}
          pools={view.pools}
          canSling={view.planner.candidates.length > 0}
          pinned={pinned}
          shown={spotGroup}
          epicPinned={spotEpic !== undefined}
          onPin={(g) => setPinned(togglePin(pinned, g))}
          onHover={setHover}
          onClear={clearSpotlight}
          onSling={() => vscode.postMessage({ type: 'openPlanner' })}
          onGoTo={() => vscode.postMessage({ type: 'showBead' })}
          onCreateIssue={() => vscode.postMessage({ type: 'createIssue' })}
          onSortByScore={() => vscode.postMessage({ type: 'sortByScore' })}
        />
      </header>
      <div class="tabs" role="tablist" aria-label="Dispatch views" onKeyDown={onTabKeyDown}>
        {DISPATCH_TAB_LIST.map((t) => (
          <button key={t.id} role="tab" data-tab={t.id} aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {/* bw-gptn: the ledger and tabs stay at the top of the pane; everything below them scrolls here. */}
      <div class="page-scroll">
      {tab === 'now' ? (
        <NowTab
          queue={view.queue}
          queueRequest={queueRequest}
          onShowQueue={(epicId) => setQueueRequest((r) => ({ epicId, n: (r?.n ?? 0) + 1 }))}
          onCloseQueue={() => setQueueRequest(undefined)}
          nowView={view.nowView}
          upNext={view.planner.candidates}
          onSelect={select}
          onPeek={(id) => {
            // Peek lives on the Graph: select the bead, show the graph and open it there (the context menu's Peek does the same).
            select(id);
            setTab('graph');
            setPeekRequest((r) => ({ id, n: (r?.n ?? 0) + 1 }));
          }}
          onShowInGraph={(id) => vscode.postMessage({ type: 'showInGraph', id })}
          onSling={sling}
          onOpenPlanner={() => vscode.postMessage({ type: 'openPlanner' })}
          pending={pending}
          failures={shownFailures}
        />
      ) : (
      <>
      <div class="cols">
        <div class="centre">
          {centre === 'graph' ? (
            <BeadGraph
              lanes={view.lanes}
              scope={view.graphScope}
              onClearScope={() => vscode.postMessage({ type: 'clearGraphScope' })}
              selected={view.selected}
              epics={view.epics}
              spotlight={{ epic: spotEpic, group: spotGroup }}
              onSelect={select}
              onSling={sling}
              onOpen={(id) => vscode.postMessage({ type: 'openDetails', id })}
              peekRequest={peekRequest}
              reveal={{ request: revealRequest, handled: revealHandled, done: setRevealHandled }}
              pending={pending}
              failures={shownFailures}
              onAction={(id, kind) => vscode.postMessage({ type: 'cardAction', id, kind })}
              collapsed={collapsedEpics}
              onToggleCollapse={toggleEpicCollapsed}
              onSetCollapsed={setEpicsCollapsed}
              onReorder={(id, to) => vscode.postMessage({ type: 'reorder', id, ...to })}
            />
          ) : centre === 'list' ? (
            <>
            <BeadList
              beads={view.beads}
              epics={view.epics}
              selected={view.selected}
              onSelect={select}
              onAction={(kind, id) => (kind === 'sling' ? sling(id) : vscode.postMessage({ type: 'action', kind, id }))}
              onOpenDetails={(id) => vscode.postMessage({ type: 'openDetails', id })}
              onReorder={(id, to) => vscode.postMessage({ type: 'reorder', id, ...to })}
              pending={pending}
              failures={shownFailures}
            />
            </>
          ) : centre === 'dependencies' ? (
            <>
            <DepGraph epics={view.epics} dependencies={view.dependencies} selectedId={view.selected?.id} onSelectBead={select} collapsed={collapsedEpics} onToggleCollapse={toggleEpicCollapsed} onSetCollapsed={setEpicsCollapsed} storyModes={storyModes} onStoryModes={setEpicStories} />
            </>
          ) : centre === 'matrix' ? (
            <>
            <Matrix matrix={view.matrix} epics={view.epics} selected={view.selected} onSelect={select} />
            </>
          ) : centre === 'focus' ? (
            <>
            <FocusPane
              view={view.focus}
              dependencies={view.dependencies}
              minimap={view.minimap}
              minimapMode={minimapMode}
              onMinimapModeChange={chooseMinimapMode}
              trace={view.trace}
              onSelect={select}
              onTraceRun={(id) => vscode.postMessage({ type: 'traceVerb', id })}
            />
            </>
          ) : (
            // All five centre views are built; nothing reaches this fallback.
            <p class="note">{DISPATCH_TAB_LIST.find((v) => v.id === centre)?.label} view: not built yet.</p>
          )}
        </div>
      </div>
      </>
      )}
      </div>
    </div>
  );
}

const root = document.getElementById('root')!;
render(
  <ErrorBoundary post={reportError} where={() => where} onReload={() => vscode.postMessage({ type: 'reloadView' })}>
    <App />
  </ErrorBoundary>,
  root,
);
// The duplication check (bw-eekz): after every change to the page, #root holds at most one `.dispatch`.
let copies = checkCopies(root, 0, reportError, where);
new MutationObserver(() => (copies = checkCopies(root, copies, reportError, where))).observe(root, { childList: true, subtree: true });
