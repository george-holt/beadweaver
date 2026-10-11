import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { PendingAsk } from '../dispatch/permissionBroker';
import { renderAskForm, renderPermissionForm } from './askFormHtml';
import { ALLOW_SESSION, AskQuestion, PermissionAnswer, PermissionOffer, QuestionPick, answersFrom, prefixError } from './askPrompt';

export const ASK_FORM_VIEW_TYPE = 'beadweaver.askForm';

const keyOf = (ask: PendingAsk): string => `${ask.beadId}\0${ask.toolUseId}`;

/** What a submit becomes: a value to resolve with, a refusal to show on the page, or nothing (not a submit). */
type Check = (message: { type?: unknown; [k: string]: unknown }) => { value: unknown } | { error: string } | undefined;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const either = (labels: readonly string[]): string => (labels.length <= 2 ? labels.join(' or ') : `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`);

/**
 * One editor tab per pending ask: an AskUserQuestion's questions (bw-kahf) or a permission ask's choices (bw-wubr).
 * Resolves with the answer on a valid submit, or undefined when the tab is closed or the ask stops pending. Asking again
 * for an open ask reveals its tab and shares its result. What the page submits is re-checked, never trusted.
 */
export class AskFormPanel {
  private static readonly open = new Map<string, AskFormPanel>();
  readonly panel: vscode.WebviewPanel;
  readonly answered: Promise<unknown>;
  private resolve!: (value: unknown) => void;
  /** Public for tests: what the panel sends to the page. */
  post: (message: unknown) => void = (m) => void this.panel.webview.postMessage(m);

  static show(ask: PendingAsk, questions: AskQuestion[]): Promise<Record<string, string> | undefined> {
    return AskFormPanel.openFor(ask, (nonce) => renderAskForm(ask, questions, nonce), (m) => {
      const picks: QuestionPick[] = Array.isArray(m.picks)
        ? m.picks.map((p: { picked?: unknown; other?: unknown }) => ({ picked: strings(p?.picked), other: typeof p?.other === 'string' ? p.other : '' }))
        : [];
      const r = answersFrom(questions, picks);
      return 'error' in r ? r : { value: r.answers };
    }) as Promise<Record<string, string> | undefined>;
  }

  /** The permission form (bw-wubr): the choice, and for a session grant the trimmed, non-blank prefixes that pass `prefixError`. */
  static showPermission(ask: PendingAsk, offer: PermissionOffer): Promise<PermissionAnswer | undefined> {
    return AskFormPanel.openFor(ask, (nonce) => renderPermissionForm(ask, offer, nonce), (m) => {
      const choice = typeof m.choice === 'string' && offer.choices.includes(m.choice) ? m.choice : undefined;
      if (choice === undefined) {
        return { error: `Choose ${either(offer.choices)}.` };
      }
      if (choice !== ALLOW_SESSION) {
        return { value: { choice } };
      }
      const prefixes = strings(m.prefixes).map((p) => p.trim()).filter((p) => p !== '');
      const error = prefixError(String(ask.input.command ?? ''), prefixes);
      return error ? { error } : { value: { choice, prefixes } };
    }) as Promise<PermissionAnswer | undefined>;
  }

  private static openFor(ask: PendingAsk, render: (nonce: string) => string, check: Check): Promise<unknown> {
    const existing = AskFormPanel.open.get(keyOf(ask));
    if (existing) {
      existing.panel.reveal();
      return existing.answered;
    }
    const p = new AskFormPanel(ask, render, check);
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
    render: (nonce: string) => string,
    private readonly check: Check,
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
    this.panel.webview.html = render(crypto.randomBytes(16).toString('hex'));
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; [k: string]: unknown } | undefined;
    if (m?.type !== 'submit') {
      return;
    }
    const r = this.check(m);
    if (r === undefined) {
      return;
    }
    if ('error' in r) {
      this.post({ type: 'error', message: r.error });
      return;
    }
    this.resolve(r.value);
    this.panel.dispose();
  }
}
