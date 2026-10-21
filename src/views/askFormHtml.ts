import { Issue } from '../backend/types';
import { PendingAsk } from '../dispatch/permissionBroker';
import { billSection, customerValueSection } from './decisionHtml';
import { AskQuestion, PermissionOffer } from './askPrompt';
import { linkifyBeadIds, MentionResolver, RESOLVE_NONE } from './beadMentions';
import { esc, PANEL_STYLE, ZOOM_SOURCE } from './html';

const STYLE = `
  ${PANEL_STYLE}
  fieldset { border: 1px solid var(--vscode-panel-border, var(--vscode-widget-border)); border-radius: var(--r-menu-item); margin: 14px 0; padding: 8px 12px 12px; }
  legend { padding: 0 4px; font-weight: 600; }
  label.option { display: block; padding: 6px 4px; border-radius: var(--r-button); cursor: pointer; }
  label.option:hover { background: var(--vscode-list-hoverBackground); }
  .desc { display: block; margin-left: 24px; color: var(--vscode-descriptionForeground); }
  pre { margin: 4px 0 0 24px; padding: 6px 8px; font-family: var(--vscode-editor-font-family); background: var(--vscode-textCodeBlock-background); overflow-x: auto; }
  .other { display: flex; align-items: center; gap: 8px; margin: 6px 4px 0; }
  .other input { flex: 1; padding: 3px 6px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
  #error { color: var(--vscode-errorForeground); min-height: 1.4em; }
  #error:not(:empty)::before { content: '⚠ '; }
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

/** One question; its question and option text pill every other bead id `resolve` knows (bw-suxd.5), the asking bead's own staying plain. */
function renderQuestion(q: AskQuestion, i: number, resolve: MentionResolver, selfId: string): string {
  const text = (value: string): string => linkifyBeadIds(value, resolve, selfId);
  const type = q.multiSelect ? 'checkbox' : 'radio';
  const options = q.options
    .map(
      (o) =>
        `<label class="option"><input type="${type}" name="q${i}" value="${esc(o.label)}"> ${text(o.label)}` +
        `${o.description ? `<span class="desc">${text(o.description)}</span>` : ''}` +
        `${o.preview ? `<pre>${text(o.preview)}</pre>` : ''}</label>`,
    )
    .join('');
  return `<fieldset data-q="${i}" data-multi="${q.multiSelect}">
<legend>${q.header ? `<span class="chip">${esc(q.header)}</span>` : ''}${text(q.question)}</legend>
${q.multiSelect ? '<div class="muted">Choose any that apply.</div>' : ''}
${options}
<div class="other"><span>Other:</span><input type="text" data-other="${i}" aria-label="Other answer to ${esc(q.question)}"></div>
</fieldset>`;
}

/**
 * The answer form for one AskUserQuestion ask (bw-kahf): every question at once, a radio group for a single-select and
 * checkboxes for a multi-select, each option with its description and preview, and an Other field per question. All
 * session text is escaped, other beads' ids pilled; the one script is nonce-tagged.
 */
export function renderAskForm(ask: PendingAsk, questions: readonly AskQuestion[], nonce: string, resolve: MentionResolver = RESOLVE_NONE): string {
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
${questions.map((q, i) => renderQuestion(q, i, resolve, ask.beadId)).join('\n')}
<div id="error" role="alert"></div>
<button type="submit" class="btn btn-primary">Submit answer</button>
</form>
<script nonce="${esc(nonce)}">${SCRIPT}</script>
</body></html>`;
}

/** Webview glue for the Scope ask (bw-jmqz.6): posts one `submit` with the chosen option label. */
const SCOPE_SCRIPT = `
  const vscode = acquireVsCodeApi();
  ${ZOOM_SOURCE}
  const error = document.getElementById('error');
  document.getElementById('form').addEventListener('submit', (e) => {
    e.preventDefault();
    error.textContent = '';
    const chosen = document.querySelector('input[name=choice]:checked');
    vscode.postMessage({ type: 'submit', choice: chosen ? chosen.value : undefined });
  });
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'error') {
      error.textContent = String(e.data.message);
    }
  });
`;

/**
 * The Scope ask's screen (bw-jmqz.6, `.claude/commands/bw-dispatch.md`): a dispatched session that finds mid-work
 * scope asks one AskUserQuestion of this fixed shape (`isScopeAskQuestion`), stating the scope in the question text.
 * The ask form recognises it and opens this screen instead of the plain form, so the human judges the fork with the
 * customer value and the bill so far in view, the same sections the decision screen shows at Merge and at Stuck
 * (decisionHtml.ts's `customerValueSection`/`billSection`, reused here rather than through `DecisionPanel` itself:
 * that class re-derives its state from the bead's dispatch label on every change event, which has no "mid-work ask
 * pending" state to key off of).
 */
