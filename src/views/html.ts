import { installZoom, keepZoom } from './zoom';

/** HTML-escape any value for text and attribute positions. */
export const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Page-script source for Ctrl+wheel zoom ([zoom.ts](zoom.ts)): defines `installZoom` and `keepZoom`
 * and installs the zoom on a `vscode` API object the page script has already obtained. Posts nothing.
 */
export const ZOOM_SOURCE = `
  ${installZoom.toString()}
  ${keepZoom.toString()}
  installZoom(vscode, window, document);
`;
