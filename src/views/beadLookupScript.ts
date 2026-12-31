/**
 * The bead form's "type part of a title or an id" fields (bw-vpta): the Epic field and the
 * add-dependency row. An ARIA combobox over a listbox. It only fills the input with the chosen bead's
 * id; Save posts that text like any typed id and the host checks it, so the list is never trusted.
 *
 * The beads are asked for when a field is focused (`lookupBeads`, answered with `beads`) rather than
 * drawn into the page: a page holding every bead's title would change, and be redrawn or flagged
 * "changed elsewhere", whenever any bead did (bw-zuwr).
 */

/** How many matches are listed at once. */
const LOOKUP_LIMIT = 8;

export const LOOKUP_STYLE = `
  .lookup { min-width: 0; }
  .lookup-list { list-style: none; margin: 2px 0 0; padding: 2px; border: 1px solid var(--bw-line); border-radius: var(--r-menu-item); background: var(--vscode-editorWidget-background, var(--vscode-editor-background)); }
  .lookup-list li { display: flex; gap: 8px; align-items: baseline; padding: 3px 6px; cursor: pointer; }
  .lookup-list li:hover { background: var(--vscode-list-hoverBackground); }
  .lookup-list li[aria-selected="true"] { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); outline: 1px solid var(--vscode-contrastActiveBorder, transparent); }
  .lookup-list .lookup-id { flex: none; font-family: var(--vscode-editor-font-family); }
  .lookup-list .lookup-title { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .lookup-list .lookup-state { flex: none; font-size: var(--fs-meta); }
  .lookup-status { font-size: var(--fs-meta); }
`;

/** The input's ARIA attributes; `lookupList` draws what they point at. */
export const lookupAttrs = (inputId: string): string => ` role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${inputId}-list" autocomplete="off"`;

export const lookupList = (inputId: string, label: string): string =>
  `<ul class="lookup-list" id="${inputId}-list" role="listbox" aria-label="${label}" hidden></ul><div class="lookup-status muted" id="${inputId}-status" role="status"></div>`;

/**
 * Defines `setUpLookups` inside the form script, which supplies `form`, `byId`, `escapeHtml`, `markEditing`, `id` (the
 * bead shown, undefined on a new one) and `vscode`. `words` is the status's plain words.
 */
export const lookupScript = (words: Record<string, string>): string => `
  function setUpLookups() {
    const words = ${JSON.stringify(words)};
    const listed = () => [...form.querySelectorAll('[data-dep-id]')].map((el) => el.value.trim());
    let beads;
    const redraws = [];
    [
      { inputId: 'bf-parent', offer: () => (b) => b.issueType === 'epic' },
      { inputId: 'bf-new-dep-id', offer: () => { const have = listed(); return (b) => have.indexOf(b.id) < 0; } },
    ].forEach((field) => {
      const input = byId(field.inputId);
      const list = byId(field.inputId + '-list');
      const status = byId(field.inputId + '-status');
      if (!input || !list || !status) { return; }
      let shown = [];
      let options = [];
      let active = -1;
      // True from typing (or an arrow) until a choice, Escape or leaving the field.
      let wanted = false;

      function highlight(index) {
        active = index;
        options.forEach((o, i) => o.setAttribute('aria-selected', i === active ? 'true' : 'false'));
        if (active < 0) {
          input.removeAttribute('aria-activedescendant');
          return;
        }
        input.setAttribute('aria-activedescendant', options[active].getAttribute('id'));
        if (typeof options[active].scrollIntoView === 'function') { options[active].scrollIntoView({ block: 'nearest' }); }
      }
      function draw() {
        const highlighted = active >= 0 ? shown[active].id : undefined;
        const query = input.value.trim().toLowerCase();
        const offered = field.offer();
        const matches = wanted && beads && query !== ''
          ? beads.filter((b) => b.id !== id && offered(b) && (b.id.toLowerCase().indexOf(query) >= 0 || b.title.toLowerCase().indexOf(query) >= 0))
          : undefined;
        // Open ones first, otherwise in the store's order.
        shown = (matches || []).slice().sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed')).slice(0, ${LOOKUP_LIMIT});
        list.innerHTML = '';
        options = shown.map((b, i) => {
          const option = document.createElement('li');
          option.setAttribute('id', field.inputId + '-option-' + i);
          option.setAttribute('role', 'option');
          const state = Object.prototype.hasOwnProperty.call(words, b.status) ? words[b.status] : b.status;
          option.innerHTML = '<span class="lookup-id">' + escapeHtml(b.id) + '</span><span class="lookup-title">' + escapeHtml(b.title) + '</span><span class="lookup-state">' + escapeHtml(state) + '</span>';
          // mousedown, and no default: the input keeps the focus, so blur does not close the list first.
          option.addEventListener('mousedown', (e) => { e.preventDefault(); choose(i); });
          list.appendChild(option);
          return option;
        });
        list.hidden = shown.length === 0;
        input.setAttribute('aria-expanded', shown.length ? 'true' : 'false');
        highlight(shown.findIndex((b) => b.id === highlighted));
        const found = matches ? matches.length : 0;
        status.textContent = !matches ? ''
          : found === 0 ? 'No matching beads'
          : found > shown.length ? 'First ' + shown.length + ' of ' + found + ' matching beads. Type more to narrow the list.'
          : found === 1 ? '1 matching bead' : found + ' matching beads';
      }
      function close() {
        wanted = false;
        draw();
      }
      function choose(index) {
        input.value = shown[index].id;
        close();
        markEditing();
      }

      input.addEventListener('focus', () => vscode.postMessage({ type: 'lookupBeads' }));
      input.addEventListener('input', () => { wanted = true; active = -1; draw(); });
      input.addEventListener('blur', close);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          if (!shown.length) { wanted = true; draw(); }
          if (!shown.length) { return; }
          e.preventDefault();
          const step = e.key === 'ArrowDown' ? 1 : -1;
          highlight(active < 0 && step < 0 ? shown.length - 1 : (active + step + shown.length) % shown.length);
        } else if (e.key === 'Enter' && active >= 0) {
          e.preventDefault();
          choose(active);
        } else if (e.key === 'Escape' && wanted) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      });
      redraws.push(draw);
    });
    return (all) => {
      beads = all;
      redraws.forEach((draw) => draw());
    };
  }
`;