export function renderScopeAsk(ask: PendingAsk, question: AskQuestion, issue: Issue, customerValue: string | undefined, nonce: string): string {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';`;
  const options = question.options
    .map(
      (o) =>
        `<label class="option"><input type="radio" name="choice" value="${esc(o.label)}"> ${esc(o.label)}` +
        `${o.description ? `<span class="desc">${esc(o.description)}</span>` : ''}</label>`,
    )
    .join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${esc(ask.beadId)} found more scope</title>
<style>${STYLE}</style></head>
<body>
<h1>${esc(ask.beadId)} found more scope</h1>
<p class="muted">The dispatched session is waiting for this answer. Closing this tab answers nothing; the question stays under Needs You.</p>
${customerValueSection(customerValue)}
${billSection(issue)}
<form id="form">
<fieldset><legend>${esc(question.question)}</legend>${options}</fieldset>
<div id="error" role="alert"></div>
<button type="submit" class="btn btn-primary">Decide</button>
</form>
<script nonce="${esc(nonce)}">${SCOPE_SCRIPT}</script>
</body></html>`;
}

/**
 * Webview glue for a permission ask (bw-wubr): posts one `submit` with the chosen label and the prefix fields' values.
 * The prefix fields are enabled only while "Allow for this session" is chosen; the extension re-checks them (`prefixError`).
 */
const PERMISSION_SCRIPT = `
  const vscode = acquireVsCodeApi();
  ${ZOOM_SOURCE}
  const error = document.getElementById('error');
  const prefixes = [...document.querySelectorAll('input[data-prefix]')];
  const sync = () => {
    const chosen = document.querySelector('input[name=choice]:checked');
    const on = !!chosen && chosen.value === 'Allow for this session';
    for (const p of prefixes) { p.disabled = !on; }
    const box = document.getElementById('prefixes');
    if (box) { box.classList.toggle('off', !on); }
  };
  for (const r of document.querySelectorAll('input[name=choice]')) { r.addEventListener('change', sync); }
  sync();
  document.getElementById('form').addEventListener('submit', (e) => {
    e.preventDefault();
    error.textContent = '';
    const chosen = document.querySelector('input[name=choice]:checked');
    vscode.postMessage({ type: 'submit', choice: chosen ? chosen.value : undefined, prefixes: prefixes.map((p) => p.value) });
  });
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'error') {
      error.textContent = String(e.data.message);
    }
  });
`;

const CHOICE_HELP: Record<string, string> = {
  'Allow once': 'Run this call. The session asks again next time.',
  'Allow for this session': 'Run it, and let the session run commands starting with the prefixes below without asking, until it ends.',
  Deny: 'Refuse. The session is told not to retry and hands off needs-input naming it.',
};

/**
 * The answer form for one permission ask (bw-wubr): the whole command (or file, or input) unshortened, one radio per choice
 * (the preselected one checked) and, for a shell, one editable field per session prefix. All session text is escaped.
 */
export function renderPermissionForm(ask: PendingAsk, offer: PermissionOffer, nonce: string): string {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';`;
  const { command, file_path: file } = ask.input;
  const what = typeof command === 'string' ? command : typeof file === 'string' ? file : JSON.stringify(ask.input, null, 2);
  const choices = offer.choices
    .map(
      (c) =>
        `<label class="option"><input type="radio" name="choice" value="${esc(c)}"${c === offer.preselect ? ' checked' : ''}> ${esc(c)}` +
        `${CHOICE_HELP[c] ? `<span class="desc">${esc(CHOICE_HELP[c])}</span>` : ''}</label>`,
    )
    .join('');
  const prefixes =
    offer.prefixes.length === 0
      ? ''
      : `<fieldset id="prefixes"><legend>Session prefixes</legend>
<div class="muted">One rule per command in the line. Each must be the start of a command; clear a field to leave it out.</div>
${offer.prefixes.map((p, i) => `<div class="other"><input type="text" data-prefix="${i}" value="${esc(p)}" aria-label="Session prefix ${i + 1}"><span class="muted">…</span></div>`).join('')}
</fieldset>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${esc(ask.beadId)} asks</title>
<style>${STYLE} #prefixes.off { opacity: 0.5; } body > pre { margin-left: 0; white-space: pre-wrap; overflow-wrap: anywhere; }</style></head>
<body>
<h1>${esc(ask.beadId)} wants to run ${esc(ask.toolName)}</h1>
<p class="muted">The dispatched session is waiting for this answer. Closing this tab answers nothing; the ask stays under Needs You.</p>
<pre>${esc(what)}</pre>
<form id="form">
<fieldset><legend>Answer</legend>${choices}</fieldset>
${prefixes}
<div id="error" role="alert"></div>
<button type="submit" class="btn btn-primary">Send answer</button>
</form>
<script nonce="${esc(nonce)}">${PERMISSION_SCRIPT}</script>
</body></html>`;
}
