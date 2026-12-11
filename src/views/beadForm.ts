/**
 * The bead form (bw-yzwf.11): every editable field of a bead at once, as native inputs, inside
 * the bead panel. Pure rendering -- no `vscode` import -- so it is testable as a string. The
 * client-side script (`FORM_SCRIPT`) gathers the current input values and posts one `save`
 * message; it never computes or asserts anything about the bead's *stored* state -- that is the
 * host's job (`beadFormModel.ts`'s `planBeadSave`, run against a fresh read). See
 * docs/decisions.md "The bead panel is a single editable form and posts messages".
 */

import { JudgmentKey } from '../dispatch/conventions';
import { BeadFormFields } from './beadFormModel';
import { esc } from './html';

export const ISSUE_TYPES = ['task', 'feature', 'bug', 'chore', 'epic'];
export const PRIORITIES = [0, 1, 2, 3, 4];
export const STATUSES = ['open', 'in_progress', 'blocked', 'deferred', 'pinned', 'hooked', 'closed'];
/** `bd dep add --help`'s type list, minus `parent-child` (that relationship is the Parent field). */
export const DEPENDENCY_TYPES = ['blocks', 'tracks', 'related', 'discovered-from', 'until', 'caused-by', 'validates', 'relates-to', 'supersedes'];

export type BeadFormMode = { kind: 'edit'; id: string } | { kind: 'create'; parent?: string; parentLocked?: boolean };

/**
 * Each long-text field's starting height (bw-yzwf.13), sized to its typical content: a description
 * runs to paragraphs, acceptance criteria to a numbered list, design and notes shorter. The form
 * script then grows each one to fit what is actually in it.
 */
export const TEXTAREA_HEIGHTS: Record<string, string> = {
  'bf-description': '14em',
  'bf-acceptanceCriteria': '11em',
  'bf-design': '8em',
  'bf-notes': '6em',
};

const FORM_STYLE = `
  .bead-form label { display: block; font-size: var(--fs-body); font-weight: var(--fw-semibold); color: var(--vscode-descriptionForeground); margin: 12px 0 4px; }
  .bead-form input[type="text"], .bead-form select, .bead-form textarea {
    width: 100%; box-sizing: border-box; font-family: var(--vscode-font-family); font-size: var(--fs-body); padding: 5px 8px;
  }
  .bead-form input[type="text"], .bead-form select { min-height: 28px; }
  .bead-form textarea { font-family: var(--vscode-editor-font-family); line-height: 1.45; resize: vertical; }
${Object.entries(TEXTAREA_HEIGHTS).map(([id, h]) => `  #${id} { min-height: ${h}; }`).join('\n')}
  .bead-form .row { display: flex; gap: 10px; flex-wrap: wrap; }
  .bead-form .row > div { flex: 1; min-width: 140px; }
  .bead-form input[disabled] { opacity: 0.6; }
  .bead-form table.dep-rows { width: 100%; margin: 4px 0; border-collapse: collapse; }
  .bead-form table.dep-rows td { padding: 3px 6px 3px 0; }
  .bead-form table.dep-rows td:first-child { width: 1%; }
  .bead-form table.dep-rows td:last-child { width: 1%; padding-right: 0; }
  .bead-form table.dep-rows select { min-width: 150px; }
  .bead-form .actions { margin-top: 16px; display: flex; gap: 8px; align-items: center; }
  #bead-form-banner { margin: 10px 0; padding: 8px 10px; border-radius: var(--r-menu-item); display: none; }
  #bead-form-banner.info { background: var(--vscode-inputValidation-infoBackground); border: 1px solid var(--vscode-inputValidation-infoBorder); }
  #bead-form-banner.error { background: var(--vscode-inputValidation-errorBackground); border: 1px solid var(--vscode-inputValidation-errorBorder); }
  #bead-form-banner .confirm-actions { margin-top: 6px; }
