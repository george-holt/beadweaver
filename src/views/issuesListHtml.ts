import { Issue } from '../backend/types';
import { statusRank } from './issuesTree';

export type ListState = { kind: 'issues'; issues: Issue[] } | { kind: 'message'; text: string };

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const COLUMNS: { key: string; label: string }[] = [
  { key: 'id', label: 'ID' },
  { key: 'title', label: 'Title' },
  { key: 'status', label: 'Status' },
  { key: 'priority', label: 'Pri' },
  { key: 'type', label: 'Type' },
  { key: 'assignee', label: 'Assignee' },
  { key: 'updated', label: 'Updated' },
];

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 4px 10px; border-bottom: 1px solid var(--vscode-panel-border); white-space: nowrap; }
  td.title { white-space: normal; }
  th { position: sticky; top: 0; background: var(--vscode-editor-background); cursor: pointer; user-select: none; }
  th[aria-sort="ascending"]::after { content: " ▲"; }
  th[aria-sort="descending"]::after { content: " ▼"; }
  tbody tr:hover { background: var(--vscode-list-hoverBackground); }
  .muted { color: var(--vscode-descriptionForeground); }
`;

/** Click a header to sort by it (again to reverse). The sort survives re-renders via the webview's saved state. */
const SCRIPT = `
  const vscode = acquireVsCodeApi();
  const table = document.querySelector('table');
  if (table) {
    const body = table.tBodies[0];
    const sort = (key, dir) => {
      const col = [...table.tHead.rows[0].cells].findIndex((c) => c.dataset.key === key);
      if (col < 0) return;
      const val = (r) => r.cells[col].dataset.v;
      const rows = [...body.rows].sort((a, b) => {
        const x = val(a), y = val(b), nx = Number(x), ny = Number(y);
        const c = x !== '' && y !== '' && !isNaN(nx) && !isNaN(ny) ? nx - ny : x.localeCompare(y);
        return dir === 'ascending' ? c : -c;
      });
      rows.forEach((r) => body.appendChild(r));
      for (const th of table.tHead.rows[0].cells) th.removeAttribute('aria-sort');
      table.tHead.rows[0].cells[col].setAttribute('aria-sort', dir);
      vscode.setState({ key, dir });
    };
    for (const th of table.tHead.rows[0].cells) {
      th.addEventListener('click', () => sort(th.dataset.key, th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending'));
    }
    const saved = vscode.getState();
    if (saved) sort(saved.key, saved.dir);
  }
`;

function row(i: Issue): string {
  const cells: [string, string, string][] = [
    ['id', i.id, i.id],
    ['title', i.title, i.title],
    ['status', String(statusRank(i.status)).padStart(2, '0') + i.status, i.status],
    ['priority', String(i.priority), `P${i.priority}`],
    ['type', i.issueType, i.issueType],
    ['assignee', i.assignee ?? '', i.assignee ?? ''],
    ['updated', i.updatedAt ?? '', (i.updatedAt ?? '').slice(0, 10)],
  ];
  return `<tr data-id="${esc(i.id)}">${cells.map(([k, v, text]) => `<td class="${k}" data-v="${esc(v)}">${esc(text)}</td>`).join('')}</tr>`;
}

function body(state: ListState): string {
  if (state.kind === 'message') {
    return `<p class="muted">${esc(state.text)}</p>`;
  }
  if (!state.issues.length) {
    return '<p class="muted">No issues in this workspace.</p>';
  }
  const sorted = [...state.issues].sort(
    (a, b) => statusRank(a.status) - statusRank(b.status) || a.priority - b.priority || a.id.localeCompare(b.id),
  );
  return `<table>
<thead><tr>${COLUMNS.map((c) => `<th data-key="${c.key}">${c.label}</th>`).join('')}</tr></thead>
<tbody>${sorted.map(row).join('\n')}</tbody>
</table>`;
}

export function renderIssuesList(state: ListState, nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<title>Beadweaver Issues</title>
<style>${STYLE}</style></head>
<body>
${body(state)}
<script nonce="${nonce}">${SCRIPT}</script>
</body></html>`;
}
