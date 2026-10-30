import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { DispatchStore } from '../dispatch/store';
import type { SlingProgressBroadcaster } from '../dispatch/slingProgress';
import { StripHostMessage, buildStripView } from './dispatchStripModel';
import { esc } from './html';
import { messageFor } from './backendMessages';

export const DISPATCH_STRIP_VIEW_ID = 'beadweaver.dispatchStrip';

export interface DispatchStripDeps {
  store: DispatchStore;
  /** The extension's root: the page's script and stylesheet are `dist/webview/strip.*` under it. */
  extensionUri: vscode.Uri;
  /** Runs a `beadweaver.*` command, so the buttons reuse the commands' own confirmations and reporting. */
  execute(command: string, ...args: unknown[]): Thenable<unknown>;
  /** Pending sling (bw-xuhh): the command layer's own phase/outcome events, relayed to the page as `slingProgress`/`slingDone`. Optional so a fixture exercising none of this need not implement it. */
  slingProgress?: SlingProgressBroadcaster;
}

/** The mini dispatch bar at the top of the Beadweaver container (handoff surface 2.1). */
export class DispatchStripProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  /** What the page was last sent. */
  posted: StripHostMessage | undefined;
  private view: vscode.WebviewView | undefined;
  private ready = false;
  private readonly subscription: { dispose(): void };
  private readonly slingSubscription: { dispose(): void } | undefined;

  constructor(private readonly deps: DispatchStripDeps) {
    this.subscription = deps.store.onDidChange(() => this.post());
    // Pending sling (bw-xuhh): Sling #1 only ever starts from a click in the already-rendered strip, so there
    // is nothing to queue for a view that is not ready yet.
    this.slingSubscription = deps.slingProgress?.onEvent((e) => {
      if (this.ready && this.view) {
        void this.view.webview.postMessage(e.kind === 'progress' ? { type: 'slingProgress', id: e.id, phase: e.phase } : { type: 'slingDone', id: e.id, ok: e.ok, queued: e.queued, message: e.message });
      }
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    const root = vscode.Uri.joinPath(this.deps.extensionUri, 'dist', 'webview');
    this.view = view;
    this.ready = false;
    view.webview.options = { enableScripts: true, localResourceRoots: [root] };
    view.webview.html = this.html(view.webview, root);
    view.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    view.onDidDispose(() => {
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
    const { model, error } = this.deps.store;
    this.posted = model ? { type: 'strip', view: buildStripView(model) } : { type: 'message', text: error ? messageFor(error) : 'Reading beads…' };
    void this.view.webview.postMessage(this.posted);
  }

  /** Public for tests: a webview cannot be driven from the extension host. The page names no bead: Sling is always the queue's #1. */
  async handleMessage(message: unknown): Promise<void> {
    const type = (message as { type?: unknown } | null | undefined)?.type;
    if (type === 'ready') {
      this.ready = true;
      this.post();
    } else if (type === 'sling') {
      await this.deps.execute('beadweaver.startNext');
    } else if (type === 'open') {
      await this.deps.execute('beadweaver.openDispatch');
    }
  }

  dispose(): void {
    this.subscription.dispose();
    this.slingSubscription?.dispose();
  }
}
