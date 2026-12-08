import { Issue } from '../backend/types';
import { claudeSessionOf, isActiveStatus, relativeAge, rowVisible } from './issuesListModel';
import { contextAttr } from './beadContext';
import { userLabels } from '../dispatch/conventions';
import { labelCounts } from './labelsModel';
import { esc, PANEL_STYLE, ZOOM_SOURCE } from './html';
import { PAGE_STATE_SCRIPT } from './pageState';

/** bd's built-in statuses (`bd statuses`), in the order a person scans them. Others follow alphabetically. */
const STATUS_ORDER = ['in_progress', 'open', 'blocked', 'hooked', 'deferred', 'pinned', 'closed'];

function statusRank(status: string): number {
  return STATUS_ORDER.includes(status) ? STATUS_ORDER.indexOf(status) : STATUS_ORDER.length;
}

export type ListState = { kind: 'issues'; issues: Issue[] } | { kind: 'message'; text: string };

const COLUMNS: { key: string; label: string }[] = [
  { key: 'id', label: 'ID' },
  { key: 'title', label: 'Title' },
  { key: 'status', label: 'Status' },
  { key: 'agent', label: 'Agent' },
  { key: 'priority', label: 'Pri' },
  { key: 'type', label: 'Type' },
  { key: 'assignee', label: 'Assignee' },
  { key: 'labels', label: 'Labels' },
  { key: 'updated', label: 'Updated' },
];

const STYLE = `
  ${PANEL_STYLE}
  body { padding: 0 16px 16px; max-width: none; }
  .toolbar { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; padding: 10px 0; position: sticky; top: 0; background: var(--vscode-editor-background); z-index: 1; }
  input[type=search] { flex: 1 1 220px; min-width: 120px; padding: 4px 8px; }
  button#active[aria-pressed="true"] { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .statuses label { margin-right: 10px; white-space: nowrap; }
  th, td { white-space: nowrap; }
  td.title, td.labels { white-space: normal; }
  td.labels .chip { cursor: pointer; margin: 1px 4px 1px 0; }
  .label-filter { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  .label-filter .chip { cursor: pointer; color: inherit; background: transparent; margin-right: 0; }
  th { background: var(--vscode-editor-background); cursor: pointer; user-select: none; }
  th[aria-sort="ascending"]::after { content: " ▲"; }
  th[aria-sort="descending"]::after { content: " ▼"; }
  tbody tr:hover { background: var(--vscode-list-hoverBackground); }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: var(--r-round); margin-right: 6px; background: var(--vscode-descriptionForeground); }
  .dot.s-in_progress { background: var(--vscode-charts-blue); }
  .dot.s-blocked { background: var(--vscode-descriptionForeground); }
  .dot.s-hooked { background: var(--vscode-charts-blue); }
  .dot.s-closed { background: var(--vscode-foreground); }
  .dot.s-deferred, .dot.s-pinned { background: var(--vscode-disabledForeground); }
  .agent { padding: 1px 7px; border-radius: var(--r-chip); color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); }
`;

/**
 * Webview glue. Filtering, ages and the Active test are the tested model functions, injected as source.
 * Sort and filter state is kept in the webview's saved state so a re-render (refresh) restores it.
 */
