/**
 * What a webview page keeps across a redraw (bw-mysd.1, docs/design/dispatch-views.md "Why a refresh keeps your place"):
 * the typed text, the ticked boxes, the open `<details>` and the scroll. The page script saves them to `vscode.setState`
 * on every change and restores them on load; it also posts them to the panel, which uses them two ways: "has the human
 * touched this page" (a background re-render then offers Reload instead of replacing it) and a fallback when the
 * webview holds no state of its own. Pure strings and parsing, no VS Code import, so views other than the decision
 * screen can reuse it.
 */

export interface PageState {
  /** Text fields (`textarea`, text `input`) by element id. */
  fields: Record<string, string>;
  /** Ticked checkboxes and radios, keyed `name-or-class:data-n-or-value`. */
  checked: string[];
  /** Indexes of the open `<details>`, in document order. */
  open: number[];
  scroll: number;
}

export const EMPTY_PAGE_STATE: PageState = { fields: {}, checked: [], open: [], scroll: 0 };

/** A posted or stored value as a `PageState`, or undefined when it is not one; the page is untrusted. */
export function parsePageState(raw: unknown): PageState | undefined {
  const r = raw as { fields?: unknown; checked?: unknown; open?: unknown; scroll?: unknown } | null | undefined;
  if (!r || typeof r !== 'object' || !r.fields || typeof r.fields !== 'object' || !Array.isArray(r.checked) || !Array.isArray(r.open)) {
    return undefined;
  }
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.fields as Record<string, unknown>)) {
    if (typeof v === 'string') {
      fields[k] = v;
    }
  }
  return {
    fields,
    checked: r.checked.filter((s): s is string => typeof s === 'string'),
    open: r.open.filter((n): n is number => Number.isInteger(n)),
    scroll: typeof r.scroll === 'number' && Number.isFinite(r.scroll) ? r.scroll : 0,
  };
}

/** Whether the human has put anything on the page: text typed or a box ticked. Open sections and scroll are only place. */
export function hasInput(state: PageState | undefined): boolean {
  return !!state && (Object.values(state.fields).some((v) => v !== '') || state.checked.length > 0);
}

/** The state as a data block the page script reads when the webview holds none; `<` is escaped so text cannot close the tag. */
export function pageStateBlock(state: PageState | undefined): string {
  return state ? `<script type="application/json" id="bw-page-state">${JSON.stringify(state).replace(/</g, '\\u003c')}</script>` : '';
}

/** The banner a background change shows over a touched page; hidden until the panel posts `changed`. */
export const CHANGED_BANNER = `<div id="bw-changed" class="changed-banner" hidden>This bead changed -- <a href="#" id="bw-reload">Reload</a> (what you typed is kept).</div>`;

export const PAGE_STATE_STYLE = `
  .changed-banner { position: sticky; top: 0; margin: 0 -18px; padding: 6px 18px; background: var(--vscode-editorWarning-background, var(--vscode-editor-selectionBackground)); border-bottom: 1px solid var(--vscode-panel-border); }
`;

/** Nonce-tagged page script: restore, save on change, report to the panel, banner and Reload. Needs `vscode` in scope. */
export const PAGE_STATE_SCRIPT = `
(() => {
  const fieldEls = () => Array.from(document.querySelectorAll('textarea[id], input[type="text"][id]'));
  const boxEls = () => Array.from(document.querySelectorAll('input[type="checkbox"], input[type="radio"]'));
  const keyOf = (el) => (el.name || el.className) + ':' + (el.getAttribute('data-n') !== null ? el.getAttribute('data-n') : el.value);
  const read = () => {
    const fields = {};
    fieldEls().forEach((el) => { fields[el.id] = el.value; });
    return {
      fields,
      checked: boxEls().filter((el) => el.checked).map(keyOf),
      open: Array.from(document.querySelectorAll('details')).flatMap((d, i) => (d.open ? [i] : [])),
      scroll: window.scrollY,
    };
  };
  const save = () => { const s = read(); vscode.setState(s); vscode.postMessage({ type: 'pageState', state: s }); };
  const embedded = () => { try { return JSON.parse(document.getElementById('bw-page-state').textContent); } catch (e) { return undefined; } };
  const s = vscode.getState() || embedded();
  if (s) {
    fieldEls().forEach((el) => { if (typeof s.fields[el.id] === 'string') { el.value = s.fields[el.id]; } });
    boxEls().forEach((el) => { el.checked = s.checked.includes(keyOf(el)); });
    Array.from(document.querySelectorAll('details')).forEach((d, i) => {
      if (s.open.includes(i) && !d.open) { d.setAttribute('data-restored', '1'); d.open = true; }
    });
    window.scrollTo(0, s.scroll || 0);
  }
  let timer;
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 150); };
  document.addEventListener('input', save);
  document.addEventListener('change', save);
  document.addEventListener('toggle', later, true);
  window.addEventListener('scroll', later);
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'changed') { const b = document.getElementById('bw-changed'); if (b) { b.hidden = false; } }
  });
  document.getElementById('bw-reload')?.addEventListener('click', (e) => { e.preventDefault(); vscode.postMessage({ type: 'reload' }); });
  save();
})();
`;
