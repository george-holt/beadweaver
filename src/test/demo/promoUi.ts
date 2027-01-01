/**
 * What the rev 2 promo shots (bw-vzhd.22) read and press on screen, over the window's own DevTools port
 * (BW_DEMO_DEBUG_PORT, scripts/demo/promo/harness.js): the decision screen's Merge, the Ask form, the Dispatch
 * panel's Now tab and whether the terminal panel is showing. Same mechanism as beadCrud.demo.ts's `inForm` and
 * showSession.demo.ts's `terminalPanelVisible`: a webview is an out-of-process iframe with its own DevTools target,
 * its page in a nested `#active-frame`.
 *
 * Rev 2's rule (bw-vzhd.22 AC2): no shot calls `beadweaver.mergeBead`. A bead lands only through
 * `mergeOnDecisionScreen` -- Merge… (the Now row's own inline button) opens the decision screen, and its Merge
 * button is clicked on screen -- so the footage never shows a bead merging without a human step.
 */

import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { suppressedToasts } from './promoDialogs';

const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const DEMO = process.env.BW_DEMO_PATH ?? '';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { show: bdShow } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  show(cwd: string, id: string): Promise<{ status: string; labels?: string[] }>;
};

export interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function targets(): Promise<Target[]> {
  assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set: run through scripts/demo/promo/shotN.js');
  return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];
}

/** One Runtime.evaluate on `target`; undefined when the socket fails or the call errors (a closed tab can linger). */
export async function evaluate(target: Target, expression: string): Promise<any> {
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(target.webSocketDebuggerUrl);
  const r = await new Promise<any>((resolve) => {
    ws.onerror = () => resolve(undefined);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        resolve(m.error ? undefined : m.result);
      }
    };
  });
  try {
    ws.close();
  } catch {
    // already closed
  }
  return r?.result?.value;
}

/**
 * Whether the workbench page draws no title bar of its own (bw-dwuv): no `.part.titlebar` with a height, no menu bar, no
 * command center, and no "Extension Development Host" text anywhere in the page. The explainer's takes have a native
 * title bar, outside the page, which the recorded region excludes (scripts/demo/explainer/frame.js).
 */
export const TITLE_BAR_HIDDEN = `(() => {
  const bar = document.querySelector('.part.titlebar');
  const drawn = (el) => !!el && el.offsetHeight > 0;
  return !drawn(bar) && !drawn(document.querySelector('.menubar')) && !drawn(document.querySelector('.command-center'))
    && !/Extension Development Host/.test(document.body.innerText);
})()`;

/** `expression` against the workbench page itself. */
export async function inPage<T>(expression: string): Promise<T> {
  const page = (await targets()).find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  return (await evaluate(page, expression)) as T;
}

/**
 * `expression` (over `document`) in whichever webview's document has an element matching `marker` (an expression
 * over `document_`); throws when none does.
 */
export async function inWebview<T>(marker: string, expression: string): Promise<T> {
  const wrapped = `(() => { const f = document.querySelector('iframe#active-frame'); const document_ = f ? f.contentDocument : document; if (!document_ || !(${marker})) return { none: true }; return { value: (function (document) { return ${expression}; })(document_) }; })()`;
  const list = await targets();
  for (const t of list.filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    const v = await evaluate(t, wrapped);
    if (v && !v.none) {
      return v.value as T;
    }
  }
  throw new Error(`no webview matches ${marker}`);
}

export const inDecisionScreen = <T>(expr: string): Promise<T> => inWebview<T>(`document_.getElementById('btn-merge')`, expr);
export const inAskForm = <T>(expr: string): Promise<T> => inWebview<T>(`document_.getElementById('form')`, expr);
export const inDispatchPanel = <T>(expr: string): Promise<T> => inWebview<T>(`document_.querySelector('.tabs[role=tablist]')`, expr);

