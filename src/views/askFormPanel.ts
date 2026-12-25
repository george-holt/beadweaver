import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { Issue, IssueBackend } from '../backend/types';
import type { CapacityCost } from '../dispatch/capacityCost';
import { customerValueFor, isScopeAskQuestion, SCOPE_ASK_OPTIONS, SCOPE_OPTION_ADD, SCOPE_OPTION_DEFER, SCOPE_OPTION_DROP } from '../dispatch/conventions';
import { createFollowUp, FollowUpBackend } from '../dispatch/followUp';
import { PendingAsk } from '../dispatch/permissionBroker';
import { renderAskForm, renderPermissionForm, renderScopeAsk } from './askFormHtml';
import { MentionResolver, RESOLVE_NONE } from './beadMentions';
import { ASK_FORM_LATENCY, timedMessage } from '../metrics/catalogueLatency';
import { formDigest } from '../metrics/formLatency';
import { PaintChannel } from '../metrics/paintTrace';
import { ALLOW_SESSION, AskQuestion, PermissionAnswer, PermissionOffer, QuestionPick, answersFrom, prefixError } from './askPrompt';

export const ASK_FORM_VIEW_TYPE = 'beadweaver.askForm';

/** Every message the page posts that the panel acts on; each is timed or exempt (`ASK_FORM_LATENCY`; checked by test, bw-pupa). */
export const ASK_FORM_MESSAGES: readonly string[] = ['submit'];

const keyOf = (ask: PendingAsk): string => `${ask.beadId}\0${ask.toolUseId}`;

/** What a submit becomes: a value to resolve with, a refusal to show on the page, or nothing (not a submit). Async for
 * the Scope ask's Defer, which creates the follow-up bead before resolving. */
type CheckResult = { value: unknown } | { error: string } | undefined;
type Check = (message: { type?: unknown; [k: string]: unknown }) => CheckResult | Promise<CheckResult>;

/** What the Scope ask screen (bw-jmqz.6) needs: the bead (and its epic) it reads, and the follow-up it may create. */
export interface ScopeAskDeps {
  backend: Pick<IssueBackend, 'show'> & FollowUpBackend;
  /** The rate behind a plan bead's Bill shares (WhyHost.capacityCost, bw-erbt), so this screen shows the figure the decision screen does. Absent: no rate. */
  capacityCost?(issue: Issue): Promise<CapacityCost | undefined>;
}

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
  post: (message: unknown) => void = (m) => void this.paint.post(m);
  private paintChannel?: PaintChannel;
  /** View-build and paint spans for this tab (bw-tqzp); created on first use, after the panel exists. */
  private get paint(): PaintChannel {
    return (this.paintChannel ??= new PaintChannel('askForm', this.panel));
  }

  /**
   * One AskUserQuestion ask (bw-kahf), or, when `deps` is given and the ask is the single-question Scope shape
   * (bw-jmqz.6, `isScopeAskQuestion`), the decision-style screen (`renderScopeAsk`) instead of the plain form. Any
   * other ask, or no `deps`, keeps the plain form. `mentions` resolves the bead ids its text mentions, to pill them (bw-suxd.5).
   */
  static show(ask: PendingAsk, questions: AskQuestion[], deps?: ScopeAskDeps, mentions: MentionResolver = RESOLVE_NONE): Promise<Record<string, string> | undefined> {
    if (deps && questions.length === 1 && isScopeAskQuestion(questions[0])) {
      return AskFormPanel.showScope(ask, questions[0], deps);
    }
    return AskFormPanel.openFor(ask, (nonce) => renderAskForm(ask, questions, nonce, mentions), (m) => {
      const picks: QuestionPick[] = Array.isArray(m.picks)
        ? m.picks.map((p: { picked?: unknown; other?: unknown }) => ({ picked: strings(p?.picked), other: typeof p?.other === 'string' ? p.other : '' }))
        : [];
      const r = answersFrom(questions, picks);
      return 'error' in r ? r : { value: r.answers };
    }) as Promise<Record<string, string> | undefined>;
  }

  /**
   * The Scope ask's screen (bw-jmqz.6): customer value and the bill so far for `ask.beadId`, then the three fixed
   * options. `Add to this bead` and `Drop` answer with their own label and create nothing; `Defer to a new bead`
   * creates the follow-up (`followUp.ts`, carrying the customer value and "Deferred from <id> mid-work: <scope>")
   * and answers with its id.
   */
  private static async showScope(ask: PendingAsk, question: AskQuestion, deps: ScopeAskDeps): Promise<Record<string, string> | undefined> {
    const issue = await deps.backend.show(ask.beadId);
    const epic = issue.parent ? await deps.backend.show(issue.parent).catch(() => undefined) : undefined;
    const customerValue = customerValueFor(issue, epic);
    const capacityCost = await deps.capacityCost?.(issue).catch(() => undefined);
    return AskFormPanel.openFor(
      ask,
      (nonce) => renderScopeAsk(ask, question, issue, customerValue, nonce, capacityCost),
      async (m) => {
        const choice = typeof m.choice === 'string' ? m.choice : undefined;
        if (choice === SCOPE_OPTION_ADD || choice === SCOPE_OPTION_DROP) {
          return { value: { [question.question]: choice } };
        }
        if (choice === SCOPE_OPTION_DEFER) {
          const follow = await createFollowUp(deps.backend, {
            beadId: ask.beadId,
            epicId: issue.parent,
            priority: issue.priority,
            customerValue,
            reason: question.question,
            criteria: [],
            context: 'mid-work',
          });
          return { value: { [question.question]: follow.id } };
        }
        return { error: `Choose ${either(SCOPE_ASK_OPTIONS)}.` };
      },
    ) as Promise<Record<string, string> | undefined>;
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
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('askForm', m), void this.handleMessage(m)));
    this.panel.onDidDispose(() => {
      AskFormPanel.open.delete(keyOf(this.ask));
      this.resolve(undefined);
    });
    this.paint.setHtml(() => render(crypto.randomBytes(16).toString('hex')), formDigest(ask.beadId, 'ask'));
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; [k: string]: unknown } | undefined;
    if (m?.type !== 'submit') {
      return;
    }
    await timedMessage(ASK_FORM_LATENCY.submit, this.ask.beadId, async (clock) => {
      const r = await this.check(m);
      if (r === undefined || 'error' in r) {
        clock.discard(); // nothing was answered: the page asks the user to choose again
        if (r !== undefined) {
          this.post({ type: 'error', message: r.error });
        }
        return;
      }
      this.resolve(r.value);
      this.panel.dispose();
    });
  }
}
