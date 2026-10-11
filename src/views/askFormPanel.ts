import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { PendingAsk } from '../dispatch/permissionBroker';
import { renderAskForm } from './askFormHtml';
import { AskQuestion, QuestionPick, answersFrom } from './askPrompt';

export const ASK_FORM_VIEW_TYPE = 'beadweaver.askForm';

const keyOf = (ask: PendingAsk): string => `${ask.beadId}\0${ask.toolUseId}`;

/**
 * One editor tab per pending AskUserQuestion ask (bw-kahf): resolves with the answers on a valid submit, or undefined
 * when the tab is closed or the ask stops pending. Asking again for an open ask reveals its tab and shares its result.
 * What the page submits is re-checked by `answersFrom`, never trusted.
 */
export class AskFormPanel {
  private static readonly open = new Map<string, AskFormPanel>();
  readonly panel: vscode.WebviewPanel;
  readonly answered: Promise<Record<string, string> | undefined>;
  private resolve!: (answers: Record<string, string> | undefined) => void;
  /** Public for tests: what the panel sends to the page. */
  post: (message: unknown) => void = (m) => void this.panel.webview.postMessage(m);

  static show(ask: PendingAsk, questions: AskQuestion[]): Promise<Record<string, string> | undefined> {
    const existing = AskFormPanel.open.get(keyOf(ask));
    if (existing) {
      existing.panel.reveal();
      return existing.answered;
    }
    const p = new AskFormPanel(ask, questions);
    AskFormPanel.open.set(keyOf(ask), p);
    return p.answered;
  }

  static of(ask: PendingAsk): AskFormPanel | undefined {
    return AskFormPanel.open.get(keyOf(ask));
  }

  /** Close the forms of asks that are no longer pending (answered elsewhere, or their session went away). */
  static closeGone(pending: readonly PendingAsk[]): void {
    const keys = new Set(pending.map(keyOf));
    for (const [k, p] of AskFormPanel.open) {
      if (!keys.has(k)) {
        p.panel.dispose();
      }
    }
  }

  static disposeAll(): void {
    for (const p of [...AskFormPanel.open.values()]) {
      p.panel.dispose();
    }
  }

  private constructor(
    private readonly ask: PendingAsk,
    private readonly questions: AskQuestion[],
  ) {
    this.answered = new Promise((r) => (this.resolve = r));
    this.panel = vscode.window.createWebviewPanel(ASK_FORM_VIEW_TYPE, `${ask.beadId} asks`, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    this.panel.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    this.panel.onDidDispose(() => {
      AskFormPanel.open.delete(keyOf(this.ask));
      this.resolve(undefined);
    });
    this.panel.webview.html = renderAskForm(ask, questions, crypto.randomBytes(16).toString('hex'));
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; picks?: unknown } | undefined;
    if (m?.type !== 'submit') {
      return;
    }
    const picks: QuestionPick[] = Array.isArray(m.picks)
      ? m.picks.map((p: { picked?: unknown; other?: unknown }) => ({
          picked: Array.isArray(p?.picked) ? p.picked.filter((x): x is string => typeof x === 'string') : [],
          other: typeof p?.other === 'string' ? p.other : '',
        }))
      : [];
    const r = answersFrom(this.questions, picks);
    if ('error' in r) {
      this.post({ type: 'error', message: r.error });
      return;
    }
    this.resolve(r.answers);
    this.panel.dispose();
  }
}
