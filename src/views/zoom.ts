/**
 * Ctrl+wheel zoom for Beadweaver webview pages. VS Code's `editor.mouseWheelZoom` does not reach
 * webviews and `window.zoomLevel` scales all of VS Code, so each page zooms itself: CSS `zoom` on the
 * page root, 50-200%, kept in the webview's saved state under `zoom`.
 *
 * Both functions are self-contained on purpose: the script-tagged pages inject them with
 * `.toString()`, and the Dispatch page imports them. Neither posts anything to the host.
 */

export interface ZoomApi {
  getState(): unknown;
  setState(state: unknown): void;
}

/** Wire Ctrl+wheel (zoom) and Ctrl+0 (reset) on `win`, applying the zoom to `doc`'s root element. */
export function installZoom(api: ZoomApi, win: any, doc: any): void {
  const MIN = 0.5;
  const MAX = 2;
  const STEP = 0.1;
  const saved = Number(((api.getState() as { zoom?: unknown } | undefined) || {}).zoom);
  let zoom = saved >= MIN && saved <= MAX ? saved : 1;
  const apply = (next: number) => {
    zoom = Math.min(MAX, Math.max(MIN, Math.round(next * 100) / 100));
    doc.documentElement.style.zoom = String(zoom);
    api.setState(Object.assign({}, api.getState() as object, { zoom }));
  };
  if (zoom !== 1) {
    doc.documentElement.style.zoom = String(zoom);
  }
  win.addEventListener(
    'wheel',
    (e: any) => {
      if (!e.ctrlKey) {
        return;
      }
      e.preventDefault();
      apply(zoom + (e.deltaY < 0 ? STEP : -STEP));
    },
    { passive: false },
  );
  win.addEventListener('keydown', (e: any) => {
    if ((e.ctrlKey || e.metaKey) && e.key === '0') {
      e.preventDefault();
      apply(1);
    }
  });
}

/** A page's own state with the zoom currently saved, so saving page state never reverts the zoom. */
export function keepZoom(api: ZoomApi, state: object): object {
  return Object.assign({}, state, { zoom: ((api.getState() as { zoom?: unknown } | undefined) || {}).zoom });
}
