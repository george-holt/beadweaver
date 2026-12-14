import * as vscode from 'vscode';

/** What the promise settles with, or 'hung' if it has not settled in `ms`. */
const within = <T>(p: Thenable<T>, ms: number): Promise<T | 'hung'> => Promise.race([Promise.resolve(p), new Promise<'hung'>((r) => setTimeout(r, ms, 'hung'))]);

/**
 * bw-bygh: does this VS Code window answer at all? Three things that need the Electron main process and nothing of Beadweaver's:
 * an untitled editor, the clipboard, and a webview's inline script posting back. On the hosted macOS runner all three hung, and
 * every window test then waited out its own 30 s timeout (about 85 of them, 41 minutes against 5 on Linux).
 * Returns why the window is unresponsive, or undefined when it answers. About 1 s when healthy, at most 25 s when not.
 */
export async function windowProblem(): Promise<string | undefined> {
  const hung: string[] = [];
  const doc = await within(vscode.workspace.openTextDocument({ content: 'preflight' }), 10000);
  if (doc === 'hung' || (await within(vscode.window.showTextDocument(doc), 10000)) === 'hung') {
    hung.push('an editor does not open');
  }
  if ((await within(vscode.env.clipboard.readText(), 5000)) === 'hung') {
    hung.push('the clipboard does not answer');
  }
  const panel = vscode.window.createWebviewPanel('bwPreflight', 'preflight', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true });
  try {
    const posted = new Promise<string>((resolve) => panel.webview.onDidReceiveMessage(() => resolve('posted')));
    panel.webview.html = '<!DOCTYPE html><html><body><script>acquireVsCodeApi().postMessage({ s: "ran" });</script></body></html>';
    if ((await within(posted, 10000)) === 'hung') {
      hung.push('a webview script does not run');
    }
  } finally {
    panel.dispose();
  }
  await within(vscode.commands.executeCommand('workbench.action.closeAllEditors'), 5000);
  return hung.length ? hung.join('; ') : undefined;
}
