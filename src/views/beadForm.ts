/**
 * The bead form (bw-yzwf.11): every editable field of a bead at once, as native inputs, inside
 * the bead panel. Pure rendering -- no `vscode` import -- so it is testable as a string. The
 * client-side script (`FORM_SCRIPT`) gathers the current input values and posts one `save`
 * message; it never computes or asserts anything about the bead's *stored* state -- that is the
 * host's job (`beadFormModel.ts`'s `planBeadSave`, run against a fresh read). See
 * docs/decisions.md "The bead panel is a single editable form and posts messages".
 *
 * The page (bw-sjkr, docs/design/bd-ui.md): a bead card (identity, properties, Save), then the
 * result when there is one, What is asked, Relations and Record. All of it is one `<form>`; only
 * the card, What is asked and Relations hold fields.
 */

import { JudgmentKey } from '../dispatch/conventions';
import { BeadFormFields } from './beadFormModel';
import { LOOKUP_STYLE, lookupAttrs, lookupList, lookupScript } from './beadLookupScript';
import { foldRow, group, ic } from './decisionHtml';
import { esc } from './html';

export const ISSUE_TYPES = ['task', 'feature', 'bug', 'chore', 'epic'];
export const PRIORITIES = [0, 1, 2, 3, 4];
export const STATUSES = ['open', 'in_progress', 'blocked', 'deferred', 'pinned', 'hooked', 'closed'];
/** `bd dep add --help`'s type list, minus `parent-child` (that relationship is the Parent field). */
export const DEPENDENCY_TYPES = ['blocks', 'tracks', 'related', 'discovered-from', 'until', 'caused-by', 'validates', 'relates-to', 'supersedes'];

/** Plain words for what is shown; the value saved to bd is unchanged, and an unknown one is shown as stored. */
export const STATUS_WORDS: Record<string, string> = { open: 'Open', in_progress: 'In progress', blocked: 'On another bead', deferred: 'Deferred', pinned: 'Pinned', hooked: 'Hooked', closed: 'Closed' };
export const DEPENDENCY_WORDS: Record<string, string> = {
  blocks: 'Waits for',
  tracks: 'Tracks',
  related: 'Related to',
  'discovered-from': 'Discovered from',
  until: 'Until',
  'caused-by': 'Caused by',
  validates: 'Validates',
  'relates-to': 'Relates to',
  supersedes: 'Supersedes',
};
const word = (words: Record<string, string>, value: string): string => (Object.prototype.hasOwnProperty.call(words, value) ? words[value] : value);
const typeWord = (t: string): string => (ISSUE_TYPES.includes(t) ? t[0].toUpperCase() + t.slice(1) : t);
const priorityWord = (p: string): string => (p === '0' ? 'P0, highest' : p === '4' ? 'P4, lowest' : `P${p}`);

export type BeadFormMode = { kind: 'edit'; id: string } | { kind: 'create'; parent?: string; parentLocked?: boolean };

/** What another bead is called and where it stands, for the relation rows; undefined when the store does not list it. */
export type BeadLookup = (id: string) => { title: string; status: string } | undefined;

/** The parts of the page around the form's own fields, already rendered by the panel. */
export interface BeadPageParts {
  /** The card's first line: id, Copy and the state. */
  crumb?: string;
  /** Attributes of the card's header: the bead's right-click menu context. */
  headerAttr?: string;
  /** "Created … · Updated …". */
  dates?: string;
  /** The Result group, above What is asked; '' when the bead has none. */
  result?: string;
  /** The "Points here" row (children and dependents); '' when nothing points here. */
  pointsHere?: string;
  /** The Record group's rows. */
  record?: string[];
  lookup?: BeadLookup;
  /** A bead id as shown in a relation row (the panel makes it a pill when the store knows it). */
  idHtml?: (id: string) => string;
}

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
  .bead-form label { display: block; font-size: var(--fs-body); color: var(--vscode-descriptionForeground); margin: 0 0 3px; }
  .bead-form input[type="text"], .bead-form select, .bead-form textarea {
    width: 100%; box-sizing: border-box; font-family: var(--vscode-font-family); font-size: var(--fs-body); padding: 4px 7px;
  }
  .bead-form input[type="text"], .bead-form select { min-height: 28px; }
  .bead-form textarea { font-family: var(--vscode-editor-font-family); line-height: 1.45; resize: vertical; display: block; }
