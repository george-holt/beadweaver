import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { PaintChannel } from '../metrics/paintTrace';
import { modelReader, stateDigestFor, stateModelUpdate, stateUnchanged } from '../metrics/stateLatency';
import { DispatchStore } from '../dispatch/store';
import type { FolderState } from '../backend/folderState';
import { StripHostMessage, WELCOME_COMMAND, buildStripView } from './dispatchStripModel';
import { esc } from './html';
import { VIEW_ENTRIES } from './viewsTree';
import { messageFor } from './backendMessages';
import { PostGate } from './postGate';
import { AskSource } from './dispatchTrees';
import { activeBeadsNeedsYouCount, type NeedsYouChild } from './needsYouModel';
import type { GuardFrictionAlert } from '../metrics/guardFriction';
import type { CapacityAsk } from '../dispatch/capacityGate';

export const DISPATCH_STRIP_VIEW_ID = 'beadweaver.dispatchStrip';

export interface DispatchStripDeps {
  store: DispatchStore;
  /** The extension's root: the page's script and stylesheet are `dist/webview/strip.*` under it. */
  extensionUri: vscode.Uri;
  /** Pending asks and the guard-friction alert, so the strip's "need you" is the sidebar group's count (bw-hfze.3). */
  asks?: AskSource;
  friction?: () => GuardFrictionAlert | undefined;
  /** The wait queue's capacity ask (bw-yjdk.4): one Needs You row, so it counts here too. */
  capacityAsk?: () => CapacityAsk | undefined;
  /** Beads held at the Launch gate (bw-uvke.12), counted as Needs You rows. */
  launchRows?: () => readonly NeedsYouChild[];
  /** The search box's Search (bw-fffn): runs the text through `runBeadSearch`. */
  search?: (text: string) => Promise<void> | void;
  /** What the workspace folder is (bw-feqw); anything but `ready` shows the setup welcome in place of the counts. */
  folderState?: () => FolderState;
}

/** The mini dispatch bar at the top of the Beadweaver container (handoff surface 2.1). */
export class DispatchStripProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  /** What the page was last sent. */
  posted: StripHostMessage | undefined;
  private view: vscode.WebviewView | undefined;
  /** View-build and paint spans for the strip (bw-tqzp). */
  private paint: PaintChannel | undefined;
  private ready = false;
  /** The setup welcome last posted, so it is sent once per state and the counts resume when the folder is ready. */
  private postedSetup: Exclude<FolderState, 'ready'> | undefined;
  private readonly gate = new PostGate<StripHostMessage>();
  private readonly subscription: { dispose(): void };

  constructor(private readonly deps: DispatchStripDeps) {
    const storeSub = deps.store.onDidChange(() => this.post());
    const asksSub = deps.asks?.onDidChange(() => this.post());
    this.subscription = { dispose: () => (storeSub.dispose(), asksSub?.()) };
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    const root = vscode.Uri.joinPath(this.deps.extensionUri, 'dist', 'webview');
    this.view = view;
    this.ready = false;
    view.webview.options = { enableScripts: true, localResourceRoots: [root] };
    this.paint = new PaintChannel('dispatchStrip', view);
    this.paint.setHtml(() => this.html(view.webview, root));
    view.webview.onDidReceiveMessage((m) => (logWebviewMessage('dispatchStrip', m), void this.handleMessage(m)));
    view.onDidDispose(() => {
      this.paint = undefined;
      this.view = undefined;
      this.ready = false;
    });
  }

  private html(web: vscode.Webview, root: vscode.Uri): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const asset = (name: string) => esc(web.asWebviewUri(vscode.Uri.joinPath(root, name)).toString());
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${web.cspSource}; font-src ${web.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset('codicon.css')}">
<link rel="stylesheet" href="${asset('strip.css')}">
</head><body><div id="root"></div><script nonce="${nonce}" src="${asset('strip.js')}"></script></body></html>`;
  }

  /** Send the page the current counts (or why there are none). Quiet until the page has said it is ready. */
  private post(): void {
    if (!this.ready || !this.view) {
      return;
    }
    const folder = this.deps.folderState?.() ?? 'ready';
    if (folder !== 'ready') {
      // Not set up (bw-feqw): the welcome replaces the counts, and is posted once per state.
      if (this.postedSetup !== folder) {
        this.postedSetup = folder;
        const setup: StripHostMessage = { type: 'setup', state: folder };
        this.posted = setup;
        void this.view.webview.postMessage(setup);
      }
      return;
    }
    if (this.postedSetup) {
      // Set up since the welcome was shown: the model's message must go out even if the gate saw it before.
      this.postedSetup = undefined;
      this.gate.reset();
    }
    const { model, error } = this.deps.store;
    // Only a change is posted, and a failed read keeps the last good counts on the page, marked stale (bw-mysd.2).
    const message = this.gate.next(
      model ? { type: 'strip', view: buildStripView(model, Date.now(), activeBeadsNeedsYouCount(model, this.deps.asks?.pending() ?? [], this.deps.friction?.(), this.deps.capacityAsk?.(), this.deps.launchRows?.())) } : undefined,
      error,
      messageFor,
      (text) => ({ type: 'message', text }),
      (good, text) => (good.type === 'strip' ? { ...good, stale: text } : good),
    );
    if (!message && model) {
      // Nothing changed on the strip: it already shows a model that holds any state action's result (bw-pjwd.5).
      const read = modelReader(model.items);
      this.paint?.whenSettled(() => stateUnchanged('dispatchStrip', read));
    }
    if (message) {
      this.posted = message;
      // The strip shows counts, so it "shows" a bead's new state when the message was built from a model that holds it (bw-pjwd.5).
      const read = modelReader(model?.items);
      if (message.type === 'strip') {
        stateModelUpdate('dispatchStrip', read);
      }
      void (this.paint ? this.paint.post(message, message.type === 'strip' ? stateDigestFor(read) : undefined) : this.view.webview.postMessage(message));
    }
  }

  /** True once the sidebar has resolved the strip's view: the strip is a view of a state action then (bw-pjwd.5). */
  get resolved(): boolean {
    return this.view !== undefined;
  }

  /** Whether the strip's view is showing (the sidebar container is open and not collapsed). */
  get visible(): boolean {
    return this.view?.visible ?? false;
  }

  /** Public for tests: a webview cannot be driven from the extension host. The strip starts and opens nothing (bw-zqwg, bw-qenv): the page only says `ready`. */
  async handleMessage(message: unknown): Promise<void> {
    const type = (message as { type?: unknown } | null | undefined)?.type;
    if (type === 'ready') {
      this.ready = true;
      this.gate.reset();
      this.postedSetup = undefined;
      this.post();
    } else if (type === 'setup') {
      // The welcome's button (bw-feqw): the only way the strip opens the setup page; nothing opens uninvited.
      await vscode.commands.executeCommand('beadweaver.chooseSetup');
    } else if (type === 'open') {
      // The open-panel row (bw-zatx): only a VIEW_ENTRIES command runs, whatever the page sends.
      const command = (message as { command?: unknown }).command;
      if (command === WELCOME_COMMAND || VIEW_ENTRIES.some((e) => e.command === command)) {
        await vscode.commands.executeCommand(command as string);
      }
    } else if (type === 'search') {
      // The search box (bw-fffn): the page sends the pasted text; the host decides what it finds and opens.
      const text = (message as { text?: unknown }).text;
      if (typeof text === 'string') {
        await this.deps.search?.(text);
      }
    }
  }

  dispose(): void {
    this.subscription.dispose();
  }
}
