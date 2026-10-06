import * as crypto from 'crypto';
import { execFile } from 'child_process';
import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../backend/types';
import { esc } from './html';
import { renderInbox } from './inboxHtml';
import { answerQuestion } from './inboxAnswer';
import { InboxCategory, InboxItem } from './inboxModel';
import type { StateOf } from './issuesListHtml';
import { messageFor } from './issuesTree';

export const INBOX_VIEW_TYPE = 'beadweaver.inbox';

/** Everything the panel touches outside itself, so tests can substitute each. */
export interface InboxDeps {
  load: () => Promise<Issue[]>;
  getBackend: () => IssueBackend | undefined;
  onChange: vscode.Event<void>;
  /** `git diff` of the branch against `main`; undefined when there is none to show. */
  readDiff: (branch: string) => Promise<string | undefined>;
  showText: (text: string) => Promise<void>;
  showError: (message: string) => void;
  /** The inbox over the beads just read; the caller supplies what decides `stalled`. */
  inbox: (issues: readonly Issue[]) => InboxCategory[];
  /** The dispatch state of a bead, for its context menu. */
  stateOf?: StateOf;
}

/** `git diff main...<branch>` as text. A branch name that could be read as an option is refused. */
export function gitBranchDiff(cwd: string): (branch: string) => Promise<string | undefined> {
  return (branch) =>
    new Promise((resolve) => {
      if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch)) {
        return resolve(undefined);
      }
      execFile('git', ['diff', `main...${branch}`, '--'], { cwd, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => resolve(err ? undefined : stdout));
    });
}

type State = { kind: 'inbox'; categories: InboxCategory[] } | { kind: 'message'; text: string };

/** The attention inbox in an editor tab. One per window; showing again focuses it. Re-reads on every change event. */
export class InboxPanel {
  static current: InboxPanel | undefined;
  readonly panel: vscode.WebviewPanel;
  private readonly listener: vscode.Disposable;
  private renderSeq = 0;
  /** What the tab currently shows: messages from the page are checked against this, never trusted. */
  private shown: InboxCategory[] = [];

  static show(deps: InboxDeps): InboxPanel {
    if (InboxPanel.current) {
      InboxPanel.current.panel.reveal();
      return InboxPanel.current;
    }
    return (InboxPanel.current = new InboxPanel(deps));
  }

  private constructor(private readonly deps: InboxDeps) {
    this.panel = vscode.window.createWebviewPanel(INBOX_VIEW_TYPE, 'Beadweaver Inbox', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    this.listener = deps.onChange(() => void this.render());
    this.panel.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    this.panel.onDidDispose(() => {
      this.listener.dispose();
      InboxPanel.current = undefined;
    });
    void this.render();
  }

  private item(kind: InboxCategory['kind'], id: string): InboxItem | undefined {
    return this.shown.find((c) => c.kind === kind)?.items.find((i) => i.id === id);
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; id?: unknown; text?: unknown } | undefined;
    if (!m || typeof m.id !== 'string') {
      return;
    }
    if (m.type === 'answer' && typeof m.text === 'string') {
      await this.answer(m.id, m.text);
    } else if (m.type === 'diff') {
      await this.diff(m.id);
    }
  }

  private async answer(id: string, text: string): Promise<void> {
    if (!this.item('needs-input', id)) {
      return this.deps.showError(`${id} is not waiting for an answer`);
    }
    try {
      const backend = this.deps.getBackend();
      if (!backend) {
        throw new Error('No folder is open');
      }
      await answerQuestion(backend, id, text);
    } catch (err) {
      return this.deps.showError(`Could not record the answer for ${id}: ${(err as Error).message}`);
    }
    await this.render([id]);
  }

  private async diff(id: string): Promise<void> {
    // The branch comes from the bead as last read, not from the page.
    const branch = this.item('ready-to-merge', id)?.branch;
    if (!branch) {
      return this.deps.showError(`${id} has no branch ready to merge`);
    }
    const diff = await this.deps.readDiff(branch);
    if (diff === undefined) {
      return this.deps.showError(`Could not read the diff of ${branch} against main`);
    }
    await this.deps.showText(diff === '' ? `No changes on ${branch} relative to main.` : diff);
  }

  private async render(clearDrafts: readonly string[] = []): Promise<void> {
    const seq = ++this.renderSeq;
    let state: State;
    try {
      state = { kind: 'inbox', categories: this.deps.inbox(await this.deps.load()) };
    } catch (err) {
      state = { kind: 'message', text: messageFor(err) };
    }
    // A slower, older read must not overwrite a newer one, nor write into a closed tab.
    if (seq === this.renderSeq && InboxPanel.current === this) {
      this.shown = state.kind === 'inbox' ? state.categories : [];
      this.panel.webview.html =
        state.kind === 'inbox'
          ? renderInbox(state.categories, crypto.randomBytes(16).toString('hex'), clearDrafts, this.deps.stateOf)
          : `<!DOCTYPE html><html><body style="font-family: var(--vscode-font-family); color: var(--vscode-foreground)"><p>${esc(state.text)}</p></body></html>`;
    }
  }
}
