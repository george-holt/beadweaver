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
  /** Ids of the fields the page revealed (`data-reveal`, hidden until asked for), so a redraw shows them again even while empty. */
  shown?: string[];
  /** The focused element by id and its selection, so a half-typed search keeps its caret; absent when nothing with an id has focus. */
  focus?: { id: string; start: number; end: number };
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
  const state: PageState = {
    fields,
    checked: r.checked.filter((s): s is string => typeof s === 'string'),
    open: r.open.filter((n): n is number => Number.isInteger(n)),
    scroll: typeof r.scroll === 'number' && Number.isFinite(r.scroll) ? r.scroll : 0,
  };
  const shown = (raw as { shown?: unknown }).shown;
  if (Array.isArray(shown)) {
    state.shown = shown.filter((s): s is string => typeof s === 'string');
  }
  const f = (raw as { focus?: { id?: unknown; start?: unknown; end?: unknown } | null }).focus;
  if (f && typeof f === 'object' && typeof f.id === 'string' && Number.isInteger(f.start) && Number.isInteger(f.end)) {
    state.focus = { id: f.id, start: f.start as number, end: f.end as number };
  }
  return state;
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
export const CHANGED_BANNER = `<div id="bw-changed" class="changed-banner" hidden>This bead changed -- <a href="#" id="bw-reload">Reload</a> (what the user typed is kept).</div>`;

export const PAGE_STATE_STYLE = `
  .changed-banner { position: sticky; top: 0; margin: 0 -18px; padding: 6px 18px; background: var(--vscode-editorWarning-background, var(--vscode-editor-selectionBackground)); border-bottom: 1px solid var(--vscode-panel-border); }
`;

/**
 * Nonce-tagged page script: restore, save on change, report to the panel, banner and Reload. Needs `vscode` in scope.
 * `inputs: false` keeps only place (scroll, open sections, focus): for a page whose fields are the store's data, where
 * restoring an old value would undo a real change. A control the page restores itself carries `data-own-state`.
 * It merges into the saved state rather than replacing it, so the page's own keys (zoom, sort) survive.
 */
export function pageStateScript(opts: { inputs: boolean } = { inputs: true }): string {
  return `
(() => {
  const INPUTS = ${opts.inputs ? 'true' : 'false'};
  const fieldEls = () => (INPUTS ? Array.from(document.querySelectorAll('textarea[id], input[type="text"][id]')) : []);
  const boxEls = () => (INPUTS ? Array.from(document.querySelectorAll('input[type="checkbox"]:not([data-own-state]), input[type="radio"]:not([data-own-state])')) : []);
  const keyOf = (el) => (el.name || el.className) + ':' + (el.getAttribute('data-n') !== null ? el.getAttribute('data-n') : el.value);
  const read = () => {
    const fields = {};
    fieldEls().forEach((el) => { fields[el.id] = el.value; });
    const a = document.activeElement;
    const s = {
      fields,
      checked: boxEls().filter((el) => el.checked).map(keyOf),
      open: Array.from(document.querySelectorAll('details')).flatMap((d, i) => (d.open ? [i] : [])),
      scroll: window.scrollY,
      shown: Array.from(document.querySelectorAll('[data-reveal]')).filter((el) => !el.hidden).map((el) => el.id),
    };
    if (a && a.id && typeof a.selectionStart === 'number') { s.focus = { id: a.id, start: a.selectionStart, end: a.selectionEnd }; }
    return s;
  };
  const save = () => { const s = read(); vscode.setState(Object.assign({}, vscode.getState(), s)); vscode.postMessage({ type: 'pageState', state: s }); };
  const embedded = () => { try { return JSON.parse(document.getElementById('bw-page-state').textContent); } catch (e) { return undefined; } };
  const held = vscode.getState();
  const s = held && held.fields && held.checked && held.open ? held : embedded();
  if (s) {
    fieldEls().forEach((el) => { if (typeof s.fields[el.id] === 'string') { el.value = s.fields[el.id]; } });
    boxEls().forEach((el) => { el.checked = s.checked.includes(keyOf(el)); });
    Array.from(document.querySelectorAll('[data-reveal]')).forEach((el) => { if ((s.shown || []).includes(el.id) || el.value) { el.hidden = false; } });
    Array.from(document.querySelectorAll('details')).forEach((d, i) => {
      if (s.open.includes(i) && !d.open) { d.setAttribute('data-restored', '1'); d.open = true; }
    });
    window.scrollTo(0, s.scroll || 0);
    const f = s.focus && document.getElementById(s.focus.id);
    if (f) { f.focus({ preventScroll: true }); try { f.setSelectionRange(s.focus.start, s.focus.end); } catch (e) {} }
  }
  let timer;
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 150); };
  document.addEventListener('input', save);
  document.addEventListener('change', save);
  document.addEventListener('toggle', later, true);
  document.addEventListener('focusin', later);
  document.addEventListener('keyup', later);
  document.addEventListener('click', later);
  window.addEventListener('scroll', later);
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'changed') { const b = document.getElementById('bw-changed'); if (b) { b.hidden = false; } }
  });
  document.getElementById('bw-reload')?.addEventListener('click', (e) => { e.preventDefault(); vscode.postMessage({ type: 'reload' }); });
  save();
})();
`;
}

export const PAGE_STATE_SCRIPT = pageStateScript();
