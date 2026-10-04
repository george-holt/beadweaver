import { InboxCategory } from './inboxModel';
import { esc } from './html';

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  h2 { font-size: 1.05em; margin: 18px 0 4px; border-bottom: 1px solid var(--vscode-panel-border); }
  ul { list-style: none; padding: 0; margin: 4px 0; }
  li { padding: 4px 0; }
  code { font-family: var(--vscode-editor-font-family); }
  pre { white-space: pre-wrap; word-break: break-word; font-family: inherit; margin: 2px 0; }
  .muted { color: var(--vscode-descriptionForeground); }
`;

function category(c: InboxCategory): string {
  const items = c.items.length
    ? `<ul>${c.items
        .map(
          (i) =>
            `<li><code>${esc(i.id)}</code> ${esc(i.title)}${i.branch ? ` <span class="muted">(<code>${esc(i.branch)}</code>)</span>` : ''}<pre>${esc(i.detail)}</pre></li>`,
        )
        .join('')}</ul>`
    : '<p class="muted">None.</p>';
  return `<h2>${esc(c.label)} (${c.items.length})</h2>\n${items}`;
}

/** Static page, no script: everything shown is data from the bead store, so nothing here may execute. */
export function renderInbox(categories: readonly InboxCategory[]): string {
  const any = categories.some((c) => c.items.length > 0);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>Beadweaver Attention Inbox</title>
<style>${STYLE}</style></head>
<body>
<h1>Attention inbox</h1>
${any ? '' : '<p class="muted">Nothing needs your attention.</p>'}
${categories.map(category).join('\n')}
</body></html>`;
}