${Object.entries(TEXTAREA_HEIGHTS).map(([id, h]) => `  #${id} { min-height: ${h}; }`).join('\n')}
  .bead-form input[disabled] { opacity: 0.6; }
  .bead-form button[disabled] { opacity: 0.5; cursor: default; }
  .bead-page { display: grid; gap: 20px; grid-template-columns: minmax(0, 900px); padding-top: 14px; padding-bottom: 64px; }
  .bead-page > #bead-form-banner { grid-column: 1 / -1; }
  @media (min-width: 1240px) {
    /* A wide editor: the card stays in view while the rest scrolls. */
    .bead-page { grid-template-columns: minmax(360px, 440px) minmax(0, 900px); align-items: start; }
    .bead-card { position: sticky; top: 14px; max-height: calc(100vh - 28px); overflow-y: auto; }
  }
  .bead-card { border: 1px solid var(--bw-line); border-radius: var(--r-box, 6px); background: var(--vscode-editorWidget-background, transparent); padding: 12px 16px; }
  .crumb { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 8px; }
  .crumb code { font-family: var(--vscode-editor-font-family); }
  .crumb .badge { display: inline-flex; gap: 4px; align-items: center; border: 1px solid var(--vscode-contrastBorder, transparent); margin: 0; }
  .crumb .badge .ic { width: 13px; height: 13px; }
  .bead-form button.link { background: none; border: none; padding: 0; cursor: pointer; font: inherit; color: var(--vscode-textLink-foreground); }
  .bead-form textarea.title-input { font-family: var(--vscode-font-family); font-size: var(--fs-title); font-weight: var(--fw-semibold); min-height: 2.9em; margin-bottom: 4px; }
  .dates { margin: 0; font-size: var(--fs-meta); }
  .props { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 12px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--bw-hair); }
  .props .wide, .props h3, #bf-judgment { grid-column: 1 / -1; }
  .props h3 { margin: 4px 0 -4px; font-size: var(--fs-meta); letter-spacing: 0.06em; text-transform: uppercase; color: var(--vscode-descriptionForeground); }
  #bf-judgment { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
  .label-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
  .label-chips .chip { margin: 0; }
  .label-chips .chip button { background: none; border: none; color: inherit; cursor: pointer; padding: 0 0 0 4px; font: inherit; }
  .label-suggest { margin-top: 4px; font-size: var(--fs-meta); }
  .card-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--bw-hair); }
  .card-actions .more { margin-left: auto; display: flex; gap: 8px; }
  .save-state { font-size: var(--fs-meta); color: var(--vscode-descriptionForeground); }
  .savebar { display: none; position: fixed; left: 0; right: 0; bottom: 0; gap: 10px; align-items: center; padding: 8px 18px; background: var(--vscode-editorWidget-background, var(--vscode-editor-background)); border-top: 1px solid var(--bw-line); z-index: 6; }
  @media (max-width: 1239px) { body[data-dirty] .savebar { display: flex; } }
  .fields { border: 1px solid var(--bw-line); border-radius: var(--r-box, 6px); background: var(--vscode-sideBar-background, transparent); }
  .fields > * + * { border-top: 1px solid var(--bw-hair); }
  .field { padding: 10px 14px 12px; }
  .field > label { font-size: var(--fs-body); font-weight: var(--fw-semibold); color: var(--vscode-foreground); }
  .field .hint { margin: 0 0 4px; font-size: var(--fs-meta); }
  .fields .row-body { padding-left: 34px; }
  table.dep-rows td { padding: 3px 10px 3px 0; vertical-align: middle; }
  table.dep-rows td:first-child, table.dep-rows td.dep-id, table.dep-rows td:last-child { width: 1%; white-space: nowrap; }
  table.dep-rows td:last-child { padding-right: 0; }
  .bead-form table.dep-rows select { min-width: 150px; }
  .rel-add { display: flex; gap: 8px; margin-top: 8px; align-items: flex-start; }
  .bead-form .rel-add select { flex: none; width: 160px; }
  .rel-add .lookup { flex: 1; }
  .rel-add button { flex: none; white-space: nowrap; }${LOOKUP_STYLE}
  #bead-form-banner { padding: 8px 10px; border-radius: var(--r-menu-item); display: none; }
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
function depRow(dep: { dependsOnId: string; type: string }, index: number, parts: BeadPageParts): string {
  const types = DEPENDENCY_TYPES.includes(dep.type) ? DEPENDENCY_TYPES : [dep.type, ...DEPENDENCY_TYPES];
  const other = parts.lookup?.(dep.dependsOnId);
  return `<tr data-dep-row data-index="${index}">
    <td><select data-dep-type aria-label="Kind of dependency">${types.map((t) => option(t, word(DEPENDENCY_WORDS, t), dep.type)).join('')}</select></td>
    <td class="dep-id"><input type="hidden" data-dep-id value="${esc(dep.dependsOnId)}">${parts.idHtml ? parts.idHtml(dep.dependsOnId) : `<code>${esc(dep.dependsOnId)}</code>`}</td>
    <td>${other ? esc(other.title) : ''}</td>
    <td>${other ? beadStateBadge(other.status) : ''}</td>
    <td><button type="button" class="btn btn-secondary" data-remove-dep>Remove</button></td>
  </tr>`;
}