const script = (initialLabels: string[] | undefined) => `
  ${relativeAge.toString()}
  ${isActiveStatus.toString()}
  ${rowVisible.toString()}
  const vscode = acquireVsCodeApi();
  ${ZOOM_SOURCE}
  const table = document.querySelector('table');
  if (table) {
    const head = table.tHead.rows[0].cells;
    const body = table.tBodies[0];
    const search = document.getElementById('search');
    const activeBtn = document.getElementById('active');
    const boxes = [...document.querySelectorAll('[data-status-filter]')];
    const empty = document.getElementById('empty');
    const state = Object.assign({ key: null, dir: 'ascending', search: '', active: false, hidden: [], labels: [] }, vscode.getState());
    // Opened from Browse Labels: the chosen label replaces whatever filter the saved state held (bw-mxvu).
    const initialLabels = ${initialLabels === undefined ? 'undefined' : JSON.stringify(initialLabels).replace(/</g, '\\u003c')};
    if (initialLabels) state.labels = initialLabels;
    const labelPick = document.getElementById('label-pick');
    const labelChips = document.getElementById('label-chips');
    // Merged over the saved state: the page-state script keeps its scroll and focus there too (pageState.ts).
    const save = () => vscode.setState(Object.assign({}, vscode.getState(), { key: state.key, dir: state.dir, search: state.search, active: state.active, hidden: state.hidden, labels: state.labels }));

    const applySort = () => {
      for (const th of head) th.removeAttribute('aria-sort');
      const col = [...head].findIndex((c) => c.dataset.key === state.key);
      if (col < 0) return;
      const val = (r) => r.cells[col].dataset.v;
      const rows = [...body.rows].sort((a, b) => {
        const x = val(a), y = val(b), nx = Number(x), ny = Number(y);
        const c = x !== '' && y !== '' && !isNaN(nx) && !isNaN(ny) ? nx - ny : x.localeCompare(y);
        return state.dir === 'ascending' ? c : -c;
      });
      rows.forEach((r) => body.appendChild(r));
      head[col].setAttribute('aria-sort', state.dir);
    };
    const applyFilter = () => {
      const filter = { search: state.search, active: state.active, hiddenStatuses: state.hidden, labels: state.labels };
      let shown = 0;
      for (const r of body.rows) {
        const visible = rowVisible({ text: r.dataset.text, status: r.dataset.status, labels: JSON.parse(r.dataset.labels) }, filter);
        r.hidden = !visible;
        if (visible) shown++;
      }
      empty.hidden = shown > 0;
    };
    const applyAges = () => {
      for (const c of body.querySelectorAll('td.updated')) c.textContent = relativeAge(c.dataset.v, Date.now());
    };

    // The chosen labels as removable chips with a Clear; built with textContent, never markup.
    const drawLabels = () => {
      labelChips.textContent = '';
      for (const l of state.labels) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip';
        b.dataset.removeLabel = l;
        b.title = 'Remove this label from the filter';
        b.textContent = l + ' \\u2715';
        labelChips.appendChild(b);
      }
      if (state.labels.length) {
        const c = document.createElement('button');
        c.type = 'button';
        c.className = 'btn btn-secondary';
        c.id = 'label-clear';
        c.textContent = 'Clear labels';
        labelChips.appendChild(c);
      }
    };
    const setLabels = (labels) => { state.labels = labels; save(); drawLabels(); applyFilter(); };
    const addLabel = (l) => { if (state.labels.indexOf(l) < 0) setLabels(state.labels.concat(l)); };
    labelPick.addEventListener('change', () => { if (labelPick.value) addLabel(labelPick.value); labelPick.value = ''; });
    labelChips.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.id === 'label-clear') setLabels([]);
      else if (t.dataset.removeLabel) setLabels(state.labels.filter((x) => x !== t.dataset.removeLabel));
    });
    body.addEventListener('click', (e) => {
      const t = e.target.closest('[data-label]');
      if (t) addLabel(t.dataset.label);
    });
    window.addEventListener('message', (e) => { if (e.data && e.data.type === 'setLabels') setLabels(e.data.labels); });

    search.value = state.search;
    activeBtn.setAttribute('aria-pressed', String(state.active));
    for (const b of boxes) b.checked = state.hidden.indexOf(b.dataset.statusFilter) < 0;

    search.addEventListener('input', () => { state.search = search.value; save(); applyFilter(); });
    activeBtn.addEventListener('click', () => {
      state.active = !state.active;
      activeBtn.setAttribute('aria-pressed', String(state.active));
      save(); applyFilter();
    });
    for (const b of boxes) {
      b.addEventListener('change', () => {
        state.hidden = boxes.filter((x) => !x.checked).map((x) => x.dataset.statusFilter);
        save(); applyFilter();
      });
    }
    for (const th of head) {
      th.addEventListener('click', () => {
        state.dir = state.key === th.dataset.key && state.dir === 'ascending' ? 'descending' : 'ascending';
        state.key = th.dataset.key;
        save(); applySort();
      });
    }
    drawLabels(); applySort(); applyFilter(); applyAges();
    setInterval(applyAges, 30000);
  }
`;

const statusClass = (s: string) => s.replace(/[^a-z0-9_-]/gi, '-');

