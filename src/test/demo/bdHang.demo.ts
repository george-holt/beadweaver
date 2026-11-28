/**
 * Drives the extension the way the cost demo did on 2026-11-27 (bw-qvwf): activate, show the sidebar, wait for the first
 * read of the beads, then open demo-plan's own panel, over and over, as cost.demo.ts's showBill does, and watch the page
 * through the DevTools protocol. It asserts nothing about the UI: the observation is the bd trace and the process
 * watcher in scripts/diagnostics/bd-hang/run-repro.js, which stops the run if bd calls hang.
 */

import * as vscode from 'vscode';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const BEAD = process.env.BW_REPRO_BEAD ?? 'demo-plan';
const SECONDS = Number(process.env.BW_REPRO_SECONDS ?? '240');

async function targets(): Promise<{ type: string; url: string; webSocketDebuggerUrl: string }[]> {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
}

/** One DevTools call against `target` (cost.demo.ts's mechanism: a fresh socket per call). */
async function cdp(target: { webSocketDebuggerUrl: string }, method: string, params: Record<string, unknown>): Promise<unknown> {
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(target.webSocketDebuggerUrl);
  const result = await new Promise<unknown>((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    };
  });
  ws.close();
  return result;
}

/** What cost.demo.ts's waitIn does: look in every webview frame for the bead's panel, once a second. */
async function lookForPanel(): Promise<void> {
  const expression = `(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; return d && d.body && d.body.innerHTML.includes(${JSON.stringify(BEAD)}); })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    await cdp(t, 'Runtime.evaluate', { expression, returnByValue: true }).catch(() => undefined);
  }
}

suite('bw-qvwf: the cost demo\'s drive, for observing bd', function () {
  this.timeout((SECONDS + 120) * 1000);

  test(`opens ${BEAD} repeatedly for ${SECONDS} s`, async () => {
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    await ext?.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(8000); // the extension reads the beads
    const until = Date.now() + SECONDS * 1000;
    while (Date.now() < until) {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.commands.executeCommand('beadweaver.openBead', BEAD);
      for (let i = 0; i < 10 && Date.now() < until; i++) {
        await lookForPanel();
        await sleep(1000);
      }
    }
  });
});