/** Another bead's status, in words with its icon: never colour alone. */
export function beadStateBadge(status: string): string {
  return `<span class="badge">${status === 'closed' ? ic('pass', 'pass') : ic('info', 'quiet')} ${esc(word(STATUS_WORDS, status))}</span>`;
}

function dependsOnRow(fields: BeadFormFields, parts: BeadPageParts): string {
  const n = fields.dependencies.length;
  const summary = n === 0 ? 'Nothing' : `<strong>${n} ${n === 1 ? 'bead' : 'beads'}</strong>`;
  const body = `<table class="dep-rows" id="bf-dependencies">${fields.dependencies.map((d, i) => depRow(d, i, parts)).join('')}</table>
<div class="rel-add"><select id="bf-new-dep-type" aria-label="Kind of new dependency">${DEPENDENCY_TYPES.map((t) => option(t, word(DEPENDENCY_WORDS, t), 'blocks')).join('')}</select>
<div class="lookup"><input type="text" id="bf-new-dep-id" placeholder="Id or title of the bead to depend on" aria-label="Id or title of the bead to depend on"${lookupAttrs('bf-new-dep-id')}>
${lookupList('bf-new-dep-id', 'Matching beads')}</div>
<button type="button" class="btn btn-secondary" id="bf-add-dep">Add dependency</button></div>`;
  return foldRow('depends', 'Depends on', ic('note', 'quiet'), summary, body, true);
}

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

/** A folded long-text field: the row reads "Empty" or the first line, and opens to the box, which Save reads either way. */
function foldedText(id: string, key: string, title: string, value: string): string {
  const first = value.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '');
  const summary = first === undefined ? 'Empty' : esc(first.length > 100 ? `${first.slice(0, 97)}...` : first);
  return foldRow(id, title, '', summary, `<textarea id="bf-${key}" aria-label="${title}">${esc(value)}</textarea>`);
}

