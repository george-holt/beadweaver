import { Issue } from '../backend/types';
import { claudeSessionOf, isActiveStatus, relativeAge, rowVisible } from './issuesListModel';
import { contextAttr } from './beadContext';
import { esc, ZOOM_SOURCE } from './html';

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
  { key: 'updated', label: 'Updated' },
];

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; }
  .toolbar { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; padding: 10px 0; position: sticky; top: 0; background: var(--vscode-editor-background); z-index: 1; }
  input[type=search] { flex: 1 1 220px; min-width: 120px; padding: 4px 8px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
  button#active { padding: 3px 10px; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: 0; cursor: pointer; }
  button#active[aria-pressed="true"] { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .statuses label { margin-right: 10px; white-space: nowrap; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 4px 10px; border-bottom: 1px solid var(--vscode-panel-border); white-space: nowrap; }
  td.title { white-space: normal; }
  th { background: var(--vscode-editor-background); cursor: pointer; user-select: none; }
  th[aria-sort="ascending"]::after { content: " ▲"; }
  th[aria-sort="descending"]::after { content: " ▼"; }
  tbody tr:hover { background: var(--vscode-list-hoverBackground); }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; background: var(--vscode-descriptionForeground); }
  .dot.s-in_progress { background: var(--vscode-charts-blue); }
  .dot.s-blocked { background: var(--vscode-charts-red); }
  .dot.s-hooked { background: var(--vscode-charts-purple); }
  .dot.s-closed { background: var(--vscode-charts-green); }
  .dot.s-deferred, .dot.s-pinned { background: var(--vscode-disabledForeground); }
  .agent { padding: 1px 7px; border-radius: 9px; color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); }
  .muted { color: var(--vscode-descriptionForeground); }
`;

/**
 * Webview glue. Filtering, ages and the Active test are the tested model functions, injected as source.
 * Sort and filter state is kept in the webview's saved state so a re-render (refresh) restores it.
 */
const SCRIPT = `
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
    const state = Object.assign({ key: null, dir: 'ascending', search: '', active: false, hidden: [] }, vscode.getState());
    const save = () => vscode.setState(keepZoom(vscode, state));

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
      const filter = { search: state.search, active: state.active, hiddenStatuses: state.hidden };
      let shown = 0;
      for (const r of body.rows) {
        const visible = rowVisible({ text: r.dataset.text, status: r.dataset.status }, filter);
        r.hidden = !visible;
        if (visible) shown++;
      }
      empty.hidden = shown > 0;
    };
    const applyAges = () => {
      for (const c of body.querySelectorAll('td.updated')) c.textContent = relativeAge(c.dataset.v, Date.now());
    };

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
    applySort(); applyFilter(); applyAges();
    setInterval(applyAges, 30000);
  }
`;

const statusClass = (s: string) => s.replace(/[^a-z0-9_-]/gi, '-');

function row(i: Issue, now: number, stateOf: StateOf): string {
  const session = claudeSessionOf(i);
  const updated = i.updatedAt ?? '';
  const cells: string[] = [
    `<td class="id" data-v="${esc(i.id)}">${esc(i.id)}</td>`,
    `<td class="title" data-v="${esc(i.title)}">${esc(i.title)}</td>`,
    `<td class="status" data-v="${String(statusRank(i.status)).padStart(2, '0')}${esc(i.status)}"><span class="dot s-${esc(statusClass(i.status))}"></span>${esc(i.status)}</td>`,
    `<td class="agentcol" data-v="${esc(session ?? '')}">${session ? `<span class="agent" title="Claimed by Claude session ${esc(session)}">Claude</span>` : ''}</td>`,
    `<td class="priority" data-v="${esc(i.priority)}">P${esc(i.priority)}</td>`,
    `<td class="type" data-v="${esc(i.issueType)}">${esc(i.issueType)}</td>`,
    `<td class="assignee" data-v="${esc(i.assignee ?? '')}">${esc(i.assignee ?? '')}</td>`,
    `<td class="updated" data-v="${esc(updated)}" title="${esc(updated)}">${esc(relativeAge(i.updatedAt, now))}</td>`,
  ];
  return `<tr data-id="${esc(i.id)}" data-status="${esc(i.status)}" data-text="${esc(`${i.id} ${i.title}`.toLowerCase())}"${contextAttr(i.id, stateOf(i.id))}>${cells.join('')}</tr>`;
}

function body(state: ListState, now: number, stateOf: StateOf): string {
  if (state.kind === 'message') {
    return `<p class="muted">${esc(state.text)}</p>`;
  }
  if (!state.issues.length) {
    return '<p class="muted">No issues in this workspace.</p>';
  }
  const sorted = [...state.issues].sort(
    (a, b) => statusRank(a.status) - statusRank(b.status) || a.priority - b.priority || a.id.localeCompare(b.id),
  );
  const statuses = [...new Set(sorted.map((i) => i.status))];
  return `<div class="toolbar">
<input id="search" type="search" placeholder="Search id or title" aria-label="Search issues">
<button id="active" type="button" aria-pressed="false" title="Only in_progress, blocked and hooked">Active</button>
<span class="statuses">${statuses.map((s) => `<label><input type="checkbox" data-status-filter="${esc(s)}" checked> ${esc(s)}</label>`).join('')}</span>
</div>
<table>
<thead><tr>${COLUMNS.map((c) => `<th data-key="${c.key}">${c.label}</th>`).join('')}</tr></thead>
<tbody>${sorted.map((i) => row(i, now, stateOf)).join('\n')}</tbody>
</table>
<p id="empty" class="muted" hidden>No issues match the filters.</p>`;
}

/** The dispatch state of a bead, for its context menu; undefined for one the dispatcher does not track. */
export type StateOf = (id: string) => string | undefined;

export function renderIssuesList(state: ListState, nonce: string, now: number = Date.now(), stateOf: StateOf = () => undefined): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<title>Beadweaver Issues</title>
<style>${STYLE}</style></head>
<body>
${body(state, now, stateOf)}
<script nonce="${nonce}">${SCRIPT}</script>
</body></html>`;
}
