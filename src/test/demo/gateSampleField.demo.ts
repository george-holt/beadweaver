/**
 * The gate editor's "1 in" sample field is displayed only for sampled review (bw-surw), seen in a real extension host:
 * driven by scripts/demo/run-gate-sample-field-demo.js. The editor is opened in a webview with a sampled row and a
 * non-sampled row, and the field's computed `display` is read from the webview's DOM for a saved sampled row, a saved
 * non-sampled row, a newly added entry, and after Mode changes (to and from sampled). Writes docs/demos/bw-surw/.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { renderGateEditor } from '../../views/gatesHtml';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Target { type: string; url: string; webSocketDebuggerUrl: string }

async function targets(): Promise<Target[]> {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];
}

async function cdp(method: string, params: Record<string, unknown> = {}, target?: Target): Promise<any> {
  const t = target ?? (await targets()).find((x) => x.type === 'page' && /workbench/.test(x.url));
  assert.ok(t, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(t.webSocketDebuggerUrl);
  const result = await new Promise<any>((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) { m.error ? reject(new Error(m.error.message)) : resolve(m.result); }
    };
  });
  ws.close();
  return result;
}

/** Run `body` (a function body over `d`, the editor's document, returning JSON) in the webview holding the editor. */
async function inEditor<T>(body: string): Promise<T> {
  const expression = `(() => {
    const f = document.querySelector('iframe#active-frame');
    const d = f ? f.contentDocument : document;
    if (!d || !d.body || !d.getElementById('gate-form')) return null;
    return (() => { ${body} })();
  })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    try {
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true }, t);
      if (r.result?.value !== undefined && r.result.value !== null) { return r.result.value as T; }
    } catch {
      // a frame that went away or is not a webview: try the next
    }
  }
  throw new Error('no webview frame holds the gate editor');
}

/** The computed display of each entry row's sample field, in order. */
const displays = (): Promise<string[]> =>
  inEditor<string[]>(`return [...d.querySelectorAll('#entries [data-entry] [data-sample-field]')].map((e) => d.defaultView.getComputedStyle(e).display);`);

const entry = (mode: string, sample?: number) => ({ type: 'human', mode, ...(sample ? { sample } : {}), layer: 'default', locked: false, loosened: false });

suite('bw-surw: the sample field is displayed only for sampled review', function () {
  let panel: vscode.WebviewPanel;
  const steps: string[] = [];

  suiteSetup(async function () {
    this.timeout(60000);
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    panel = vscode.window.createWebviewPanel('beadweaver.demo.gateSampleField', 'Edit the Merge gate', vscode.ViewColumn.One, { enableScripts: true });
    const gate = { gate: 'merge', mode: 'sampled', entries: [entry('sampled', 4), entry('human-before')], ignored: [] } as never;
    panel.webview.html = renderGateEditor('merge', gate, { nonce: 'n', cspSource: panel.webview.cspSource });
    await sleep(3000);
  });

  async function shot(name: string, measured: string): Promise<void> {
    steps.push(`- **${name}**: ${measured}\n\n  ![${name}](screenshots/${name}.png)`);
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
  }

  test('saved rows: displayed for sampled, display none for the others', async function () {
    this.timeout(30000);
    const d = await displays();
    assert.notStrictEqual(d[0], 'none', `sampled row: display is ${d[0]}`);
    assert.strictEqual(d[1], 'none', `approval-before row: display is ${d[1]}`);
    await shot('saved-rows', `computed display per row: ${d.join(', ')}`);
  });

  test('a newly added entry (approval before) does not display it', async function () {
    this.timeout(30000);
    await inEditor(`d.getElementById('add').click(); return true;`);
    await sleep(300);
    const d = await displays();
    assert.strictEqual(d.length, 3);
    assert.strictEqual(d[2], 'none', `new row: display is ${d[2]}`);
    await shot('added-entry', `computed display per row: ${d.join(', ')}`);
  });

  test('after Mode changes: displayed when set to sampled, display none when set away', async function () {
    this.timeout(30000);
    const setMode = (row: number, mode: string) => inEditor(`
      const s = d.querySelectorAll('#entries [data-entry] select[name=mode]')[${row}];
      s.value = ${JSON.stringify(mode)};
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;`);
    await setMode(2, 'sampled');
    await setMode(0, 'automatic');
    await sleep(300);
    const d = await displays();
    assert.notStrictEqual(d[2], 'none', `added row set to sampled: display is ${d[2]}`);
    assert.strictEqual(d[0], 'none', `saved sampled row set to automatic: display is ${d[0]}`);
    await shot('mode-changed', `computed display per row: ${d.join(', ')}`);
  });

  suiteTeardown(() => {
    panel?.dispose();
    if (steps.length === 0) { return; }
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), [
      '# bw-surw: the gate editor shows "1 in" only for sampled review',
      '',
      "Captured by `npm run demo:gate-sample-field` in a downloaded VS Code. Each line is the computed `display` of every row's sample field, read from the webview's DOM.",
      '',
      ...steps,
      '',
    ].join('\n'));
  });
});
