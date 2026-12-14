import * as assert from 'assert';
import * as vscode from 'vscode';

/** What the promise settles with, or a marker if it has not settled in `ms`. */
const within = <T>(p: Thenable<T>, ms: number): Promise<T | 'hung'> => Promise.race([Promise.resolve(p), new Promise<'hung'>((r) => setTimeout(r, ms, 'hung'))]);

/**
 * bw-bygh: the smallest possible webview, with nothing of Beadweaver's in it. On the hosted macOS runner the Dispatch page never
 * reports ready; this says whether any webview script runs there at all. It passes on Linux and Windows. The macOS CI job
 * "bare-webview" runs only this file, in a few minutes, so a runner or VS Code change can be tried without the 40-minute suite.
 *
 * The other two tests need the Electron main process too, with no webview: if they hang beside a hung webview, the main process
 * is blocked (a hidden keychain prompt was the suspect, run 49188129649), not the webview itself.
 */
suite('a bare webview (bw-bygh)', () => {
  test('an inline script in a webview posts a message back to the extension', async () => {
    const panel = vscode.window.createWebviewPanel('bwBare', 'bare', vscode.ViewColumn.One, { enableScripts: true });
    try {
      const got = new Promise<string>((resolve) => panel.webview.onDidReceiveMessage((m: { s?: string }) => resolve(String(m?.s))));
      panel.webview.html = '<!DOCTYPE html><html><body><script>acquireVsCodeApi().postMessage({ s: "ran" });</script></body></html>';
      assert.strictEqual(await within(got, 20000), 'ran');
    } finally {
      panel.dispose();
    }
  });

  test('the clipboard answers (a call to the main process, no webview)', async () => {
    assert.notStrictEqual(await within(vscode.env.clipboard.readText(), 10000), 'hung');
  });

  test('an untitled document opens in an editor (the main process, no webview)', async () => {
    const doc = await vscode.workspace.openTextDocument({ content: 'bare' });
    const shown = await within(vscode.window.showTextDocument(doc), 10000);
    assert.notStrictEqual(shown, 'hung');
  });
});