/**
 * Renders the form for `fields` (bw-yzwf.11 AC1/AC3). `mode` picks edit (an id, Save writes
 * through the diff) or create (no id yet; Save creates); New Child Bead… passes `parentLocked`
 * so the parent field is shown but disabled, matching Create Issue's prior pre-filled-parent step.
 */
export function renderBeadForm(
  fields: BeadFormFields,
  mode: BeadFormMode,
  knownLabels: readonly string[] = [],
  inherited: Partial<Record<JudgmentKey, number>> = {},
  parts: BeadPageParts = {},
): string {
  const edit = mode.kind === 'edit';
  const offered = knownLabels.filter((l) => !fields.labels.includes(l));
  const suggestions = offered.length
    ? `<div class="label-suggest muted" aria-label="Existing labels">Used on other beads: ${offered.map((l) => `<button type="button" class="chip" data-add-label="${esc(l)}">${esc(l)}</button>`).join(' ')}</div>`
    : '';
  const chips = fields.labels
    .map((l) => `<span class="chip">${esc(l)}<button type="button" class="btn" data-remove-label="${esc(l)}" aria-label="Remove the label ${esc(l)}" title="Remove this label">×</button></span>`)
    .join('');
  const idAttr = mode.kind === 'edit' ? ` data-bead-id="${esc(mode.id)}"` : '';
  const parentValue = mode.kind === 'create' ? (mode.parent ?? '') : fields.parent;
  const parentLocked = mode.kind === 'create' && mode.parentLocked === true;
  const priorityStr = String(fields.priority);
  const priorities = optionsWith(PRIORITIES.map(String), priorityStr);
  const crumb = parts.crumb ?? (mode.kind === 'edit' ? `<div class="crumb"><code>${esc(mode.id)}</code></div>` : '<div class="crumb">New bead</div>');
  const save = `<button type="button" class="btn btn-primary" id="bf-save"${edit ? ' disabled' : ''}>${edit ? 'Save' : 'Create'}</button>`;

  const card = `<section class="bead-card" aria-label="Bead">
<header${parts.headerAttr ?? ''}>${crumb}
<textarea id="bf-title" class="title-input" rows="2" aria-label="Title" placeholder="Title">${esc(fields.title)}</textarea>
${parts.dates ?? ''}</header>
<div class="props">
<div><label for="bf-type">Type</label><select id="bf-type">${optionsWith(ISSUE_TYPES, fields.issueType).map((t) => option(t, typeWord(t), fields.issueType)).join('')}</select></div>
<div><label for="bf-priority">Priority</label><select id="bf-priority">${priorities.map((p) => option(p, priorityWord(p), priorityStr)).join('')}</select></div>
<div><label for="bf-status">Status</label><select id="bf-status">${optionsWith(STATUSES, fields.status).map((s) => option(s, word(STATUS_WORDS, s), fields.status)).join('')}</select></div>
<div><label for="bf-assignee">Assignee</label><input type="text" id="bf-assignee" value="${esc(fields.assignee)}" placeholder="Unassigned"></div>
${edit ? `<h3>Ranking</h3><div id="bf-judgment">${JUDGMENT_FIELDS.map((f) => judgmentField(f, fields[f.key], inherited[f.key])).join('')}</div>` : ''}
<div class="wide lookup"><label for="bf-parent">Epic</label><input type="text" id="bf-parent" value="${esc(parentValue)}"${parentLocked ? ' disabled' : ''} placeholder="No epic. Type an id or a title."${lookupAttrs('bf-parent')}>${lookupList('bf-parent', 'Matching epics')}</div>
<div class="wide"><label for="bf-labels">Labels (comma-separated)</label><div class="label-chips" id="bf-label-chips">${chips}</div><input type="text" id="bf-labels" value="${esc(fields.labels.join(', '))}" placeholder="Add a label" title="The user's own labels only: the dispatcher's labels (dispatch-*, hold, human-only, pool:*) are managed by Beadweaver and not shown here">${suggestions}</div>
</div>
<div class="card-actions">${save}${edit ? '<span class="save-state" id="bf-save-state">No unsaved changes</span><span class="more"><button type="button" class="btn btn-secondary" id="bf-discard" hidden>Discard</button><button type="button" class="btn btn-secondary" id="bf-reload">Reload</button><button type="button" class="btn btn-danger" id="bf-delete">Delete…</button></span>' : ''}</div>
</section>`;

  const ask = `<section class="group"><h2 class="group-title">What is asked<span class="group-hint">the agent reads this when it starts</span></h2>
<div class="fields">
<div class="field"><label for="bf-description">Description</label><textarea id="bf-description">${esc(fields.description)}</textarea></div>
<div class="field"><label for="bf-acceptanceCriteria">Acceptance criteria</label><p class="muted hint" id="bf-acceptanceCriteria-hint">The checks that say this is done, one per line. Without them the work item cannot be started.</p><textarea id="bf-acceptanceCriteria" aria-describedby="bf-acceptanceCriteria-hint">${esc(fields.acceptanceCriteria)}</textarea></div>
${foldedText('design', 'design', 'Design', fields.design)}
${foldedText('notes', 'notes', 'Notes', fields.notes)}
</div></section>`;

  const relations = edit ? group('Relations', 'what this bead waits for and what points to it', [dependsOnRow(fields, parts), parts.pointsHere ?? '']) : '';
  const record = edit && parts.record ? group('Record', 'history and settings', parts.record) : '';

  return `<form class="bead-form bead-page" id="bead-form"${idAttr} data-mode="${mode.kind}">
<div id="bead-form-banner"></div>
${card}
<div class="detail">
${[parts.result ?? '', ask, relations, record].filter((s) => s !== '').join('\n')}
</div>
</form>${edit ? '\n<div class="savebar"><button type="button" class="btn btn-primary" id="bf-save-bar">Save</button><span class="save-state" id="bf-save-bar-state"></span></div>' : ''}`;
}