function row(i: Issue, now: number, stateOf: StateOf, flagsOf: FlagsOf): string {
  const session = claudeSessionOf(i);
  const updated = i.updatedAt ?? '';
  const labels = userLabels(i.labels);
  const cells: string[] = [
    `<td class="id" data-v="${esc(i.id)}">${esc(i.id)}</td>`,
    `<td class="title" data-v="${esc(i.title)}">${esc(i.title)}</td>`,
    `<td class="status" data-v="${String(statusRank(i.status)).padStart(2, '0')}${esc(i.status)}"><span class="dot s-${esc(statusClass(i.status))}"></span>${esc(i.status)}</td>`,
    `<td class="agentcol" data-v="${esc(session ?? '')}">${session ? `<span class="agent" title="Claimed by Claude session ${esc(session)}">Claude</span>` : ''}</td>`,
    `<td class="priority" data-v="${esc(i.priority)}">P${esc(i.priority)}</td>`,
    `<td class="type" data-v="${esc(i.issueType)}">${esc(i.issueType)}</td>`,
    `<td class="assignee" data-v="${esc(i.assignee ?? '')}">${esc(i.assignee ?? '')}</td>`,
    `<td class="labels" data-v="${esc(labels.join(' '))}">${labels.map((l) => `<span class="chip" data-label="${esc(l)}" title="Filter to beads labelled ${esc(l)}">${esc(l)}</span>`).join('')}</td>`,
    `<td class="updated" data-v="${esc(updated)}" title="${esc(updated)}">${esc(relativeAge(i.updatedAt, now))}</td>`,
  ];
  return `<tr data-id="${esc(i.id)}" data-status="${esc(i.status)}" data-labels="${esc(JSON.stringify(labels))}" data-text="${esc([i.id, i.title, ...labels].join(' ').toLowerCase())}"${rowContextAttr(i.id, stateOf, flagsOf)}>${cells.join('')}</tr>`;
}

/** The context attribute for a bead row: its state plus the hold and session flags the menu gates on (bw-steg). */
export function rowContextAttr(id: string, stateOf: StateOf, flagsOf: FlagsOf): string {
  const flags = flagsOf(id);
  return contextAttr(id, stateOf(id), flags?.session, false, flags?.held === true);
}

function body(state: ListState, now: number, stateOf: StateOf, flagsOf: FlagsOf): string {
  if (state.kind === 'message') {
    return `<p class="muted">${esc(state.text)}</p>`;
  }
  if (!state.issues.length) {
    return '<p class="muted">No beads in this workspace.</p>';
  }
  const sorted = [...state.issues].sort(
    (a, b) => statusRank(a.status) - statusRank(b.status) || a.priority - b.priority || a.id.localeCompare(b.id),
  );
  const statuses = [...new Set(sorted.map((i) => i.status))];
  return `<div class="toolbar">
<input id="search" type="search" placeholder="Search id, title or label" aria-label="Search beads">
<select id="label-pick" aria-label="Filter by label"><option value="">Filter by label…</option>${labelCounts(sorted).map((c) => `<option value="${esc(c.label)}">${esc(c.label)} (${c.count})</option>`).join('')}</select>
<span id="label-chips" class="label-filter" aria-live="polite"></span>
<button id="active" type="button" class="btn btn-secondary" aria-pressed="false" title="Only in_progress, blocked and hooked">Active</button>
<span class="statuses">${statuses.map((s) => `<label><input type="checkbox" data-own-state data-status-filter="${esc(s)}" checked> ${esc(s)}</label>`).join('')}</span>
</div>
<table>
<thead><tr>${COLUMNS.map((c) => `<th data-key="${c.key}">${c.label}</th>`).join('')}</tr></thead>
<tbody>${sorted.map((i) => row(i, now, stateOf, flagsOf)).join('\n')}</tbody>
</table>
<p id="empty" class="muted" hidden>No beads match the filters.</p>`;
}

/** The dispatch state of a bead, for its context menu; undefined for one the dispatcher does not track. */
export type StateOf = (id: string) => string | undefined;

/** The menu flags of a bead beyond its state: the hold overlay and the session id it records (bw-steg). */
export type FlagsOf = (id: string) => { held?: boolean; session?: string } | undefined;

export function renderIssuesList(
  state: ListState,
  nonce: string,
  now: number = Date.now(),
  stateOf: StateOf = () => undefined,
  /** Labels to filter to on load, replacing the saved filter (Browse Labels, bw-mxvu); undefined keeps the saved one. */
  initialLabels?: string[],
  flagsOf: FlagsOf = () => undefined,
): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<title>Beadweaver Beads</title>
<style>${STYLE}</style></head>
<body>
${body(state, now, stateOf, flagsOf)}
<script nonce="${nonce}">${script(initialLabels)}${PAGE_STATE_SCRIPT}</script>
</body></html>`;
}
