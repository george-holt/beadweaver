import { PendingAsk } from '../dispatch/permissionBroker';
import { AskQuestion } from './askPrompt';
import { esc, ZOOM_SOURCE } from './html';

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  fieldset { border: 1px solid var(--vscode-panel-border, var(--vscode-widget-border)); border-radius: 4px; margin: 14px 0; padding: 8px 12px 12px; }
  legend { padding: 0 4px; font-weight: 600; }
  .chip { display: inline-block; font-size: 0.85em; font-weight: normal; padding: 0 6px; margin-right: 6px; border: 1px solid var(--vscode-badge-background); border-radius: 8px; }
  label.option { display: block; padding: 6px 4px; border-radius: 3px; cursor: pointer; }
  label.option:hover { background: var(--vscode-list-hoverBackground); }
  .desc { display: block; margin-left: 24px; color: var(--vscode-descriptionForeground); }
  pre { margin: 4px 0 0 24px; padding: 6px 8px; font-family: var(--vscode-editor-font-family); background: var(--vscode-textCodeBlock-background); overflow-x: auto; }
  .other { display: flex; align-items: center; gap: 8px; margin: 6px 4px 0; }
  .other input { flex: 1; padding: 3px 6px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
  .muted { color: var(--vscode-descriptionForeground); }
  #error { color: var(--vscode-errorForeground); min-height: 1.4em; }
  #error:not(:empty)::before { content: '⚠ '; }
  button { padding: 4px 14px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; cursor: pointer; }
`;

/**
 * Webview glue: posts one `submit` with, per question in order, the ticked labels and the Other text. The extension
 * re-checks everything (`answersFrom`) and posts back `error` when the submission is refused. For a single-select,
 * typing an Other answer clears the radio and picking a radio clears the Other text, so at most one answer is sent.
 */
const SCRIPT = `
  const vscode = acquireVsCodeApi();
  ${ZOOM_SOURCE}
  const fields = [...document.querySelectorAll('fieldset[data-q]')];
  const error = document.getElementById('error');
  for (const f of fields) {
    const other = f.querySelector('input[data-other]');
    if (f.dataset.multi === 'true') {
      continue;
    }
    other.addEventListener('input', () => { if (other.value.trim() !== '') { for (const r of f.querySelectorAll('input[type=radio]')) { r.checked = false; } } });
    for (const r of f.querySelectorAll('input[type=radio]')) {
      r.addEventListener('change', () => { other.value = ''; });
    }
  }
  document.getElementById('form').addEventListener('submit', (e) => {
    e.preventDefault();
    error.textContent = '';
    const picks = fields.map((f) => ({
      picked: [...f.querySelectorAll('input[name]:checked')].map((i) => i.value),
      other: f.querySelector('input[data-other]').value,
    }));
    vscode.postMessage({ type: 'submit', picks });
  });
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'error') {
      error.textContent = String(e.data.message);
    }
  });
`;

function renderQuestion(q: AskQuestion, i: number): string {
  const type = q.multiSelect ? 'checkbox' : 'radio';
  const options = q.options
    .map(
      (o) =>
        `<label class="option"><input type="${type}" name="q${i}" value="${esc(o.label)}"> ${esc(o.label)}` +
        `${o.description ? `<span class="desc">${esc(o.description)}</span>` : ''}` +
        `${o.preview ? `<pre>${esc(o.preview)}</pre>` : ''}</label>`,
    )
    .join('');
  return `<fieldset data-q="${i}" data-multi="${q.multiSelect}">
<legend>${q.header ? `<span class="chip">${esc(q.header)}</span>` : ''}${esc(q.question)}</legend>
${q.multiSelect ? '<div class="muted">Choose any that apply.</div>' : ''}
${options}
<div class="other"><span>Other:</span><input type="text" data-other="${i}" aria-label="Other answer to ${esc(q.question)}"></div>
</fieldset>`;
}

/**
 * The answer form for one AskUserQuestion ask (bw-kahf): every question at once, a radio group for a single-select and
 * checkboxes for a multi-select, each option with its description and preview, and an Other field per question. All
 * session text is escaped; the one script is nonce-tagged.
 */
export function renderAskForm(ask: PendingAsk, questions: readonly AskQuestion[], nonce: string): string {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${esc(ask.beadId)} asks</title>
<style>${STYLE}</style></head>
<body>
<h1>${esc(ask.beadId)} asks</h1>
<p class="muted">The dispatched session is waiting for this answer. Closing this tab answers nothing; the question stays under Needs You.</p>
<form id="form">
${questions.map(renderQuestion).join('\n')}
<div id="error" role="alert"></div>
<button type="submit">Submit answer</button>
</form>
<script nonce="${esc(nonce)}">${SCRIPT}</script>
</body></html>`;
}
