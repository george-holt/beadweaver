import { DraftItem } from './draftsModel';
import { FlagsOf, rowContextAttr } from './issuesListHtml';
import { esc, PANEL_STYLE, ZOOM_SOURCE } from './html';
import { PAGE_STATE_SCRIPT } from './pageState';

const STYLE = `
  ${PANEL_STYLE}
  ul { list-style: none; padding: 0; margin: 4px 0; }
  li { padding: 4px 0; }
  code { font-family: var(--vscode-editor-font-family); }
  li button { margin-left: 8px; }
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
export function renderDrafts(drafts: readonly DraftItem[], nonce?: string, flagsOf: FlagsOf = () => undefined): string {
  const csp = nonce ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`;
  const rows = drafts
    .map(
      (i) =>
        `<li${rowContextAttr(i.id, () => 'draft', flagsOf)}><code>${esc(i.id)}</code> ${esc(i.title)} <span class="muted">(${esc(i.type)}${i.parent ? `, under <code>${esc(i.parent)}</code>` : ''})</span>${nonce ? `<button class="btn btn-secondary" data-approve="${esc(i.id)}">Approve</button>` : ''}</li>`,
    )
    .join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>Beadweaver Drafts</title>
<style>${STYLE}</style></head>
<body>
<h1>Drafts (${drafts.length})</h1>
${drafts.length ? `<ul>${rows}</ul>` : '<p class="muted">No drafts. A bead labelled draft waits here until approved.</p>'}
${nonce ? `<script nonce="${esc(nonce)}">${SCRIPT}${PAGE_STATE_SCRIPT}</script>` : ''}
</body></html>`;
}
