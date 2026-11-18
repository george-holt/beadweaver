/**
 * The store epic's closing demo (bw-ejdw), driven by scripts/demo/run-store-demo.js: opens the bead panel on a bead that
 * was worked BEFORE the store conversion (its history, rating, note and measurements were written first, then
 * `convert.js --rehearse` rebuilt the store under it) and screenshots its Timeline. Writes
 * <BW_DEMO_OUT>/screenshots/01-old-bead-timeline.png and the row count and moved values it read back to BW_DEMO_RESULT.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy } from './promoDialogs';
import { inWebview, targets } from './promoUi';

const OUT = process.env.BW_DEMO_OUT ?? '';
const BEAD = process.env.BW_DEMO_BEAD ?? '';
const RESULT = process.env.BW_DEMO_RESULT ?? '';
const TIMELINE = `document_.body.innerHTML.includes('<h2>Timeline</h2>')`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function screenshot(file: string): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll');
  await sleep(500);
  const page = (await targets()).find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(page.webSocketDebuggerUrl);
  const data = await new Promise<string>((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        m.error ? reject(new Error(m.error.message)) : resolve(m.result.data);
      }
    };
  });
  ws.close();
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
}

suite('bw-ejdw: the Timeline of a bead that predates the store conversion', function () {
  this.timeout(5 * 60_000);

  test('open the bead panel on the converted store and read the Timeline', async () => {
    assert.ok(OUT && BEAD && RESULT, 'run through scripts/demo/run-store-demo.js');
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    autoAcceptDispatchPolicy();
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await sleep(2000);
    await vscode.commands.executeCommand('beadweaver.openBead', BEAD);

    let rows = 0;
    const end = Date.now() + 60_000;
    while (Date.now() < end && rows < 2) {
      try {
        rows = await inWebview<number>(TIMELINE, `(() => { const h = [...document.querySelectorAll('h2')].find((x) => x.textContent === 'Timeline'); h.scrollIntoView(); return h.nextElementSibling.querySelectorAll('tr').length - 1; })()`);
      } catch {
        // the panel is still loading
      }
      await sleep(500);
    }
    assert.ok(rows >= 8, `the Timeline of the old bead has its history (${rows} rows)`);
    await sleep(800);
    await screenshot(path.join(OUT, 'screenshots', '01-old-bead-timeline.png'));

    fs.writeFileSync(RESULT, JSON.stringify({ rows }));
  });
});
