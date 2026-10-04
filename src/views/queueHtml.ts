import { esc } from './html';
import { Queue, QueueEntry } from './queueModel';

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  h2 { font-size: 1.05em; margin: 18px 0 4px; border-bottom: 1px solid var(--vscode-panel-border); }
  ol, ul { padding-left: 1.6em; margin: 4px 0; }
  li { padding: 4px 0; }
  ul.reasons { list-style: disc; margin: 2px 0; }
  code { font-family: var(--vscode-editor-font-family); }
  .muted { color: var(--vscode-descriptionForeground); }
  .flag { color: var(--vscode-editorWarning-foreground); }
`;

const row = (e: QueueEntry): string =>
  `<code>${esc(e.id)}</code> ${esc(e.title)}<div class="muted">${esc(e.why)}</div>`;

/** Static page, no script: everything shown is data from the bead store, so nothing here may execute. */
export function renderQueue(queue: Queue): string {
  const eligible = queue.eligible.length
    ? `<ol>${queue.eligible.map((e) => `<li>${row(e)}</li>`).join('')}</ol>`
    : '<p class="muted">Nothing eligible to launch.</p>';
  const ineligible = queue.ineligible.length
    ? `<h2>Not eligible (${queue.ineligible.length})</h2>
<ul>${queue.ineligible
        .map(
          (e) =>
            `<li>${row(e)}${e.flagged ? '<div class="flag">needs acceptance criteria before it can be launched</div>' : ''}<ul class="reasons">${e.reasons
              .map((r) => `<li>${esc(r)}</li>`)
              .join('')}</ul></li>`,
        )
        .join('')}</ul>`
    : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>Beadweaver Queue</title>
<style>${STYLE}</style></head>
<body>
<h1>Queue</h1>
<h2>Eligible (${queue.eligible.length})</h2>
${eligible}
${ineligible}
</body></html>`;
}
