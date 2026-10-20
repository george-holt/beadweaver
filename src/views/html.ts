import { installZoom, keepZoom } from './zoom';

/** HTML-escape any value for text and attribute positions. */
export const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Shared design tokens and element styles for the Ask form, bead panel, Drafts and Issues list
 * webviews (bw-ypkh.3): one rev-4 stylesheet instead of per-panel literals. Sizes and radii mirror
 * webview/dispatch/dispatch.css's :root tokens (docs/design/source/dispatch-views-rev4/README.md
 * "Design tokens"); `--r-round` is this stylesheet's own addition, for the status dot. Each panel
 * embeds this ahead of its own layout rules; buttons take a `.btn` plus exactly one of
 * `.btn-primary`/`.btn-secondary`/`.btn-danger` (the panel's one committing action is primary).
 */
export const PANEL_STYLE = `
  :root {
    --fs-meta: 12px;
    --fs-body: 13px;
    --fs-title: 15px;
    --r-button: 3px;
    --r-chip: 7px;
    --r-menu-item: 4px;
    --r-round: 50%;
  }
  body { font-family: var(--vscode-font-family); font-size: var(--fs-body); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: var(--fs-title); font-weight: 600; margin: 14px 0 4px; }
  h2 { font-size: var(--fs-body); font-weight: 600; margin: 18px 0 4px; border-bottom: 1px solid var(--vscode-panel-border); }
  .muted { color: var(--vscode-descriptionForeground); }
  .badge { display: inline-block; font-size: var(--fs-meta); padding: 1px 7px; margin-right: 6px; border-radius: var(--r-chip); color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); }
  .chip { display: inline-block; font-size: var(--fs-meta); font-weight: 400; padding: 0 6px; margin-right: 6px; border: 1px solid var(--vscode-badge-background); border-radius: var(--r-chip); }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; vertical-align: top; padding: 3px 10px 3px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  .btn { font-family: var(--vscode-font-family); font-size: var(--fs-body); font-weight: 400; border: 0; border-radius: var(--r-button); padding: 4px 14px; cursor: pointer; }
  .btn-primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .btn-primary:hover { background: var(--vscode-button-hoverBackground); }
  .btn-secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  .btn-secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  .btn-danger { color: var(--vscode-errorForeground); background: transparent; border: 1px solid var(--vscode-errorForeground); }
`;

/**
 * Page-script source for Ctrl+wheel zoom ([zoom.ts](zoom.ts)): defines `installZoom` and `keepZoom`
 * and installs the zoom on a `vscode` API object the page script has already obtained. Posts nothing.
 */
export const ZOOM_SOURCE = `
  ${installZoom.toString()}
  ${keepZoom.toString()}
  installZoom(vscode, window, document);
`;
