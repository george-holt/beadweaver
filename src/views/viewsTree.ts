import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { esc } from './html';
import { logWebviewMessage } from './verbLog';

export const VIEWS_VIEW_ID = 'beadweaver.views';

export interface ViewEntry {
  label: string;
  command: string;
  /** A codicon name. */
  icon: string;
}

/**
 * One icon button per Beadweaver panel, in a horizontal strip; the full name is the hover text and the accessible
 * name. A test (viewsTree.test.ts) fails when a contributed `beadweaver.open*` command is missing from here or
 * from the overflow menus, so a new view cannot ship without an entry point.
 */
export const VIEW_ENTRIES: readonly ViewEntry[] = [
  { label: 'Dispatch', command: 'beadweaver.openDispatch', icon: 'layout' },
  { label: 'Slot Planner', command: 'beadweaver.openPlanner', icon: 'layers' },
  { label: 'Planning', command: 'beadweaver.openPlanning', icon: 'graph-line' },
  { label: 'Issues List', command: 'beadweaver.openIssuesList', icon: 'list-flat' },
];

/** The strip's page. Pure so a test can read it: native <button>s (keyboard-operable), theme colours only. */
export function viewsStripHtml(entries: readonly ViewEntry[], codiconCss: string, cspSource: string, nonce: string): string {
  const buttons = entries
    .map((e) => `<button type="button" data-command="${esc(e.command)}" title="${esc(e.label)}" aria-label="${esc(e.label)}"><span class="codicon codicon-${esc(e.icon)}" aria-hidden="true"></span></button>`)
    .join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; font-src ${cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${esc(codiconCss)}">
<style nonce="${nonce}">
body { margin: 0; padding: 6px 8px; }
.strip { display: flex; flex-wrap: wrap; gap: 6px; }
button { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 28px; padding: 0; border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; cursor: pointer; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
button:hover { background: var(--vscode-button-secondaryHoverBackground); }
button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
.codicon { font-size: 16px; }
</style>
</head><body><div class="strip" role="toolbar" aria-label="Beadweaver views">${buttons}</div>
<script nonce="${nonce}">
const api = acquireVsCodeApi();
for (const b of document.querySelectorAll('button[data-command]')) {
  b.addEventListener('click', () => api.postMessage({ type: 'open', command: b.dataset.command }));
}
</script></body></html>`;
}

/** The Views section at the top of the Beadweaver container: a strip of icon buttons that open the panels. */
export class ViewsStripProvider implements vscode.WebviewViewProvider {
  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    const root = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');
    view.webview.options = { enableScripts: true, localResourceRoots: [root] };
    const css = view.webview.asWebviewUri(vscode.Uri.joinPath(root, 'codicon.css')).toString();
    view.webview.html = viewsStripHtml(VIEW_ENTRIES, css, view.webview.cspSource, crypto.randomBytes(16).toString('hex'));
    view.webview.onDidReceiveMessage((m) => (logWebviewMessage('views', m), void this.handleMessage(m)));
  }

  /** Public for tests: a webview cannot be driven from the extension host. Only a VIEW_ENTRIES command runs. */
  async handleMessage(message: unknown): Promise<void> {
    const m = message as { type?: unknown; command?: unknown } | null | undefined;
    if (m?.type === 'open' && VIEW_ENTRIES.some((e) => e.command === m.command)) {
      await vscode.commands.executeCommand(m.command as string);
    }
  }
}
