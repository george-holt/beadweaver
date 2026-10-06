import { InboxCategory, InboxItem } from './inboxModel';
import { contextAttr } from './beadContext';
import { esc, ZOOM_SOURCE } from './html';
import type { StateOf } from './issuesListHtml';

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  h2 { font-size: 1.05em; margin: 18px 0 4px; border-bottom: 1px solid var(--vscode-panel-border); }
  ul { list-style: none; padding: 0; margin: 4px 0; }
  li { padding: 4px 0; }
  code { font-family: var(--vscode-editor-font-family); }
  pre { white-space: pre-wrap; word-break: break-word; font-family: inherit; margin: 2px 0; }
  .muted { color: var(--vscode-descriptionForeground); }
  textarea { display: block; width: 100%; box-sizing: border-box; min-height: 3.5em; margin: 4px 0; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); font-family: inherit; }
  button { padding: 3px 10px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; cursor: pointer; }
`;

/**
 * Webview glue: posts `answer` and `diff` messages to the extension, which re-checks every id against
 * the live inbox. Unsent answers are kept in the webview's saved state so a refresh (any bd change)
 * does not wipe what the human is typing; the host lists the ids it just recorded in `data-clear`.
 */
const SCRIPT = `
  const vscode = acquireVsCodeApi();
  const state = Object.assign({ drafts: {} }, vscode.getState());
  ${ZOOM_SOURCE}
  const save = () => vscode.setState(keepZoom(vscode, state));
  for (const id of (document.body.dataset.clear || '').split(',')) delete state.drafts[id];
  save();
  for (const ta of document.querySelectorAll('textarea[data-answer-for]')) {
    const id = ta.dataset.answerFor;
    if (state.drafts[id]) ta.value = state.drafts[id];
    ta.addEventListener('input', () => { state.drafts[id] = ta.value; save(); });
  }
  for (const b of document.querySelectorAll('button[data-send]')) {
    b.addEventListener('click', () => {
      const id = b.dataset.send;
      const ta = [...document.querySelectorAll('textarea[data-answer-for]')].find((t) => t.dataset.answerFor === id);
      vscode.postMessage({ type: 'answer', id, text: ta ? ta.value : '' });
    });
  }
  for (const b of document.querySelectorAll('button[data-diff]')) {
    b.addEventListener('click', () => vscode.postMessage({ type: 'diff', id: b.dataset.diff }));
  }
`;

function controls(kind: InboxCategory['kind'], i: InboxItem, interactive: boolean): string {
  if (!interactive) {
    return '';
  }
  if (kind === 'needs-input') {
    return `<textarea data-answer-for="${esc(i.id)}" aria-label="Answer for ${esc(i.id)}" placeholder="Your answer"></textarea><button data-send="${esc(i.id)}">Send answer</button>`;
  }
  if (kind === 'ready-to-merge' && i.branch) {
    return `<button data-diff="${esc(i.id)}">Open diff</button>`;
  }
  return '';
}

function category(c: InboxCategory, interactive: boolean, stateOf: StateOf): string {
  const items = c.items.length
    ? `<ul>${c.items
        .map(
          (i) =>
            `<li${contextAttr(i.id, stateOf(i.id))}><code>${esc(i.id)}</code> ${esc(i.title)}${i.branch ? ` <span class="muted">(<code>${esc(i.branch)}</code>)</span>` : ''}<pre>${esc(i.detail)}</pre>${controls(c.kind, i, interactive)}</li>`,
        )
        .join('')}</ul>`
    : '<p class="muted">None.</p>';
  return `<h2>${esc(c.label)} (${c.items.length})</h2>\n${items}`;
}

/**
 * Given a nonce, the page has an answer box per needs-input item and an open-diff button per
 * ready-to-merge item with a branch, and one nonce-tagged script; `clearDrafts` names answers just
 * recorded. Without a nonce it is a static, script-free page. Everything shown is data from the
 * bead store, so all of it is escaped and nothing but that one script may execute.
 */
export function renderInbox(categories: readonly InboxCategory[], nonce?: string, clearDrafts: readonly string[] = [], stateOf: StateOf = () => undefined): string {
  const any = categories.some((c) => c.items.length > 0);
  const csp = nonce ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>Beadweaver Attention Inbox</title>
<style>${STYLE}</style></head>
<body${clearDrafts.length ? ` data-clear="${esc(clearDrafts.join(','))}"` : ''}>
<h1>Attention inbox</h1>
${any ? '' : '<p class="muted">Nothing needs your attention.</p>'}
${categories.map((c) => category(c, nonce !== undefined, stateOf)).join('\n')}
${nonce ? `<script nonce="${esc(nonce)}">${SCRIPT}</script>` : ''}
</body></html>`;
}