`;

export const BEAD_FORM_STYLE = FORM_STYLE;

const option = (value: string, label: string, current: string): string => `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(label)}</option>`;

/**
 * `dep.type` may be a value `bd` accepts that isn't in `DEPENDENCY_TYPES` (a future or custom
 * type); listing it too, not just the known set, keeps the dropdown from silently falling back to
 * its first option and corrupting that dependency's type on an unrelated save.
 */
function depRow(dep: { dependsOnId: string; type: string }, index: number): string {
  const types = DEPENDENCY_TYPES.includes(dep.type) ? DEPENDENCY_TYPES : [dep.type, ...DEPENDENCY_TYPES];
  return `<tr data-dep-row data-index="${index}">
    <td><select data-dep-type>${types.map((t) => option(t, t, dep.type)).join('')}</select></td>
    <td><input type="text" data-dep-id value="${esc(dep.dependsOnId)}"></td>
    <td><button type="button" class="btn btn-secondary" data-remove-dep>Remove</button></td>
  </tr>`;
}

/**
 * Renders the form for `fields` (bw-yzwf.11 AC1/AC3). `mode` picks edit (an id, Save writes
 * through the diff) or create (no id yet; Save creates); New Child Bead… passes `parentLocked`
 * so the parent field is shown but disabled, matching Create Issue's prior pre-filled-parent step.
 */
/** Adds `current` as its own option, ahead of the known list, when it is not already one of them -- the same reasoning as `depRow`'s own type list: never let a dropdown silently coerce a value the user did not touch. */
function optionsWith(known: readonly string[], current: string): readonly string[] {
  return known.includes(current) ? known : [current, ...known];
}

const JUDGMENT_FIELDS: readonly { key: JudgmentKey; label: string; hint: string }[] = [
  { key: 'value', label: 'Value', hint: 'End-user value, 1 (low) to 5 (high)' },
  { key: 'flywheel', label: 'Flywheel', hint: 'How much it speeds up future work, 1 to 5' },
  { key: 'size', label: 'Size', hint: 'Job size, 1 (small) to 5 (biggest); a bigger job ranks lower' },
];

/**
 * One judgment select (bw-1wr.16): blank means the bead has none of its own. When its epic has one the
 * blank option says so ("inherited 4") and the field is marked `data-inherited`; choosing a number
 * overrides it, and leaving it blank writes nothing.
 */
function judgmentField(f: { key: JudgmentKey; label: string; hint: string }, own: string, inherited: number | undefined): string {
  const blank = inherited !== undefined ? `inherited ${inherited}` : 'not set';
  const options = ['', '1', '2', '3', '4', '5'];
  const shown = optionsWith(options, own);
  const opts = shown.map((v) => option(v, v === '' ? blank : v, own)).join('');
  const mark = own === '' && inherited !== undefined ? ' data-inherited="true"' : '';
  return `<div><label for="bf-${f.key}">${f.label}</label><select id="bf-${f.key}" title="${esc(f.hint)}"${mark}>${opts}</select></div>`;
}

export function renderBeadForm(fields: BeadFormFields, mode: BeadFormMode, knownLabels: readonly string[] = [], inherited: Partial<Record<JudgmentKey, number>> = {}): string {
  const offered = knownLabels.filter((l) => !fields.labels.includes(l));
  const suggestions = offered.length
    ? `<div class="label-suggest muted" aria-label="Existing labels">${offered.map((l) => `<button type="button" class="chip" data-add-label="${esc(l)}">${esc(l)}</button>`).join(' ')}</div>`
    : '';
  const idAttr = mode.kind === 'edit' ? ` data-bead-id="${esc(mode.id)}"` : '';
  const parentValue = mode.kind === 'create' ? (mode.parent ?? '') : fields.parent;
  const parentLocked = mode.kind === 'create' && mode.parentLocked === true;
  const priorityStr = String(fields.priority);
  const priorities = optionsWith(PRIORITIES.map(String), priorityStr);
  return `<form class="bead-form" id="bead-form"${idAttr} data-mode="${mode.kind}">
<div id="bead-form-banner"></div>
<label for="bf-title">Title</label>
<input type="text" id="bf-title" value="${esc(fields.title)}">
<div class="row">
  <div><label for="bf-type">Type</label><select id="bf-type">${optionsWith(ISSUE_TYPES, fields.issueType).map((t) => option(t, t, fields.issueType)).join('')}</select></div>
  <div><label for="bf-priority">Priority</label><select id="bf-priority">${priorities.map((p) => option(p, `P${p}`, priorityStr)).join('')}</select></div>
  <div><label for="bf-status">Status</label><select id="bf-status">${optionsWith(STATUSES, fields.status).map((s) => option(s, s, fields.status)).join('')}</select></div>
  <div><label for="bf-assignee">Assignee</label><input type="text" id="bf-assignee" value="${esc(fields.assignee)}" placeholder="Unassigned"></div>
