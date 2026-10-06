import { DraftItem } from './draftsModel';
import { contextAttr } from './beadContext';
import { esc, ZOOM_SOURCE } from './html';

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  ul { list-style: none; padding: 0; margin: 4px 0; }
  li { padding: 4px 0; }
  code { font-family: var(--vscode-editor-font-family); }
  .muted { color: var(--vscode-descriptionForeground); }
  button { margin-left: 8px; padding: 3px 10px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; cursor: pointer; }
`;

/** Webview glue: posts `approve` messages; the extension re-checks every id against the live list. */
const SCRIPT = `
  const vscode = acquireVsCodeApi();
  ${ZOOM_SOURCE}
  for (const b of document.querySelectorAll('button[data-approve]')) {
    b.addEventListener('click', () => vscode.postMessage({ type: 'approve', id: b.dataset.approve }));
  }
`;

/**
 * The Drafts page: one row per draft with an Approve button. Given a nonce it carries one
 * nonce-tagged script; without one it is static and script-free. All bead data is escaped.
 */
export function renderDrafts(drafts: readonly DraftItem[], nonce?: string): string {
  const csp = nonce ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`;
  const rows = drafts
    .map(
      (i) =>
        `<li${contextAttr(i.id, 'draft')}><code>${esc(i.id)}</code> ${esc(i.title)} <span class="muted">(${esc(i.type)}${i.parent ? `, under <code>${esc(i.parent)}</code>` : ''})</span>${nonce ? `<button data-approve="${esc(i.id)}">Approve</button>` : ''}</li>`,
    )
    .join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>Beadweaver Drafts</title>
<style>${STYLE}</style></head>
<body>
<h1>Drafts (${drafts.length})</h1>
${drafts.length ? `<ul>${rows}</ul>` : '<p class="muted">No drafts. Beads planned with /bw-plan-epic-draft wait here until approved.</p>'}
${nonce ? `<script nonce="${esc(nonce)}">${SCRIPT}</script>` : ''}
</body></html>`;
}
