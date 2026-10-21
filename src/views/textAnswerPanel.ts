import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { linkifyBeadIds, MentionResolver, RESOLVE_NONE } from './beadMentions';
import { BEAD_PILL_STYLE, esc, ZOOM_SOURCE } from './html';

export const TEXT_ANSWER_VIEW_TYPE = 'beadweaver.textAnswer';

/** A free-text answer to ask for (bw-wubr): the tab title, the label above the shown text, the text, a line on what happens next. */
export interface TextRequest {
  title: string;
  label: string;
  body: string;
  hint: string;
  /** The bead asking (bw-suxd.5): its own id in `body` stays plain text; every other known id is a pill. */
  beadId?: string;
}

/** Input needed… for `id`: the session's whole question, blocked criteria, or failed-verify text (an input box prompt cut it at 600 characters). */
export function inputNeededRequest(id: string, asked: { kind: string; text: string }): TextRequest {
  const label = asked.kind === 'question' ? 'The session asks' : asked.kind === 'blocked' ? 'Blocked — your call' : 'Verify failed';
  return {
    title: `Input needed: ${id}`,
    label,
    body: asked.text === '' ? '(the session left no text)' : asked.text,
    hint: 'Your answer resumes the same session in its worktree.',
    beadId: id,
  };
}

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  h2 { font-size: 1em; margin: 14px 0 4px; }
  .body { white-space: pre-wrap; overflow-wrap: anywhere; padding: 8px 12px; border-left: 3px solid var(--vscode-textBlockQuote-border); background: var(--vscode-textBlockQuote-background); }
  .muted { color: var(--vscode-descriptionForeground); }
  textarea { width: 100%; box-sizing: border-box; min-height: 8em; margin-top: 4px; padding: 6px; font-family: var(--vscode-font-family); color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); resize: vertical; }
  #error { color: var(--vscode-errorForeground); min-height: 1.4em; }
  #error:not(:empty)::before { content: '⚠ '; }
  ${BEAD_PILL_STYLE}
  button { padding: 4px 14px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; cursor: pointer; }
`;

/** Webview glue: Submit (or Ctrl+Enter) posts the text; the extension refuses a blank one and posts back `error`. */
const SCRIPT = `
  const vscode = acquireVsCodeApi();
  ${ZOOM_SOURCE}
  const error = document.getElementById('error');
  const text = document.getElementById('answer');
  const submit = () => { error.textContent = ''; vscode.postMessage({ type: 'submit', text: text.value }); };
  document.getElementById('form').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); } });
  text.focus();
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'error') {
      error.textContent = String(e.data.message);
    }
  });
`;

/** The page: the request's text in full (escaped, line breaks kept, other beads' ids pilled) above a multi-line answer box. */
export function renderTextAnswer(req: TextRequest, nonce: string, resolve: MentionResolver = RESOLVE_NONE): string {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${esc(req.title)}</title>
<style>${STYLE}</style></head>
<body>
<h1>${esc(req.title)}</h1>
<h2>${esc(req.label)}</h2>
<div class="body">${linkifyBeadIds(req.body, resolve, req.beadId)}</div>
<form id="form">
<h2><label for="answer">Your answer</label></h2>
<textarea id="answer"></textarea>
<p class="muted">${esc(req.hint)} Ctrl+Enter sends. Closing this tab sends nothing.</p>
<div id="error" role="alert"></div>
<button type="submit">Send</button>
</form>
<script nonce="${esc(nonce)}">${SCRIPT}</script>
</body></html>`;
}

/** One editor tab per request title: resolves with the trimmed text on Send, undefined when closed. Showing the same title again reveals it. */
export class TextAnswerPanel {
  private static readonly open = new Map<string, TextAnswerPanel>();
  readonly panel: vscode.WebviewPanel;
  readonly answered: Promise<string | undefined>;
  private resolve!: (text: string | undefined) => void;
  /** Public for tests: what the panel sends to the page. */
  post: (message: unknown) => void = (m) => void this.panel.webview.postMessage(m);

  static show(req: TextRequest, mentions: MentionResolver = RESOLVE_NONE): Promise<string | undefined> {
    const existing = TextAnswerPanel.open.get(req.title);
    if (existing) {
      existing.panel.reveal();
      return existing.answered;
    }
    const p = new TextAnswerPanel(req, mentions);
    TextAnswerPanel.open.set(req.title, p);
    return p.answered;
  }

  static of(title: string): TextAnswerPanel | undefined {
    return TextAnswerPanel.open.get(title);
  }

  static disposeAll(): void {
    for (const p of [...TextAnswerPanel.open.values()]) {
      p.panel.dispose();
    }
  }

  private constructor(
    private readonly req: TextRequest,
    mentions: MentionResolver,
  ) {
    this.answered = new Promise((r) => (this.resolve = r));
    this.panel = vscode.window.createWebviewPanel(TEXT_ANSWER_VIEW_TYPE, req.title, vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
    this.panel.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    this.panel.onDidDispose(() => {
      TextAnswerPanel.open.delete(this.req.title);
      this.resolve(undefined);
    });
    this.panel.webview.html = renderTextAnswer(req, crypto.randomBytes(16).toString('hex'), mentions);
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; text?: unknown } | undefined;
    if (m?.type !== 'submit') {
      return;
    }
    const text = typeof m.text === 'string' ? m.text.trim() : '';
    if (text === '') {
      this.post({ type: 'error', message: 'Type an answer.' });
      return;
    }
    this.resolve(text);
    this.panel.dispose();
  }
}
