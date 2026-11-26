/**
 * Right-click a thing and pick an item from the menu that opens, the way a person does, for the explainer film (bw-ekvv;
 * bw-ddse uses it too). The film shows the click, the menu and the pick, so the menu has to be in the page and in the picture:
 * with `window.menuStyle: native` Windows draws it, outside the page, where neither this helper nor the recording sees it. The
 * explainer's takes therefore set `window.menuStyle: custom` (scripts/demo/explainer/frame.js FRAME_SETTINGS), and the
 * menu is VS Code's own `.context-view .monaco-menu`. A menu that does not open, or has no such item, throws: the take never
 * draws a stand-in.
 *
 * Both clicks are real mouse events over the DevTools port (a menu ignores synthetic DOM clicks) and are logged in the
 * ClickLog, so the pointer is drawn on the thing and then on the item (clicks.json: one entry each).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ClickLog, ClickTarget, pagePoint } from './clickLog';
import { inPage, targets, until } from './promoUi';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** One DevTools-protocol call against the workbench page. */
async function cdp(method: string, params: Record<string, unknown>): Promise<any> {
  const page = (await targets()).find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(page.webSocketDebuggerUrl);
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

/** A PNG of the workbench page as it is now (the menu open, the board whole), written to `file`. */
export async function screenshot(file: string): Promise<void> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
}

async function click(point: { x: number; y: number }, button: 'left' | 'right'): Promise<void> {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: type === 'mouseMoved' ? 'none' : button, clickCount: 1 });
    await sleep(80);
  }
}

const MENU = `.context-view .monaco-menu`;
const menuItems = (): Promise<string[]> => inPage<string[]>(`[...document.querySelectorAll('${MENU} .action-menu-item')].map((a) => a.textContent.trim()).filter(Boolean)`);
const itemExpr = (item: RegExp): string => `[...document.querySelectorAll('${MENU} .action-menu-item')].find((e) => ${item.toString()}.test(e.textContent.trim()))`;

export interface PickedMenu {
  /** Every item the menu showed before the pick. */
  items: string[];
}

/**
 * Right-clicks `target` (logged as `rightClickLabel`), waits for the menu, asserts `item` is in it and shown, holds it on
 * screen for `dwellMs`, then clicks the item (logged as `pickLabel`). Returns the menu's items.
 */
export async function rightClickPick(
  clicks: ClickLog,
  target: ClickTarget,
  item: RegExp,
  labels: { rightClick: string; pick: string },
  dwellMs = 0,
  whileOpen?: () => Promise<void>,
): Promise<PickedMenu> {
  const itemShown = (): Promise<boolean> => inPage<boolean>(`(() => { const e = ${itemExpr(item)}; if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`);
  // The Dispatch panel replaces its page on a store change, so a right-click can land on a page being swapped out and open the
  // webview's own Cut/Copy/Paste menu (bw-baqd): the user would right-click again, so the take closes that menu and does too, once more
  // at most. The first right-click is the logged one; a menu that still lacks the item then fails the take.
  const point = await pagePoint(target);
  await clicks.around(target, labels.rightClick, () => click(point, 'right'));
  // A right-click on a page still moving opens no menu at all: the user would try again, so the take right-clicks once more.
  await until(`the context menu for ${labels.rightClick}`, async () => (await menuItems()).length > 0, 6_000).catch(async () => {
    await sleep(1500);
    await click(await pagePoint(target), 'right');
    await until(`the context menu for ${labels.rightClick}, again`, async () => (await menuItems()).length > 0, 10_000).catch(async (err: Error) => {
      // What the page showed when no menu came, for whoever reads the failure.
      const where = path.join(process.env.BW_DEMO_OUT || os.tmpdir(), 'right-click-failed.png');
      await screenshot(where).catch(() => undefined);
      throw new Error(`${err.message}; the page at that moment: ${where}`);
    });
  });
  let items = await menuItems();
  let shown = await itemShown();
  for (let again = 0; !shown && again < 2; again++) {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until('the stray context menu closing', async () => (await menuItems()).length === 0, 10_000);
    await sleep(1500);
    await click(await pagePoint(target), 'right');
    await until(`the context menu for ${labels.rightClick}, again`, async () => (await menuItems()).length > 0, 10_000);
    items = await menuItems();
    shown = await itemShown();
  }
  assert.ok(shown, `the context menu shows an item matching ${item}; it shows: ${items.join(' / ')}`);
  await whileOpen?.();
  await sleep(dwellMs);
  const at = await pagePoint({ page: itemExpr(item) });
  await clicks.around({ page: itemExpr(item) }, labels.pick, () => click(at, 'left'));
  await until('the context menu closing', async () => (await menuItems()).length === 0, 10_000);
  return { items };
}