/** Polls `pred` until it holds, retrying through errors (bd briefly locked, a webview not there yet). */
export async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 180_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // try again
    }
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Whether the workbench's terminal panel is on screen, read from the page's DOM (showSession.demo.ts's check). */
export function terminalPanelVisible(): Promise<boolean> {
  return inPage<boolean>(
    `(() => { const el = document.querySelector('.terminal-outer-container, .integrated-terminal'); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`,
  );
}

/** Opens the Dispatch panel and clicks its Now tab (the panel's own tab button, bw-vkgh.2). */
export async function showNowTab(): Promise<void> {
  await vscode.commands.executeCommand('beadweaver.openDispatch');
  await until('the Dispatch panel', async () => (await inDispatchPanel<boolean>('true')) === true, 30_000);
  await inDispatchPanel(`(() => { const b = [...document.querySelectorAll('button[role=tab]')].find((x) => x.textContent.trim() === 'Now'); b.click(); return true; })()`);
  await until('the Now tab', async () => (await inDispatchPanel<number>(`document.querySelectorAll('.now-cols').length`)) === 1, 30_000);
}

const paneList = (title: string): string =>
  `[...document.querySelectorAll('.pane')].find((x) => { const h = x.querySelector('.pane-header'); return h && h.textContent.includes(${JSON.stringify(title)}); })?.querySelector('.monaco-list')`;

/**
 * Every row of a side-bar view pane whose header reads `title` (e.g. the Active Beads pane), one line each, top to
 * bottom. A tree only keeps the rows that fit on screen in the DOM, so this scrolls the list from the top with wheel
 * events, collecting rows as they render, and stops on the first row matching `stopAt` -- leaving it on screen.
 */
export async function sidebarPaneText(title: string, stopAt?: RegExp): Promise<string> {
  const rows = () =>
    inPage<string[]>(`(() => { const l = ${paneList(title)}; return l ? [...l.querySelectorAll('.monaco-list-row')].sort((a, b) => a.offsetTop - b.offsetTop).map((r) => r.innerText.replace(/\\n/g, ' ')) : []; })()`);
  const wheel = (deltaY: number) =>
    // Monaco's list listens for the wheel on its own scrollable element, a child of .monaco-list: events bubble up, not down.
    inPage<boolean>(
      `(() => { const l = ${paneList(title)}; if (!l) return false; (l.querySelector('.monaco-scrollable-element') || l).dispatchEvent(new WheelEvent('wheel', { deltaY: ${deltaY}, deltaMode: 0, bubbles: true, cancelable: true })); return true; })()`,
    );
  await wheel(-100_000); // to the top
  await sleep(200);
  const seen: string[] = [];
  for (let i = 0; i < 40; i++) {
    const now = await rows();
    for (const r of now) {
      if (!seen.includes(r)) {
        seen.push(r);
      }
    }
    if (stopAt && now.some((r) => stopAt.test(r))) {
      break;
    }
    const before = now.join('\n');
    await wheel(120);
    await sleep(200);
    if ((await rows()).join('\n') === before) {
      break; // the bottom
    }
  }
  return seen.join('\n');
}

/** The text of one Now-tab column (`needsyou`, `inflight`, `landed`), as shown. */
export function nowColumnText(column: 'needsyou' | 'inflight' | 'landed'): Promise<string> {
  return inDispatchPanel<string>(`(document.querySelector('.now-${column}') || { innerText: '' }).innerText`);
}

/**
 * Lands `id` the way a human does: Merge… (`beadweaver.mergeReviewBead`, the Now row's inline button) opens the
 * decision screen, which must show the verify result, and its Merge button is clicked on screen. Returns the
 * screen's text as it was when Merge was clicked. Waits for nothing after the click; the caller waits for `merged`.
 */
export async function mergeOnDecisionScreen(id: string, holdMs = 2500): Promise<string> {
  const screen = <T>(expr: string) => inWebview<T>(`document_.getElementById('btn-merge') && document_.body.innerText.includes(${JSON.stringify(id)})`, expr);
  await vscode.commands.executeCommand('beadweaver.mergeReviewBead', id);
  await until(`${id}'s decision screen`, async () => (await screen<boolean>('true')) === true, 60_000);
  const shown = await screen<string>(`document.body.innerText`);
  assert.ok(/Checks/.test(shown) && !/No verify results recorded/.test(shown), `${id}'s decision screen does not show its verify result:\n${shown}`);
  await sleep(holdMs); // on screen long enough to read before the click
  // The click reached the extension once the bead is queued (dispatch-merging) or already landed. The panel replaces
  // its page on every store change (DecisionPanel.render), so a click can land on a page being swapped out: click
  // again until it takes, and count the clicks (mergeClicks) so a lost click shows up in the evidence.
  let labels: string[] = [];
  let clicks = 0;
  let lastClickAt = 0;
  await until(
    `${id} queued for merge after the click`,
    async () => {
      const s = await bdShow(DEMO, id);
      labels = s.labels ?? [];
      if (s.status === 'closed' || labels.includes('dispatch-merging')) {
        return true;
      }
      if (Date.now() - lastClickAt > 5000) {
        lastClickAt = Date.now();
        // Looks right first (bw-rabb): an unmarked [review] criterion makes Merge ask, in a modal a script cannot press.
        clicks += (await screen<boolean>(`(() => { document.querySelectorAll('[data-mark="ok"][aria-pressed="false"]').forEach((b) => b.click()); document.getElementById('btn-merge').click(); return true; })()`)) ? 1 : 0;
      }
      return false;
    },
    90_000,
  ).catch(async (err: Error) => {
    const hint = await screen<string>(`(document.getElementById('hint') || { textContent: '' }).textContent`).catch(() => '(screen gone)');
    // Did the page's own script run? Its `const vscode = acquireVsCodeApi()` is in the page's global lexical scope.
    const script = await screen<string>(`(() => { try { return document.defaultView.eval('typeof vscode') + ', scripts ' + document.scripts.length; } catch (e) { return 'probe failed: ' + e.message; } })()`).catch(
      (e: Error) => `(${e.message})`,
    );
    throw new Error(`${err.message} (${clicks} clicks); labels: ${labels.join(', ')}; screen hint: ${hint}; page script: ${script}; extension ${vscode.extensions.getExtension('Beadweaver.beadweaver')?.extensionPath}; toasts: ${JSON.stringify(suppressedToasts.slice(-5))}`);
  });
  mergeClicks.push({ id, clicks });
  return shown;
}

/** How many Merge clicks each `mergeOnDecisionScreen` needed before the merge was queued (1 = the first click took). */
export const mergeClicks: { id: string; clicks: number }[] = [];
