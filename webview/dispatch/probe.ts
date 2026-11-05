import type { ViewProbe } from '../../src/views/dispatchPanelModel';
import { anchorOf } from './depAnchor';
import { depLayoutStats } from './depGraph';

/**
 * bw-mysd.2: what the page answers `probeView` with -- its scroll offsets, the graph's zoom, the focused element and the
 * centre of what is visible (graph viewport: `.tree-viewport`). A test seam: the extension-host suite cannot read a webview's DOM, so the views whose place
 * must survive a refresh are measured through this.
 */
export function probeView(doc: Document, nonce: number, stale: boolean): ViewProbe {
  const offsets = (el: Element | null) => (el ? { left: el.scrollLeft, top: el.scrollTop } : null);
  const pane = doc.querySelector('.page-scroll');
  const graph = doc.querySelector('.tree-viewport');
  const transform = doc.querySelector<HTMLElement>('.canvas-surface')?.style.transform ?? '';
  const scale = Number(/scale\(([\d.]+)\)/.exec(transform)?.[1]);
  const zoom = scale > 0 ? scale : 1;
  const active = doc.activeElement as HTMLElement | null;
  const focused = active && active !== doc.body ? active : null;
  const dataId = focused?.closest<HTMLElement>('[data-id]')?.dataset.id;
  // The centre, in unzoomed content units: across the graph's own scrolling box, down the page's pane.
  const centre = pane
    ? { x: ((graph?.scrollLeft ?? 0) + (graph?.clientWidth ?? pane.clientWidth) / 2) / zoom, y: (pane.scrollTop + pane.clientHeight / 2) / zoom }
    : null;
  const depRoot = doc.querySelector('.dep-graph');
  const sash = doc.querySelector<HTMLElement>('.col-splitter');
  const sashBox = sash?.getBoundingClientRect();
  const splitter = sash && sashBox
    ? {
        collapsed: sash.classList.contains('collapsed'),
        valueNow: Number(sash.getAttribute('aria-valuenow')),
        role: sash.getAttribute('role'),
        left: sashBox.left,
        width: sashBox.width,
        visible: sashBox.width > 0 && sashBox.height > 0 && getComputedStyle(sash).display !== 'none',
        epicListDrawn: doc.querySelector('.epic-list') !== null,
      }
    : null;
  return {
    splitter,
    type: 'viewProbe',
    nonce,
    dep: depRoot ? { ...depLayoutStats, anchor: anchorOf(depRoot) } : null,
    page: offsets(pane),
    graph: offsets(graph),
    zoom,
    focus: focused ? { id: focused.id, dataId: dataId ?? '' } : null,
    centre,
    stale,
    tabs: {
      labels: Array.from(doc.querySelectorAll('[role="tab"]')).map((t) => t.textContent?.trim() ?? ''),
      selected: doc.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ?? null,
      tablists: doc.querySelectorAll('[role="tablist"]').length,
      toggles: doc.querySelectorAll('.views, [aria-label="Centre view"]').length,
    },
  };
}
