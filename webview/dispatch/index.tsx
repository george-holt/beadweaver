import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Group } from '../../src/dispatch/model/dispatch';
import type { HostMessage } from '../../src/views/dispatchPanelModel';
import { shownGroup, togglePin } from '../../src/views/dispatchSpotlight';
import { Centre, DISPATCH_TAB_LIST, type DispatchTab, opensFocusOnEnter, tabAfterKey } from '../../src/views/centreView';
import { MinimapMode, restoreMinimapMode } from '../../src/views/minimapModel';
import { dragEpicColumn, EpicColumnState, keyEpicColumn, restoreEpicCollapsed, restoreEpicColumnWidth } from '../../src/views/epicColumn';
import { BeadList, EpicCols, LedgerRow } from './components';
import { restoreCollapsedEpics, toggleCollapsed } from '../../src/views/epicCollapse';
import { DepGraph } from './depGraph';
import { BeadGraph, type PeekRequest } from './graph';
import { Matrix } from './matrix';
import { FocusPane } from './focus';
import { NowTab } from './now';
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
  // The epic column's splitter width (bw-reme.2): default 400px, clamped so the epic rows stay usable and the
  // centre keeps its minimum. Saved beside the centre choice, in the page's own state (which lasts as long as the panel).
  const colsRef = useRef<HTMLDivElement>(null);
  const [epicColWidth, setEpicColWidth] = useState<number>(() =>
    restoreEpicColumnWidth((vscode.getState() as { epicColWidth?: number } | undefined)?.epicColWidth, window.innerWidth),
  );
  // Folded away (bw-tzap.2, bw-peny): kept apart from the width, so reopening gives back the width it had.
  const [epicColCollapsed, setEpicColCollapsed] = useState<boolean>(() =>
    restoreEpicCollapsed((vscode.getState() as { epicColCollapsed?: unknown } | undefined)?.epicColCollapsed),
  );
  const applyEpicColumn = (next: EpicColumnState) => {
    setEpicColWidth(next.width);
    setEpicColCollapsed(next.collapsed);
    vscode.setState(keepZoom(vscode, { ...(vscode.getState() as object), epicColWidth: next.width, epicColCollapsed: next.collapsed }));
  };
  const paneWidth = () => colsRef.current?.clientWidth ?? window.innerWidth;
  // Epic groups collapsed to one box (bw-tujc): one list in the page state, shared by the Graph and the Dependencies view.
  const [collapsedEpics, setCollapsedEpics] = useState<string[]>(() =>
    restoreCollapsedEpics((vscode.getState() as { collapsedEpics?: unknown } | undefined)?.collapsedEpics),
  );
  const setEpicsCollapsed = (next: string[]) => {
    setCollapsedEpics(next);
    vscode.setState(keepZoom(vscode, { ...(vscode.getState() as object), collapsedEpics: next }));
  };
  const toggleEpicCollapsed = (id: string) => setEpicsCollapsed(toggleCollapsed(collapsedEpics, id));
  const onSplitterPointerDown = (e: PointerEvent) => {
    const startX = e.clientX;
    const start = { collapsed: epicColCollapsed, width: epicColWidth };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // A synthetic pointer (the test seam's drag) has no real pointer to capture; the window listeners below still see it.
    }
    const onMove = (ev: PointerEvent) => applyEpicColumn(dragEpicColumn(start, ev.clientX - startX, paneWidth()));
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const onSplitterKeyDown = (e: KeyboardEvent) => {
    const next = keyEpicColumn(e.key, { collapsed: epicColCollapsed, width: epicColWidth }, paneWidth());
    if (next) {
      e.preventDefault();
      applyEpicColumn(next);
    }
  };
  // The spotlight (rev-4 §2) is page state: a pinned chip, the chip under the pointer, a pinned epic row.
  const [pinned, setPinned] = useState<Group | undefined>();
  const [hover, setHover] = useState<Group | undefined>();
  const [epicSpot, setEpicSpot] = useState<string | undefined>();
  const [peekRequest, setPeekRequest] = useState<PeekRequest | undefined>();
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
        if (m.act?.dragSplitter !== undefined) {
          const sash = document.querySelector<HTMLElement>('.col-splitter');
          const x0 = (sash?.getBoundingClientRect().left ?? 0) + 1;
          const fire = (target: EventTarget | null | undefined, type: string, x: number) =>
            target?.dispatchEvent(new PointerEvent(type, { clientX: x, pointerId: 1, bubbles: true, cancelable: true }));
          fire(sash, 'pointerdown', x0);
          fire(window, 'pointermove', x0 + m.act.dragSplitter);
          fire(window, 'pointerup', x0 + m.act.dragSplitter);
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
            // An epic spotlight is for the all-epics graph: leave a single-epic focus first.
            setEpicSpot(m.epic);
            vscode.postMessage({ type: 'focusEpic', id: undefined });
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
        setPending((p) => resolvePending(p, m.view.beads, PENDING_FROM_STATES.sling));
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

  // Selection and the epic focus are shared with the trees, so the host owns both; the page only asks.
  const focus = (id: string | undefined) => vscode.postMessage({ type: 'focusEpic', id });
  const select = (id: string) => vscode.postMessage({ type: 'select', id });
  if (!message) {
    return <p class="note">Reading beads…</p>;
  }
  if (message.type === 'message') {
    return <p class="note">{message.text}</p>;
  }
  const { view } = message;
  const { focusEpicId } = view;
  // Spotlighting an epic is for the all-epics graph; a single-epic view has nothing to pick between.
  const spotlighting = centre === 'graph';
  const spotEpic = focusEpicId === undefined && spotlighting && view.epics.some((e) => e.id === epicSpot) ? epicSpot : undefined;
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
          failures={failures}
        />
      ) : (
      <>
      <EpicCols
        collapsed={epicColCollapsed}
        width={epicColWidth}
        colsRef={colsRef}
        picker={{
          epics: view.epics,
          focusEpicId,
          spotlightEpic: spotEpic,
          spotlighting,
          onFocus: focus,
          onSpotlight: setEpicSpot,
          onReorder: (id, to) => vscode.postMessage({ type: 'reorder', id, ...to }),
          pinned,
          shown: spotGroup,
          onPin: (g) => setPinned(togglePin(pinned, g)),
          onHover: setHover,
        }}
        splitter={{ onPointerDown: onSplitterPointerDown, onKeyDown: onSplitterKeyDown }}
      >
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
              failures={failures}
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
              focusEpicId={focusEpicId}
              selected={view.selected}
              onSelect={select}
              onAction={(kind, id) => (kind === 'sling' ? sling(id) : vscode.postMessage({ type: 'action', kind, id }))}
              onOpenDetails={(id) => vscode.postMessage({ type: 'openDetails', id })}
              onReorder={(id, to) => vscode.postMessage({ type: 'reorder', id, ...to })}
              pending={pending}
              failures={failures}
            />
            </>
          ) : centre === 'dependencies' ? (
            <>
            <DepGraph epics={view.epics} dependencies={view.dependencies} collapsed={collapsedEpics} onToggleCollapse={toggleEpicCollapsed} onSetCollapsed={setEpicsCollapsed} />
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
      </EpicCols>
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
