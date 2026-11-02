import { installZoom, keepZoom } from './zoom';

/** HTML-escape any value for text and attribute positions. */
export const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * A bead id pilled in a webview's free text (bw-suxd.5, `linkifyBeadIds`): a border and rounded shape, not colour
 * alone, and a focus ring for keyboard users.
 */
export const BEAD_PILL_STYLE = `
  .bead-pill { display: inline-block; padding: 0 5px; border: 1px solid var(--vscode-textLink-foreground); border-radius: var(--r-chip, 7px); color: var(--vscode-textLink-foreground); white-space: nowrap; cursor: context-menu; }
  .bead-pill:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
`;

/**
 * The themed form-control baseline (bw-gswv), part of both {@link PANEL_STYLE} and {@link TOKEN_STYLE}: without it a
 * webview's radios, checkboxes and fields are the browser defaults, white against a dark theme. Pages add sizing and
 * layout on top but never re-declare these colours. `accent-color` only themes a checked control; an unchecked one is
 * drawn by the page's `color-scheme`, which the webview leaves light, hence the `body.vscode-*` rules (bw-nkns).
 */
export const FORM_STYLE = `
  input[type="text"], input[type="search"], input:not([type]), textarea, select { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
  input::placeholder, textarea::placeholder { color: var(--vscode-input-placeholderForeground); }
  input[type="radio"], input[type="checkbox"] { accent-color: var(--vscode-focusBorder); }
  input:focus-visible, textarea:focus-visible, select:focus-visible, input[type="radio"]:focus-visible, input[type="checkbox"]:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  input:disabled, textarea:disabled, select:disabled { opacity: 0.5; cursor: not-allowed; }
  body.vscode-high-contrast input[type="text"], body.vscode-high-contrast input[type="search"], body.vscode-high-contrast input:not([type]), body.vscode-high-contrast textarea, body.vscode-high-contrast select,
  body.vscode-high-contrast-light input[type="text"], body.vscode-high-contrast-light input[type="search"], body.vscode-high-contrast-light input:not([type]), body.vscode-high-contrast-light textarea, body.vscode-high-contrast-light select { border-color: var(--vscode-contrastBorder, var(--vscode-input-border)); }
  body.vscode-dark, body.vscode-high-contrast { color-scheme: dark; }
  body.vscode-light, body.vscode-high-contrast-light { color-scheme: light; }
`;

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
  .btn { font-family: var(--vscode-font-family); font-size: var(--fs-body); font-weight: 400; border: 1px solid var(--vscode-button-border, transparent); border-radius: var(--r-button); padding: 4px 14px; cursor: pointer; }
  .btn:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .btn-primary:hover { background: var(--vscode-button-hoverBackground); }
  .btn-secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  .btn-secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  .btn-danger { color: var(--vscode-errorForeground); background: transparent; border: 1px solid var(--vscode-errorForeground); }
  ${FORM_STYLE}
  ${BEAD_PILL_STYLE}
`;

/**
 * Page-script source for Ctrl+wheel zoom ([zoom.ts](zoom.ts)): defines `installZoom` and `keepZoom`
 * and installs the zoom on a `vscode` API object the page script has already obtained. Posts nothing.
 * Each is bound to its source name explicitly: the shipped bundle is minified (bw-aabv), so `toString()`
 * yields a function under its minified name, and a page calling `installZoom(...)`/`keepZoom(...)` by name
 * would otherwise throw before its own handlers attach (bw-vzhd.22, bw-zttv). The parameters exist for tests,
 * to stand in for the minified functions.
 */
export function zoomSource(install: typeof installZoom = installZoom, keep: typeof keepZoom = keepZoom): string {
  return `
  const installZoom = ${install.toString()};
  const keepZoom = ${keep.toString()};
  installZoom(vscode, window, document);
`;
}

export const ZOOM_SOURCE = zoomSource();

/**
 * Rev-4 type and button tokens (design handoff README, "Design tokens"), for the simple (non-Preact)
 * webviews that build their own `<style>` block rather than loading webview/dispatch/dispatch.css.
 * Colours stay on `--vscode-*` variables directly, carried through role variables so a panel's "one
 * primary action" reads the same way as the Dispatch panel's own tokens: Merge-style buttons use
 * `btn-primary`, every other action `btn-secondary` (`--vscode-button-*` / `--vscode-button-secondary*`).
 */
export const TOKEN_STYLE = `
  :root {
    --fs-meta: 12px;
    --fs-body: 13px;
    --fs-title: 15px;
    --fw-regular: 400;
    --fw-semibold: 600;
    --r-button: 3px;
    --r-chip: 7px;
  }
  h1 { font-size: var(--fs-title); font-weight: var(--fw-semibold); margin: 14px 0 4px; }
  h2 { font-size: var(--fs-body); font-weight: var(--fw-semibold); margin: 18px 0 4px; border-bottom: 1px solid var(--vscode-panel-border); }
  .muted { color: var(--vscode-descriptionForeground); }
  .badge { display: inline-block; font-size: var(--fs-meta); padding: 1px 7px; margin-right: 6px; border-radius: var(--r-chip); color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; vertical-align: top; padding: 3px 10px 3px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  button.btn-primary, button.btn-secondary { font: inherit; font-size: var(--fs-body); padding: 4px 14px; margin: 4px 6px 4px 0; border: 1px solid var(--vscode-button-border, transparent); border-radius: var(--r-button); cursor: pointer; }
  button.btn-primary:focus-visible, button.btn-secondary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  button.btn-primary:disabled, button.btn-secondary:disabled { opacity: 0.5; cursor: not-allowed; }
  button.btn-primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button.btn-primary:hover { background: var(--vscode-button-hoverBackground); }
  button.btn-secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.btn-secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  ${FORM_STYLE}
`;