</div>
${mode.kind === 'edit' ? `<div class="row" id="bf-judgment">
  ${JUDGMENT_FIELDS.map((f) => judgmentField(f, fields[f.key], inherited[f.key])).join('\n  ')}
</div>
` : ''}<label for="bf-description">Description</label>
<textarea id="bf-description">${esc(fields.description)}</textarea>
<label for="bf-acceptanceCriteria">Acceptance criteria</label>
<div class="muted" id="bf-acceptanceCriteria-hint">The checks that say this is done, one per line. Without them the work item cannot be started.</div>
<textarea id="bf-acceptanceCriteria" aria-describedby="bf-acceptanceCriteria-hint">${esc(fields.acceptanceCriteria)}</textarea>
<label for="bf-design">Design</label>
<textarea id="bf-design">${esc(fields.design)}</textarea>
<label for="bf-notes">Notes</label>
<textarea id="bf-notes">${esc(fields.notes)}</textarea>
<div class="row">
  <div><label for="bf-labels">Labels (comma-separated)</label><input type="text" id="bf-labels" value="${esc(fields.labels.join(', '))}" title="The user's own labels only: the dispatcher's labels (dispatch-*, hold, human-only, pool:*) are managed by Beadweaver and not shown here">${suggestions}</div>
  <div><label for="bf-parent">Parent</label><input type="text" id="bf-parent" value="${esc(parentValue)}"${parentLocked ? ' disabled' : ''}></div>
</div>
<label>Dependencies</label>
<table class="dep-rows" id="bf-dependencies">${fields.dependencies.map((d, i) => depRow(d, i)).join('')}</table>
<button type="button" class="btn btn-secondary" id="bf-add-dep">Add dependency</button>
<div class="actions">
  <button type="button" class="btn btn-primary" id="bf-save">${mode.kind === 'create' ? 'Create' : 'Save'}</button>
  ${mode.kind === 'edit' ? `<button type="button" class="btn btn-secondary" id="bf-reload">Reload</button><button type="button" class="btn btn-danger" id="bf-delete">Delete…</button>` : ''}