/**
 * The form's client-side wiring: gathers inputs into a `BeadFormFields`-shaped submission and
 * posts one `save`/`delete`/`reload` message; shows a confirm banner on a `confirm` message from
 * the host (the live-session and delete-dependents guards, surfaced in-form rather than a modal,
 * bw-yzwf.11 AC2/AC4) and resolves it with `confirmResult`; shows `error`/`conflict` banners on
 * `saveResult`; and answers the host's `canRender` from its own dirty flag before a background
 * re-render replaces the page (bw-eepf). Save is enabled only while a field differs from what the
 * page was drawn with, and names those fields (bw-sjkr). Runs inside the nonce-tagged script the
 * panel embeds; `vscode` is the webview API object the panel's outer script already acquired.
 */
export const FORM_SCRIPT = `
(function () {
  const form = document.getElementById('bead-form');
  if (!form) { return; }
  const banner = document.getElementById('bead-form-banner');
  const id = form.getAttribute('data-bead-id') || undefined;
  const mode = form.getAttribute('data-mode');
  const byId = (elId) => document.getElementById(elId);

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

  // The rows of the table, plus a new one typed into the add row and not yet added.
  function depRows() {
    const rows = [...form.querySelectorAll('[data-dep-row]')].map((row) => ({
      type: row.querySelector('[data-dep-type]').value,
      dependsOnId: row.querySelector('[data-dep-id]').value.trim(),
    }));
    const newId = byId('bf-new-dep-id');
    if (newId && newId.value.trim() !== '') { rows.push({ type: byId('bf-new-dep-type').value, dependsOnId: newId.value.trim() }); }
    return rows.filter((d) => d.dependsOnId !== '');
  }

  // The judgment row exists in edit mode only (a new bead is judged after it exists).
  function judgment(elId) {
    const el = byId(elId);
    return el ? el.value : '';
  }

  function gather() {
    return {
      value: judgment('bf-value'),
      flywheel: judgment('bf-flywheel'),
      size: judgment('bf-size'),
      title: byId('bf-title').value.replace(/[\\r\\n]+/g, ' ').trim(),
      issueType: byId('bf-type').value,
      priority: Number(byId('bf-priority').value),
      status: byId('bf-status').value,
      assignee: byId('bf-assignee').value.trim(),
      description: byId('bf-description').value,
      acceptanceCriteria: byId('bf-acceptanceCriteria').value,
      design: byId('bf-design').value,
      notes: byId('bf-notes').value,
      labels: byId('bf-labels').value.split(',').map((l) => l.trim()).filter((l) => l !== ''),
      parent: byId('bf-parent').value.trim(),
      dependencies: depRows(),
    };
  }

  const NAMES = { title: 'Title', issueType: 'Type', priority: 'Priority', status: 'Status', assignee: 'Assignee', value: 'Value', flywheel: 'Flywheel', size: 'Size', parent: 'Epic', labels: 'Labels', description: 'Description', acceptanceCriteria: 'Acceptance criteria', design: 'Design', notes: 'Notes', dependencies: 'Dependencies' };
  const snapshot = () => {
    const f = gather();
    const out = {};
    Object.keys(NAMES).forEach((k) => { out[k] = JSON.stringify(f[k]); });
    return out;
  };
  // What the page was drawn with; a create form has nothing to compare against.
  const initial = mode === 'edit' && byId('bf-title') ? snapshot() : undefined;
  function showChanges() {
    if (!initial) { return; }
    const now = snapshot();
    const changed = Object.keys(NAMES).filter((k) => now[k] !== initial[k]).map((k) => NAMES[k]);
    const text = changed.length ? 'Unsaved: ' + changed.join(', ') : 'No unsaved changes';
    ['bf-save-state', 'bf-save-bar-state'].forEach((elId) => { const el = byId(elId); if (el) { el.textContent = text; } });
    ['bf-save', 'bf-save-bar'].forEach((elId) => { const el = byId(elId); if (el) { el.disabled = changed.length === 0; } });
    const discard = byId('bf-discard');
    if (discard) { discard.hidden = changed.length === 0; }
    if (document.body) {
      if (changed.length) { document.body.setAttribute('data-dirty', ''); } else { document.body.removeAttribute('data-dirty'); }
    }
  }

  // Set here, synchronously, the moment anything in the form changes (bw-eepf): the host's own
  // 'editing' flag only arrives after a postMessage round-trip, so a background re-render can beat it.
  // The host asks ('canRender') before replacing the page, and this flag is what answers.
  let dirty = false;
  function markEditing() {
    dirty = true;
    showChanges();
    vscode.postMessage({ type: 'editing', editing: true });
  }
  // The comment box is inside the page's form but is not one of the bead's fields: it has its own flag.
  function fieldEvent(e) {
    if (e && e.target && e.target.id === 'bf-comment') { return; }
    markEditing();
  }
  function showUpdated() {
    showBanner('info', 'This bead changed elsewhere. The user’s unsaved edits are kept until Reload.' +
      '<div class="confirm-actions"><button type="button" class="btn btn-secondary" id="bf-updated-reload">Reload</button></div>');
    const btn = byId('bf-updated-reload');
    if (btn) {
      btn.addEventListener('click', () => { hideBanner(); vscode.postMessage({ type: 'reload', id }); });
    }
  }

  // Adding or removing a row fires neither 'input' nor 'change', so each marks the form itself.
  const addDep = byId('bf-add-dep');
  if (addDep) {
    addDep.addEventListener('click', () => {
      const table = byId('bf-dependencies');
      const newType = byId('bf-new-dep-type');
      const newId = byId('bf-new-dep-id');
      const row = document.createElement('tr');
      row.setAttribute('data-dep-row', '');
      const words = ${JSON.stringify(DEPENDENCY_WORDS)};
      const chosen = newType ? newType.value : 'blocks';
      row.innerHTML = '<td><select data-dep-type>' + ${JSON.stringify(DEPENDENCY_TYPES)}.map((t) => '<option value="' + t + '"' + (t === chosen ? ' selected' : '') + '>' + words[t] + '</option>').join('') +
        '</select></td><td colspan="3"><input type="text" data-dep-id placeholder="Id of the bead"></td><td><button type="button" class="btn btn-secondary" data-remove-dep>Remove</button></td>';
      table.appendChild(row);
      if (newId && newId.value.trim() !== '') { row.querySelector('[data-dep-id]').value = newId.value.trim(); newId.value = ''; }
      row.querySelector('[data-remove-dep]').addEventListener('click', () => { row.remove(); markEditing(); });
      markEditing();
    });
  }

  // Labels are one comma-separated input; the chips above it show the same list.
  function labelList() {
    return byId('bf-labels').value.split(',').map((l) => l.trim()).filter((l) => l !== '');
  }
  function drawChips() {
    const box = byId('bf-label-chips');
    if (!box) { return; }
    box.innerHTML = labelList().map((l) => '<span class="chip">' + escapeHtml(l) + '<button type="button" class="btn" data-remove-label="' + escapeHtml(l) + '" title="Remove this label" aria-label="Remove the label ' + escapeHtml(l) + '">×</button></span>').join('');
  }
  function setLabels(list) {
    byId('bf-labels').value = list.join(', ');
    drawChips();
    markEditing();
  }
  const chips = byId('bf-label-chips');
  if (chips) {
    chips.addEventListener('click', (e) => {
      const gone = e.target && e.target.getAttribute ? e.target.getAttribute('data-remove-label') : null;
      if (gone !== null) { setLabels(labelList().filter((l) => l !== gone)); }
    });
    byId('bf-labels').addEventListener('input', drawChips);
  }
  // An existing label offered under the Labels field: one click adds it (bw-mxvu).
  form.querySelectorAll('[data-add-label]').forEach((btn) => btn.addEventListener('click', () => {
    const have = labelList();
    if (have.indexOf(btn.dataset.addLabel) < 0) { setLabels(have.concat(btn.dataset.addLabel)); }
  }));
  form.querySelectorAll('[data-remove-dep]').forEach((btn) => btn.addEventListener('click', (e) => { e.target.closest('[data-dep-row]').remove(); markEditing(); }));

  // 'change' too, not just 'input': a <select> in some engines fires only 'change', never 'input'.
  form.addEventListener('input', fieldEvent);
  form.addEventListener('change', fieldEvent);
  form.addEventListener('submit', (e) => e.preventDefault());

  // A real re-render replaces the whole page, which would put every textarea back to its CSS height
  // (bw-zuwr). The resize handle writes an inline height; keep those in the webview's state, beside
  // whatever else the page keeps there (the zoom level), and put them back on load for the same bead.
  const sizeKey = id || 'create';
  const textareaIds = ['bf-title', 'bf-description', 'bf-acceptanceCriteria', 'bf-design', 'bf-notes'];
  const savedSizes = (vscode.getState() || {}).textareaHeights;
  const heights = savedSizes && savedSizes.key === sizeKey ? Object.assign({}, savedSizes.heights) : {};
  // A field the user has not resized grows (or shrinks) to fit its content, from its CSS min-height
  // up to 60% of the panel, and scrolls beyond that (bw-yzwf.13). That growth writes the same inline
  // height a drag does, so each one is remembered in autoHeights and the observer below saves only a
  // height that differs from it: a drag. Once dragged, a field keeps the user's size.
  const autoHeights = {};
  // A box inside a folded row has no height to measure until the row is opened.
  const foldOf = (el) => (typeof el.closest === 'function' ? el.closest('details') : null);
  function autoGrow(el, tid) {
    if (typeof heights[tid] === 'string') { return; }
    const fold = foldOf(el);
    if (fold && !fold.open) { return; }
    el.style.height = 'auto';
    const border = (el.offsetHeight - el.clientHeight) || 0;
    const cap = typeof window.innerHeight === 'number' ? Math.round(window.innerHeight * 0.6) : Infinity;
    autoHeights[tid] = Math.min(el.scrollHeight + border, cap) + 'px';
    el.style.height = autoHeights[tid];
  }
  textareaIds.forEach((tid) => {
    const el = byId(tid);
    if (!el) { return; }
    if (typeof heights[tid] === 'string') { el.style.height = heights[tid]; }
    autoGrow(el, tid);
    el.addEventListener('input', () => autoGrow(el, tid));
    const fold = foldOf(el);
    if (fold) { fold.addEventListener('toggle', () => autoGrow(el, tid)); }
  });
  // A narrower panel wraps the same text onto more lines.
  window.addEventListener('resize', () => textareaIds.forEach((tid) => {
    const el = byId(tid);
    if (el) { autoGrow(el, tid); }
  }));
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => {
      let changed = false;
      textareaIds.forEach((tid) => {
        const el = byId(tid);
        if (el && el.style.height && el.style.height !== heights[tid] && el.style.height !== autoHeights[tid]) { heights[tid] = el.style.height; changed = true; }
      });
      if (changed) {
        vscode.setState(Object.assign({}, vscode.getState(), { textareaHeights: { key: sizeKey, heights: heights } }));
      }
    });
    textareaIds.forEach((tid) => { const el = byId(tid); if (el) { observer.observe(el); } });
  }

${lookupScript(STATUS_WORDS)}
  const showBeads = setUpLookups();

  function save() {
    hideBanner();
    vscode.postMessage({ type: 'save', id, mode, fields: gather() });
  }
  byId('bf-save').addEventListener('click', save);
  const barSave = byId('bf-save-bar');
  if (barSave) { barSave.addEventListener('click', save); }
  // Discard and Reload both draw the page again from what is stored.
  ['bf-reload', 'bf-discard'].forEach((elId) => {
    const btn = byId(elId);
    if (btn) { btn.addEventListener('click', () => { hideBanner(); vscode.postMessage({ type: 'reload', id }); }); }
  });
  const deleteBtn = byId('bf-delete');
  if (deleteBtn) {
    deleteBtn.addEventListener('click', () => { hideBanner(); vscode.postMessage({ type: 'delete', id }); });
  }
  // The read-only parts' buttons: each only says what was pressed.
  [['bf-copy-id', 'copyId'], ['btn-open-decision', 'openDecision'], ['btn-show-session', 'showSession']].forEach((pair) => {
    const btn = byId(pair[0]);
    if (btn) { btn.addEventListener('click', () => vscode.postMessage({ type: pair[1], id })); }
  });

  // Add comment (bw-yzwf.12): the draft is not one of the bead's fields, so it has its own dirty flag; either
  // one refuses a background re-render. 'formDirty' tells the host whether the fields hold unsaved
  // edits, in which case it keeps this page rather than re-rendering it after the comment lands.
  const commentBox = byId('bf-comment');
  const addCommentBtn = byId('bf-add-comment');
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
    if (msg.type === 'beads') {
      showBeads(msg.beads || []);
    } else if (msg.type === 'confirm') {
      showBanner('info', escapeHtml(msg.message) +
        '<div class="confirm-actions"><button type="button" class="btn btn-primary" id="bf-confirm-yes">' + escapeHtml(msg.actionLabel) +
        '</button> <button type="button" class="btn btn-secondary" id="bf-confirm-no">Cancel</button></div>');
      byId('bf-confirm-yes').addEventListener('click', () => {
        hideBanner();
        vscode.postMessage({ type: 'confirmResult', requestId: msg.requestId, confirmed: true });
      });
      byId('bf-confirm-no').addEventListener('click', () => {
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
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
})();
`;
