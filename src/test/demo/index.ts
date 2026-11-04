import * as path from 'path';
import Mocha from 'mocha';
import * as vscode from 'vscode';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { moveWindowFromEnv } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'screen-helper.js')) as {
  moveWindowFromEnv(): void;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertNoNotifications } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'notification-check.js')) as {
  assertNoNotifications(texts: string[]): void;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every currently-visible notification's message, read over the DevTools protocol on `port` (the same remote-debugging port the runner's launchArgs opened; see liteV0.demo.ts's own `capture`). */
async function currentNotifications(port: number): Promise<string[]> {
  const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const page = list.find((t) => t.type === 'page' && /workbench/.test(t.url));
  if (!page) {
    return [];
  }
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => WebSocket }).WebSocket;
  const ws = new WS(page.webSocketDebuggerUrl);
  const expression = `[...document.querySelectorAll('.notification-list-item-message')].map(m => m.textContent.trim())`;
  const texts = await new Promise<string[]>((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    ws.onmessage = (e: MessageEvent) => {
      const m = JSON.parse(e.data as string);
      if (m.id !== 1) {
        return;
      }
      // Runtime.evaluate's JSON-RPC `result` is itself `{ result: RemoteObject, exceptionDetails? }`
      // (bw-jbdn: an earlier version read `m.result.value`, one level too shallow, and silently resolved
      // `undefined` instead of the notification list whenever the page hadn't finished loading yet).
      if (m.error) {
        reject(new Error(m.error.message));
      } else if (m.result.exceptionDetails) {
        reject(new Error(`notification check failed in the page: ${m.result.exceptionDetails.text}`));
      } else {
        resolve(m.result.result.value ?? []);
      }
    };
  });
  ws.close();
  return texts;
}

/** Runs a demo script, not the test suite: BW_DEMO_SCRIPT (set by scripts/demo/run-*.js) names it, default the Lite v0 one. */
export async function run(): Promise<void> {
  // bw-zdns: the window already exists (runTests only resolves when VS Code's host code calls back into
  // this `run()`), so no race/retry is needed, same as dispatch-layout-walkthrough.ts's own version.
  moveWindowFromEnv();
  // bw-jbdn: a demo must never record or capture over a startup toast (the missing-commands warning, the
  // snapshot-reads prompt, or any other): clear whatever activation already showed, then refuse loudly if one is
  // still up, before the suite below takes its first frame or screenshot.
  const port = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
  // BW_DEMO_STARTUP_TOAST_OK (the Stealth demo, bw-dfsv.8): a repo with no recorded choice is Shared until the demo chooses
  // Stealth, so the missing-/bw-dispatch warning is genuinely up at start; the demo clears notifications before each capture.
  if (port && process.env.BW_DEMO_STARTUP_TOAST_OK !== '1') {
    await vscode.commands.executeCommand('notifications.clearAll');
    await sleep(500);
    assertNoNotifications(await currentNotifications(port));
  }
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 10 * 60 * 1000 });
  mocha.addFile(path.resolve(__dirname, process.env.BW_DEMO_SCRIPT ?? 'liteV0.demo.js'));
  await new Promise<void>((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} demo steps failed.`)) : resolve()));
  });
}