</div>
</form>`;
}

/**
 * The form's client-side wiring: gathers inputs into a `BeadFormFields`-shaped submission and
 * posts one `save`/`delete`/`reload` message; shows a confirm banner on a `confirm` message from
 * the host (the live-session and delete-dependents guards, surfaced in-form rather than a modal,
 * bw-yzwf.11 AC2/AC4) and resolves it with `confirmResult`; shows `error`/`conflict` banners on
 * `saveResult`; and answers the host's `canRender` from its own dirty flag before a background
 * re-render replaces the page (bw-eepf). Runs inside the nonce-tagged script the panel embeds;
 * `vscode` is the webview API object the panel's outer script already acquired.
 */
export const FORM_SCRIPT = `
(function () {
  const form = document.getElementById('bead-form');
  if (!form) { return; }
  const banner = document.getElementById('bead-form-banner');
  const id = form.getAttribute('data-bead-id') || undefined;
  const mode = form.getAttribute('data-mode');

  // Set while an Add comment is in flight: its confirm/error lands in the banner at the top of the
  // form, out of sight of the comment box, so that banner is scrolled into view.
  let commentPending = false;
  function showBanner(kind, html) {
    banner.className = kind;
    banner.innerHTML = html;
    banner.style.display = 'block';
    if (commentPending && typeof banner.scrollIntoView === 'function') { banner.scrollIntoView({ block: 'nearest' }); }
  }
  function hideBanner() {
    commentPending = false;
    banner.style.display = 'none';
    banner.innerHTML = '';
  }

  function depRows() {
    return [...form.querySelectorAll('[data-dep-row]')].map((row) => ({
      type: row.querySelector('[data-dep-type]').value,
      dependsOnId: row.querySelector('[data-dep-id]').value.trim(),
    })).filter((d) => d.dependsOnId !== '');
  }

  // The judgment row exists in edit mode only (a new bead is judged after it exists).
  function judgment(elId) {
    const el = document.getElementById(elId);
    return el ? el.value : '';
  }

  function gather() {
    return {
      value: judgment('bf-value'),
      flywheel: judgment('bf-flywheel'),
      size: judgment('bf-size'),
      title: document.getElementById('bf-title').value.trim(),
      issueType: document.getElementById('bf-type').value,
      priority: Number(document.getElementById('bf-priority').value),
      status: document.getElementById('bf-status').value,
      assignee: document.getElementById('bf-assignee').value.trim(),
      description: document.getElementById('bf-description').value,
      acceptanceCriteria: document.getElementById('bf-acceptanceCriteria').value,
      design: document.getElementById('bf-design').value,
      notes: document.getElementById('bf-notes').value,
      labels: document.getElementById('bf-labels').value.split(',').map((l) => l.trim()).filter((l) => l !== ''),
      parent: document.getElementById('bf-parent').value.trim(),
      dependencies: depRows(),
    };
  }

  // Set here, synchronously, the moment anything in the form changes (bw-eepf): the host's own
  // 'editing' flag only arrives after a postMessage round-trip, so a background re-render can beat it.
  // The host asks ('canRender') before replacing the page, and this flag is what answers.
  let dirty = false;
  function markEditing() {
    dirty = true;
    vscode.postMessage({ type: 'editing', editing: true });
  }
  function showUpdated() {
    showBanner('info', 'This bead changed elsewhere. The user’s unsaved edits are kept until Reload.' +
      '<div class="confirm-actions"><button type="button" class="btn btn-secondary" id="bf-updated-reload">Reload</button></div>');
    const btn = document.getElementById('bf-updated-reload');
    if (btn) {
      btn.addEventListener('click', () => { hideBanner(); vscode.postMessage({ type: 'reload', id }); });
    }
  }

  // Adding or removing a row fires neither 'input' nor 'change', so each marks the form itself.
  document.getElementById('bf-add-dep').addEventListener('click', () => {
    const table = document.getElementById('bf-dependencies');
    const row = document.createElement('tr');
    row.setAttribute('data-dep-row', '');
    row.innerHTML = '<td><select data-dep-type>' + ${JSON.stringify(DEPENDENCY_TYPES)}.map((t) => '<option value="' + t + '">' + t + '</option>').join('') +
      '</select></td><td><input type="text" data-dep-id></td><td><button type="button" class="btn btn-secondary" data-remove-dep>Remove</button></td>';
    table.appendChild(row);
    row.querySelector('[data-remove-dep]').addEventListener('click', () => { row.remove(); markEditing(); });
    markEditing();
  });
  // An existing label offered under the Labels field: one click adds it to the comma-separated list (bw-mxvu).
  form.querySelectorAll('[data-add-label]').forEach((btn) => btn.addEventListener('click', () => {
    const input = document.getElementById('bf-labels');
    const have = input.value.split(',').map((l) => l.trim()).filter((l) => l !== '');
    if (have.indexOf(btn.dataset.addLabel) < 0) {
      input.value = have.concat(btn.dataset.addLabel).join(', ');
      markEditing();
    }
  }));
  form.querySelectorAll('[data-remove-dep]').forEach((btn) => btn.addEventListener('click', (e) => { e.target.closest('[data-dep-row]').remove(); markEditing(); }));

  // 'change' too, not just 'input': a <select> in some engines fires only 'change', never 'input'.
  form.addEventListener('input', markEditing);
  form.addEventListener('change', markEditing);

  // A real re-render replaces the whole page, which would put every textarea back to its CSS height
  // (bw-zuwr). The resize handle writes an inline height; keep those in the webview's state, beside
  // whatever else the page keeps there (the zoom level), and put them back on load for the same bead.
  const sizeKey = id || 'create';
  const textareaIds = ['bf-description', 'bf-acceptanceCriteria', 'bf-design', 'bf-notes'];
  const savedSizes = (vscode.getState() || {}).textareaHeights;
  const heights = savedSizes && savedSizes.key === sizeKey ? Object.assign({}, savedSizes.heights) : {};
  // A field the user has not resized grows (or shrinks) to fit its content, from its CSS min-height
  // up to 60% of the panel, and scrolls beyond that (bw-yzwf.13). That growth writes the same inline
  // height a drag does, so each one is remembered in autoHeights and the observer below saves only a
  // height that differs from it: a drag. Once dragged, a field keeps the user's size.
  const autoHeights = {};
  function autoGrow(el, tid) {
    if (typeof heights[tid] === 'string') { return; }
    el.style.height = 'auto';
    const border = (el.offsetHeight - el.clientHeight) || 0;
    const cap = typeof window.innerHeight === 'number' ? Math.round(window.innerHeight * 0.6) : Infinity;
    autoHeights[tid] = Math.min(el.scrollHeight + border, cap) + 'px';
    el.style.height = autoHeights[tid];
  }
  textareaIds.forEach((tid) => {
    const el = document.getElementById(tid);
    if (!el) { return; }
    if (typeof heights[tid] === 'string') { el.style.height = heights[tid]; }
    autoGrow(el, tid);
    el.addEventListener('input', () => autoGrow(el, tid));
  });
  // A narrower panel wraps the same text onto more lines.
  window.addEventListener('resize', () => textareaIds.forEach((tid) => {
    const el = document.getElementById(tid);
    if (el) { autoGrow(el, tid); }
  }));
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => {
      let changed = false;
      textareaIds.forEach((tid) => {
        const el = document.getElementById(tid);
        if (el && el.style.height && el.style.height !== heights[tid] && el.style.height !== autoHeights[tid]) { heights[tid] = el.style.height; changed = true; }
      });
      if (changed) {
        vscode.setState(Object.assign({}, vscode.getState(), { textareaHeights: { key: sizeKey, heights: heights } }));
      }
    });
    textareaIds.forEach((tid) => { const el = document.getElementById(tid); if (el) { observer.observe(el); } });
  }

  document.getElementById('bf-save').addEventListener('click', () => {
    hideBanner();
    vscode.postMessage({ type: 'save', id, mode, fields: gather() });
  });
  const reloadBtn = document.getElementById('bf-reload');
  if (reloadBtn) {
    reloadBtn.addEventListener('click', () => { hideBanner(); vscode.postMessage({ type: 'reload', id }); });
  }
  const deleteBtn = document.getElementById('bf-delete');
  if (deleteBtn) {
    deleteBtn.addEventListener('click', () => { hideBanner(); vscode.postMessage({ type: 'delete', id }); });
  }

  // Add comment (bw-yzwf.12): the draft sits outside the form, so it has its own dirty flag; either
  // one refuses a background re-render. 'formDirty' tells the host whether the fields hold unsaved
  // edits, in which case it keeps this page rather than re-rendering it after the comment lands.
  const commentBox = document.getElementById('bf-comment');
  const addCommentBtn = document.getElementById('bf-add-comment');
  let commentDirty = false;
  if (commentBox && addCommentBtn) {
    commentBox.addEventListener('input', () => {
      commentDirty = commentBox.value !== '';
      vscode.postMessage({ type: 'editing', editing: dirty || commentDirty });
    });
    addCommentBtn.addEventListener('click', () => {
      hideBanner();
      commentPending = true;
      vscode.postMessage({ type: 'addComment', id, text: commentBox.value, formDirty: dirty });
    });
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') { return; }
    if (msg.type === 'confirm') {
      showBanner('info', escapeHtml(msg.message) +
        '<div class="confirm-actions"><button type="button" class="btn btn-primary" id="bf-confirm-yes">' + escapeHtml(msg.actionLabel) +
        '</button> <button type="button" class="btn btn-secondary" id="bf-confirm-no">Cancel</button></div>');
      document.getElementById('bf-confirm-yes').addEventListener('click', () => {
        hideBanner();
        vscode.postMessage({ type: 'confirmResult', requestId: msg.requestId, confirmed: true });
      });
      document.getElementById('bf-confirm-no').addEventListener('click', () => {
        hideBanner();
        vscode.postMessage({ type: 'confirmResult', requestId: msg.requestId, confirmed: false });
      });
    } else if (msg.type === 'error') {
      showBanner('error', escapeHtml(msg.message));
      commentPending = false;
    } else if (msg.type === 'commentAdded') {
      // reloaded: this is the new page, the comment already listed. Otherwise the old page was kept for
      // its unsaved field edits: clear the draft, and the comment shows on the next Reload or Save.
      if (commentBox) { commentBox.value = ''; }
      commentDirty = false;
      showBanner('info', msg.reloaded ? 'Comment added.' : 'Comment added. It shows after Reload or Save; your unsaved edits are kept.');
      commentPending = false;
    } else if (msg.type === 'saveResult') {
      const problems = (msg.conflicts || []).map((c) => c.field + ': ' + c.message)
        .concat((msg.failures || []).map((f) => f.field + ': ' + f.message));
      if (problems.length > 0) {
        showBanner('error', 'Saved with problems:<br>' + problems.map(escapeHtml).join('<br>'));
      } else {
        showBanner('info', 'Saved.');
      }
    } else if (msg.type === 'deleted') {
      showBanner('info', 'Deleted.');
    } else if (msg.type === 'updated') {
      form.inert = false;
      showUpdated();
    } else if (msg.type === 'canRender') {
      // A background re-render wants to replace this page. Refuse if anything is edited; otherwise
      // agree and make the form inert until the new page lands, so no edit can start in between.
      const held = dirty || commentDirty;
      if (held) {
        showUpdated();
      } else {
        form.inert = true;
        if (commentBox) { commentBox.disabled = true; }
      }
      vscode.postMessage({ type: 'renderAnswer', seq: msg.seq, ok: !held });
    } else if (msg.type === 'thaw') {
      form.inert = false;
      if (commentBox) { commentBox.disabled = false; }
    }
  });

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
})();
`;
