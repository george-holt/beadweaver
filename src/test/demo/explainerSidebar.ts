/**
 * The Beadweaver sidebar as the explainer film's takes show it (George, 2026-10-29): All Beads and Background Runs collapsed (the Views section is gone, bw-zatx; its buttons are the Dispatch view's top row),
 * so Active Beads has the room to show every row; and the Dispatch view sized to end just under its Week meter, with
 * its button row hidden, so it shows the epic bar and both capacity meters (set by BW_DEMO_CAPACITY,
 * src/dispatch/demoCapacity.ts) whole and nothing to click. The size is measured once both meters have drawn their
 * readings, which make them taller than "No reading" (a fixed 120px cut the Week meter off, George 2026-10-30), and
 * the buttons are hidden by the take itself, in the film only, since VS Code keeps a view at least 120px tall. Shared by explainerSections23.demo.ts and explainerSections457.demo.ts, run before the capture.
 */

import * as assert from 'assert';
import * as vscode from 'vscode';
import { inPage, inWebview, targets, until, type Target } from './promoUi';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The sections collapsed; every other Beadweaver section is left open. Background Runs (bw-knft, user 2026-11-19): open,
 * it crowded Active Beads and hid some of its rows. Film only; the product's sidebar defaults are unchanged.
 */
const COLLAPSED = ['All Beads', 'Background Runs'];
/** Pixels kept under the Dispatch view's last meter, so the section's edge does not graze it. */
const MARGIN = 8;
/**
 * What the takes do to the Dispatch view (a webview document expression): its button row (and a failed-Sling note)
 * taken out of the layout, so the view has nothing below its meters to scroll to. Set on the elements themselves --
 * the view's content-security policy refuses an added <style> -- and set again by an observer whenever the view redraws
 * them. Returns whether a drawn row is hidden (true when none is drawn yet: an empty store shows none).
 */
const HIDE_BUTTONS = `(() => {
  const hide = () => { for (const e of document.querySelectorAll('.strip-page .buttons, .strip-page .sling-failed, .strip-page .view-buttons')) e.style.setProperty('display', 'none', 'important'); };
  hide();
  // Sized to fit its meters (layoutSidebar), the view has nothing to scroll to: no scrollbar drawn beside them.
  for (const e of [document.documentElement, document.body]) e.style.setProperty('overflow', 'hidden', 'important');
  if (!window.__bwFilmSidebar) { window.__bwFilmSidebar = new MutationObserver(hide); window.__bwFilmSidebar.observe(document.body, { childList: true, subtree: true }); }
  const b = document.querySelector('.strip-page .buttons');
  return !b || b.style.display === 'none';
})()`;

/** One DevTools-protocol call against the workbench page (as closeout.demo.ts cdp). */
async function cdp(method: string, params: Record<string, unknown>): Promise<unknown> {
  const t = (await targets()).find((x: Target) => x.type === 'page' && /workbench/.test(x.url));
  assert.ok(t, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(t.webSocketDebuggerUrl);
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

/** A sidebar section's pane in the workbench page, by its header's title (a page expression). */
const paneOf = (title: string): string =>
  `[...document.querySelectorAll('.pane')].find((p) => { const h = p.querySelector('.pane-header'); return h && h.textContent.trim().startsWith(${JSON.stringify(title)}); })`;

/** Lays the sidebar out for the film; returns what it did, for the take's evidence. */
export async function layoutSidebar(): Promise<{ collapsed: string[]; dispatchBody: { before: number; after: number; spare: number }; buttonsHidden: boolean }> {
  await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
  await sleep(800);
  for (let pass = 0; pass < 2; pass++) {
    await inPage<number>(
      `(() => { let n = 0; for (const h of document.querySelectorAll('.pane-header')) { const t = h.textContent.trim(); const open = h.getAttribute('aria-expanded') === 'true'; const shut = ${JSON.stringify(COLLAPSED)}.some((c) => t.startsWith(c)); if (shut === open) { h.click(); n++; } } return n; })()`,
    );
    await sleep(600);
  }
  const collapsed = await inPage<string[]>(`[...document.querySelectorAll('.pane-header[aria-expanded="false"]')].map((h) => h.textContent.trim())`);

  // The Dispatch view's button row hidden (HIDE_BUTTONS), now and whenever the view redraws it.
  const strip = `document_.querySelector('.strip-page')`;
  await until('the Dispatch view drawn', async () => (await inWebview<boolean>(strip, 'true').catch(() => false)) === true, 60_000);
  const buttonsHidden = await inWebview<boolean>(
    strip,
    HIDE_BUTTONS,
  );
  assert.ok(buttonsHidden, "the Dispatch view's button row hidden");
  // The view sized to its content once both meters show their readings: how far the bottom of its last part (not the
  // hidden button row) is from the view's own bottom edge, plus MARGIN, is how far the divider under it moves. The
  // meters settle a moment after their readings first draw, so it is measured again after every move until it fits.
  await until('both capacity meters drawn with their readings', async () => ((await inWebview<number>(strip, `(document.querySelector('.strip-page').innerText.match(/% used/g) || []).length`)) ?? 0) >= 2, 60_000);
  const overflow = (): Promise<number> =>
    inWebview<number>(
      strip,
      `(() => { const page = document.querySelector('.strip-page'); const parts = [...page.children].filter((e) => !e.matches('.buttons, .sling-failed, .view-buttons, .sr-only') && e.offsetParent); return Math.max(...parts.map((e) => e.getBoundingClientRect().bottom)) - window.innerHeight; })()`,
    );
  const pane = paneOf('Dispatch');
  const body = (): Promise<{ body: number; bottom: number; left: number; width: number } | null> =>
    inPage(`(() => { const p = ${pane}; const b = p && p.querySelector('.pane-body'); if (!b) return null; const r = b.getBoundingClientRect(); return { body: r.height, bottom: r.bottom, left: r.left, width: r.width }; })()`);
  const before = Math.round((await body())?.body ?? -1);
  assert.ok(before > 0, 'the Dispatch section in the sidebar');
  let over = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(700);
    over = await overflow();
    const delta = Math.round(over + MARGIN);
    const box = await body();
    // Already fits (with its margin), or as short as VS Code allows it.
    if (!box || Math.abs(delta) <= 2 || (delta < 0 && box.body <= 121)) break;
    // The divider under the Dispatch section, dragged by `delta`: Active Beads below it gives or takes the room.
    const x = box.left + box.width / 2;
    const y = box.bottom;
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    for (let k = 1; k <= 10; k++) {
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: y + (delta * k) / 10, button: 'left', buttons: 1 });
      await sleep(30);
    }
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: y + delta, button: 'left', clickCount: 1 });
    // The pointer off the divider, so its hover highlight is not left on screen.
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 600, y: y + delta + 300 });
  }
  await sleep(700);
  over = await overflow();
  const after = Math.round((await body())?.body ?? -1);
  assert.ok(over <= 0, `both meters whole in the Dispatch section: the last ends ${over}px past its bottom (${after}px of body, was ${before}px)`);
  return { collapsed, dispatchBody: { before, after, spare: Math.round(-over) }, buttonsHidden };
}
