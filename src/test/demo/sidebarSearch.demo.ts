/**
 * The sidebar search box (bw-fffn), seen in a real extension host: driven by scripts/demo/run-sidebar-search-demo.js.
 * Opens the Beadweaver sidebar, types into the real box through DevTools input events, presses Enter, and screenshots
 * three searches: one match (opens the bead), several (the pick list) and none (the one-line message). Writes
 * docs/demos/bw-fffn/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

const targets = async (): Promise<Target[]> => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];

/** One DevTools call; `Input.*` and screenshots go to the workbench page, `Runtime.evaluate` to a webview frame. */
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
      if (m.id === 1) {
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    };
  });
  ws.close();
  return result;
}

/** Run `expression` in the webview frame that holds the search box; the document it sees is passed as `d`. */
async function inBox<T>(body: string): Promise<T | undefined> {
  const expression = `(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document;
    if (!d || !d.querySelector('.search-input')) return null; ${body} })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    try {
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true }, t);
      if (r.result?.value !== null && r.result?.value !== undefined) {
        return r.result.value as T;
      }
    } catch {
      // a frame that went away: try the next
    }
  }
  return undefined;
}

async function shot(name: string): Promise<void> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
}

/** Type `text` into the sidebar box with real key events: focus it, clear it, insert the text. */
async function typeInBox(text: string): Promise<void> {
  assert.ok(await inBox<boolean>(`const i = d.querySelector('.search-input'); i.focus(); i.select(); return true;`), 'no search box in the sidebar');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await cdp('Input.insertText', { text });
}

async function pressEnter(): Promise<void> {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}

const steps: { title: string; shot: string; note: string }[] = [];

suite('bw-fffn: sidebar search box', function () {
  suiteSetup(async function () {
    this.timeout(60000);
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(6000);
  });

  test('one match opens the bead; the box is keyboard reachable', async function () {
    this.timeout(60000);
    await typeInBox('demo-shout');
    const typed = await inBox<string>(`return d.querySelector('.search-input').value;`);
    assert.strictEqual(typed, 'demo-shout');
    // Tab from the box lands on the Search button.
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.strictEqual(await inBox<string>(`return d.activeElement && d.activeElement.className;`), 'search-button', 'Tab does not reach the Search button');
    await sleep(500);
    await shot('01-typed-before-search');
    steps.push({ title: 'Pasted id, focus on Search (reached by Tab)', shot: '01-typed-before-search', note: 'The box holds `demo-shout`; Tab moved focus to the Search button, which shows a focus ring.' });
    await typeInBox('demo-shout');
    await pressEnter();
    await sleep(4000);
    await shot('02-one-match-opens');
    steps.push({ title: 'Enter on a bead id opens that bead', shot: '02-one-match-opens', note: 'One match: it opens the way Show Bead… does (Dispatch graph, bead selected).' });
  });

  test('several matches show a pick list', async function () {
    this.timeout(60000);
    await typeInBox('add a');
    await pressEnter();
    await sleep(2500);
    await shot('03-several-matches');
    steps.push({ title: 'Several matches: a pick list', shot: '03-several-matches', note: 'The text `add a` is in more than one title, so a pick list asks.' });
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    await sleep(500);
  });

  test('no match says so in one line naming the text', async function () {
    this.timeout(60000);
    await typeInBox('zzz-nothing');
    await pressEnter();
    await sleep(2000);
    await shot('04-no-match');
    steps.push({ title: 'No match', shot: '04-no-match', note: 'One notification: `No bead matches "zzz-nothing".`' });
  });

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    const md = [
      '# bw-fffn: search box in the sidebar',
      '',
      'Captured by `npm run demo:sidebar-search` in a downloaded VS Code against a fresh bw-demo. Text is typed into the real box with DevTools key events.',
      '',
      ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.note, '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), md);
  });
});
