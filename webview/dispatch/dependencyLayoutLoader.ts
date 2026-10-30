import type { BeadLayout, Box, EpicLayout, GraphViewLayout, EpicRoutes, LayoutBead, LayoutEdge, LayoutGroup, RowAxis } from '../../src/views/dependencyLayout';

/**
 * Lazily loads the elkjs-backed layout adapter (`src/views/dependencyLayout.ts`, bw-uczr.2) as its own
 * `<script>`, the first time a dependency view actually renders -- shared by `depGraph.tsx` (the
 * epics level) and `minimap.tsx` (the Focus mini-map's Map mode, bw-uczr.9), so the chunk is fetched
 * and cached once no matter which of them opens first. A static `import` of that module here would
 * pull elkjs into this page's own bundle (`dist/webview/dispatch.js`) -- exactly what building it as a
 * separate chunk (`dist/webview/dependencyLayout.js`) exists to avoid. The chunk sits beside this
 * page's own script in `dist/webview/`, so its URL is this script's own `src` with the filename
 * swapped; the nonce comes off this script's own element, captured here at module load (while it is
 * still `document.currentScript`, synchronous in an IIFE bundle) because the CSP nonce *content
 * attribute* is cleared from the DOM once the browser has checked it -- the element's `nonce` *IDL
 * property* keeps the value, and setting that property (not the attribute) on a script created later
 * is how a dynamically inserted script is meant to authenticate itself against a nonce-only
 * `script-src`.
 */
const SELF_SCRIPT = document.currentScript as HTMLScriptElement | null;

export interface DependencyLayoutModule {
  layoutEpics: <E extends { from: string; to: string }>(groups: readonly LayoutGroup[], edges: readonly E[]) => Promise<EpicLayout<E>>;
  layoutBeads: <E extends { from: string; to: string }>(groups: readonly LayoutGroup[], beads: readonly LayoutBead[], edges: readonly E[]) => Promise<BeadLayout<E>>;
  /** The beads level as epic rows, "Rows, own epic" (bw-uczr.18) or, with `axis` 'shared', "Rows, shared axis" (bw-uczr.19). */
  layoutBeadRows: <E extends { from: string; to: string }>(groups: readonly LayoutGroup[], beads: readonly LayoutBead[], edges: readonly E[], axis?: RowAxis) => Promise<BeadLayout<E>>;
  /** Each group's in-group lines through the dependency router (bw-trds.3). */
  routeEpicEdges: (nodes: readonly Box[], edges: readonly LayoutEdge[], groupOf: (id: string) => string | undefined) => EpicRoutes[];
  /** The Graph view's canvas: packed epic boxes, each its dependencies then a grid of the rest, every line routed (bw-pter). */
  layoutGraphView: <E extends { from: string; to: string }>(groups: readonly LayoutGroup[], beads: readonly LayoutBead[], edges: readonly E[]) => Promise<GraphViewLayout<E>>;
}

declare global {
  interface Window {
    BwDependencyLayout?: DependencyLayoutModule;
  }
}

let dependencyLayoutLoad: Promise<DependencyLayoutModule> | undefined;

export function loadDependencyLayout(): Promise<DependencyLayoutModule> {
  if (window.BwDependencyLayout) {
    return Promise.resolve(window.BwDependencyLayout);
  }
  if (!dependencyLayoutLoad) {
    dependencyLayoutLoad = new Promise((resolve, reject) => {
      const src = SELF_SCRIPT?.src.replace(/dispatch\.js(\?.*)?$/, 'dependencyLayout.js');
      if (!src || src === SELF_SCRIPT?.src) {
        reject(new Error("dependencyLayout.js: could not derive its URL from this page's own script"));
        return;
      }
      const el = document.createElement('script');
      el.src = src;
      if (SELF_SCRIPT?.nonce) {
        el.nonce = SELF_SCRIPT.nonce;
      }
      el.onload = () => (window.BwDependencyLayout ? resolve(window.BwDependencyLayout) : reject(new Error('dependencyLayout.js loaded but did not define window.BwDependencyLayout')));
      el.onerror = () => reject(new Error('failed to load dependencyLayout.js'));
      document.head.appendChild(el);
    });
  }
  return dependencyLayoutLoad;
}
