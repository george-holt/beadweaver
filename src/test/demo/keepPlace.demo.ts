/**
 * The "your place survives a refresh" demo (bw-mysd.7, epic bw-mysd), driven inside the extension host by
 * scripts/demo/run-keep-place-demo.js against a fresh complex bw-demo. Three scenes, each a before and an after
 * screenshot taken around real `bd` writes the extension's watcher picks up:
 *   1. the decision screen with a typed note and reason, then a burst of bd changes -- the text survives;
 *   2. the Dispatch graph zoomed and scrolled to a card, then writes that move cards -- zoom and the card hold;
 *   3. the Dependencies view (beads level) scrolled down, then writes that move its cards -- no jump to the top.
 * The pages are read over the DevTools protocol (a webview's DOM is out of reach of the extension host).
 * Writes docs/demos/bw-mysd.7/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const DECIDE = 'demo-obs1';
const NOTE = 'Merging: the logging fields match the spec.';
const REASON = 'Would reject if the log level were not configurable.';

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];
const facts: string[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node. */
function bd(...args: string[]): Promise<string> {
  let cmd = 'bd';
  let pre: string[] = [];
  if (process.platform === 'win32') {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
      if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
        cmd = 'node';
        pre = [js];
        break;
      }
    }
  }
  return new Promise((resolve, reject) => {
    execFile(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error(`bd ${args.join(' ')} failed: ${stderr || err.message}`)) : resolve(stdout),
    );
  });
}

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // the page or bd briefly busy: try again
    }
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const WS = () => (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
type Target = { type: string; url: string; webSocketDebuggerUrl: string };
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];

async function png(): Promise<Buffer> {
  const page = (await targets()).find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  const ws = new (WS())(page.webSocketDebuggerUrl);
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
  return Buffer.from(data, 'base64');
}
async function capture(name: string): Promise<string> {
  await vscode.commands.executeCommand('notifications.clearAll');
  await sleep(1200);
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), await png());
  return file;
}
async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body });
}

/**
 * Runs `expression` (over `document`) in the webview that has an element matching `marker`, trying every webview target
 * -- a webview is an out-of-process iframe, its page in a nested `#active-frame` when it has one (as reviewAtMerge.demo.ts).
 */
async function inWebview<T>(marker: string, expression: string): Promise<T> {
  const wrapped = `(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; if (!d || !d.querySelector(${JSON.stringify(marker)})) return { none: true }; return { value: (function (document) { return ${expression}; })(d) }; })()`;
  const list = await targets();
  for (const t of list.filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    const ws = new (WS())(t.webSocketDebuggerUrl);
    const r = await new Promise<any>((resolve) => {
      ws.onerror = () => resolve(undefined);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: wrapped, returnByValue: true, awaitPromise: true } }));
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
    const v = r?.result?.value;
    if (v && !v.none) {
      return v.value as T;
    }
  }
  throw new Error(`no webview matches ${marker}`);
}
const inDecision = <T>(expr: string) => inWebview<T>('#btn-merge', expr);
const inDispatch = <T>(expr: string) => inWebview<T>('.page-scroll', expr);

/** Sets a textarea the way typing does: value, then the input event the page saves its state on. */
const typeInto = (id: string, text: string) =>
  inDecision<boolean>(`(() => { const t = document.getElementById(${JSON.stringify(id)}); t.focus(); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);

interface Place {
  zoom: number;
  pane: number;
  card: { id: string; top: number } | null;
  positions: Record<string, number>;
  placeholder: boolean;
}
/** Where a Dispatch-page view is: zoom, pane scroll, and the on-screen top of `.card[data-id]` under `scope` (the one nearest the pane's middle, or `id`). */
const placeOf = (scope: string, id?: string) =>
  inDispatch<Place>(`(() => {
    const pane = document.querySelector('.page-scroll');
    const pr = pane.getBoundingClientRect();
    const t = (document.querySelector('.canvas-surface') || {style: {}}).style.transform || '';
    const m = /scale\\(([\\d.]+)\\)/.exec(t);
    const cards = [...document.querySelectorAll(${JSON.stringify(scope + ' .card[data-id]')})];
    const positions = {};
    cards.forEach((c) => { positions[c.dataset.id] = Math.round(c.getBoundingClientRect().top - pr.top + pane.scrollTop); });
    const want = ${JSON.stringify(id ?? '')};
    const mid = pr.top + pr.height / 2;
    const onScreen = cards.filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > pr.top && r.top < pr.bottom; });
    const pick = want ? cards.find((c) => c.dataset.id === want) : onScreen.sort((a, b) => Math.abs(a.getBoundingClientRect().top - mid) - Math.abs(b.getBoundingClientRect().top - mid))[0];
    return {
      zoom: m ? Number(m[1]) : 1,
      pane: Math.round(pane.scrollTop),
      card: pick ? { id: pick.dataset.id, top: Math.round(pick.getBoundingClientRect().top - pr.top) } : null,
      positions,
      placeholder: /Laying out/.test(document.body.innerText || ''),
    };
  })()`);

const clickText = (selector: string, label: string) =>
  inDispatch<boolean>(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true; })()`);

/**
 * VS Code refuses modal dialogs while an extension-test run hosts it; the one-time first-session disclosure is not
 * reached here (no session starts), but keep the answer ready as reviewAtMerge.demo.ts does.
 */
function acknowledgeFirstSessionPolicy(): void {
  const win = vscode.window as unknown as { showWarningMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: string, ...rest: any[]) =>
    /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
}

suite('your place survives a refresh demo (bw-mysd.7)', function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-keep-place-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    acknowledgeFirstSessionPolicy();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(2000);
  });

  test('1. the decision screen keeps what you typed through a burst of bd changes', async () => {
    await bd('update', DECIDE, '--add-label', 'dispatch-needs-merge');
    await vscode.commands.executeCommand('beadweaver.mergeReviewBead', DECIDE);
    await until('the decision screen', async () => (await inDecision<boolean>('true')) === true, 90_000);
    // bw-xjhp.2: both fields start hidden; show them the way the page does (a rating, then Reject's first click) before typing.
    await inDecision<boolean>(`(() => { document.getElementById('dx-note').hidden = false; document.getElementById('reason').hidden = false; return true; })()`);
    await typeInto('dx-note', NOTE);
    await typeInto('reason', REASON);
    await sleep(500); // the page reports its state to the panel
    await step('Typing a decision note and a reason', '01-decision-before', `The decision screen for \`${DECIDE}\` with a note and a reason typed but not yet sent.`);

    // A burst of changes to the bead's own store record: each one is a bd change event the screen reads.
    for (let n = 1; n <= 5; n++) {
      await bd('update', DECIDE, '--title', `Structured logging (edit ${n})`);
      await sleep(400);
    }
    await until('the changed banner', async () => inDecision<boolean>(`(() => { const b = document.getElementById('bw-changed'); return !!b && !b.hidden; })()`), 60_000);
    const kept = await inDecision<{ note: string; reason: string }>(`({ note: document.getElementById('dx-note').value, reason: document.getElementById('reason').value })`);
    assert.strictEqual(kept.note, NOTE, 'the note survived the burst');
    assert.strictEqual(kept.reason, REASON, 'the reason survived the burst');
    await step(
      'After five bd changes, the text is still there',
      '02-decision-after',
      'Five edits to the bead landed while the screen was open. The screen did not redraw over the typing: it shows a "This bead changed -- Reload" banner, and the note and reason are exactly as typed (Reload keeps them too).',
    );
    facts.push(`decision screen: after 5 bd updates the note is "${kept.note}" and the reason is "${kept.reason}" (banner shown)`);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('2. the Dispatch graph keeps zoom and the card you were on through a model that moves cards', async () => {
    await vscode.commands.executeCommand('beadweaver.openDispatch');
    await until('the Dispatch page', async () => (await inDispatch<boolean>('true')) === true, 90_000);
    await until('the Dispatch tab', () => clickText('button[role="tab"]', 'Dispatch'));
    await sleep(500);
    await until('the Graph view', () => clickText('.views button', 'Graph'));
    await until('the graph drawn', async () => Object.keys((await placeOf('.tree-viewport')).positions).length > 0);
    await sleep(1000);

    // Zoom in with Ctrl+wheel (the gesture the page answers), then scroll down the pane.
    const idle = await placeOf('.tree-viewport');
    await inDispatch<boolean>(`(() => { const box = document.querySelector('.tree-viewport'); const r = box.getBoundingClientRect(); box.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -300, clientX: r.left, clientY: r.top, bubbles: true, cancelable: true })); return true; })()`);
    await sleep(600);
    const zoomed = await placeOf('.tree-viewport');
    assert.notStrictEqual(zoomed.zoom, idle.zoom, 'premise: the Ctrl+wheel zoomed the graph');
    await inDispatch<boolean>(`(() => { const p = document.querySelector('.page-scroll'); p.scrollTo({ top: Math.min(300, p.scrollHeight) }); return true; })()`);
    await sleep(600);
    const before = await placeOf('.tree-viewport');
    assert.ok(before.card, 'premise: a card is on screen');
    await step('The graph zoomed in and scrolled to a card', '03-graph-before', `Zoom ${before.zoom.toFixed(2)}x (it was ${idle.zoom.toFixed(2)}x), card \`${before.card!.id}\` ${before.card!.top}px below the top of the pane.`);

    // Writes that move cards: start work on one bead, close another, put a blocker on a third.
    await bd('update', 'demo-eng5', '--status', 'in_progress');
    await bd('close', 'demo-eng7', '--reason', 'demo');
    await bd('update', 'demo-obs2', '--status', 'in_progress');
    await until('cards to move', async () => {
      const now = await placeOf('.tree-viewport', before.card!.id);
      return Object.keys(before.positions).some((id) => id in now.positions && now.positions[id] !== before.positions[id]);
    }, 90_000);
    await sleep(1500);
    const after = await placeOf('.tree-viewport', before.card!.id);
    assert.strictEqual(after.zoom, before.zoom, 'the zoom is the reader\'s, not a refit');
    assert.ok(after.card && Math.abs(after.card.top - before.card!.top) <= 2, `the card moved on screen from ${before.card!.top} to ${after.card?.top}`);
    await step('Cards moved; the zoom and the card stayed put', '04-graph-after', `Three beads changed state and the model moved cards. Zoom is still ${after.zoom.toFixed(2)}x and \`${after.card!.id}\` is ${after.card!.top}px below the top of the pane (was ${before.card!.top}px).`);
    facts.push(`graph: zoom ${before.zoom} -> ${after.zoom}; ${before.card!.id} top ${before.card!.top} -> ${after.card!.top}px`);
  });

  test('3. the Dependencies view keeps its scroll through a refresh', async () => {
    await until('the Dependencies view', () => clickText('.views button', 'Dependencies'));
    await sleep(800);
    await until('the beads laid out', async () => Object.keys((await placeOf('.dep-canvas')).positions).length > 20, 90_000);
    await sleep(1500);

    // Select a bead low in the graph so the view has a bead to hold still, then scroll down to it.
    const lows = await placeOf('.dep-canvas');
    const ids = Object.keys(lows.positions).sort((a, b) => lows.positions[b] - lows.positions[a]);
    const pick = ids[Math.min(2, ids.length - 1)];
    await inDispatch<boolean>(`(() => { document.querySelector('.dep-canvas .card[data-id="${pick}"]').click(); return true; })()`);
    await sleep(800);
    await inDispatch<boolean>(`(() => { const p = document.querySelector('.page-scroll'); const c = document.querySelector('.dep-canvas .card[data-id="${pick}"]'); p.scrollTo({ top: Math.max(0, p.scrollTop + c.getBoundingClientRect().top - p.getBoundingClientRect().top - 200) }); return true; })()`);
    await sleep(800);
    const before = await placeOf('.dep-canvas', pick);
    assert.ok(before.pane > 0, `premise: the view is scrolled down (${before.pane})`);
    await step('The Dependencies view scrolled down to a bead', '05-deps-before', `Beads level, scrolled ${before.pane}px down, \`${pick}\` ${before.card?.top}px below the top of the pane.`);

    // A refresh that moves cards: a new blocker edge near the top of the graph and a state change.
    await bd('update', 'demo-eng6', '--status', 'in_progress');
    await bd('dep', 'add', 'demo-obs5', 'demo-doc6'); // the last alert bead now also waits on the docs site: no cycle
    await until('cards to move', async () => {
      const now = await placeOf('.dep-canvas', pick);
      return Object.keys(before.positions).some((id) => id in now.positions && now.positions[id] !== before.positions[id]);
    }, 90_000);
    await sleep(1500);
    const after = await placeOf('.dep-canvas', pick);
    assert.ok(after.pane > 0, `the view did not jump to the top (${after.pane})`);
    assert.ok(after.card && before.card && Math.abs(after.card.top - before.card.top) <= 2, `the bead moved on screen from ${before.card?.top} to ${after.card?.top}`);
    assert.strictEqual(after.placeholder, false, 'no "Laying out" placeholder in place of the graph');
    await step('After a refresh: still scrolled to the same bead', '06-deps-after', `Cards were re-laid out under a refresh. The pane is at ${after.pane}px (was ${before.pane}px) and \`${pick}\` is ${after.card!.top}px below the top (was ${before.card!.top}px); the graph was never swapped for a placeholder.`);
    facts.push(`dependencies: pane ${before.pane} -> ${after.pane}; ${pick} top ${before.card!.top} -> ${after.card!.top}px`);
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
      } catch {
        // best effort
      }
    }
  });

  suiteTeardown(() => {
    if (!OUT || steps.length === 0) {
      return;
    }
    const lines = [
      '# Demo: your place survives a refresh',
      '',
      `Generated by \`npm run demo:keep-place\` on ${new Date().toISOString().slice(0, 10)} against a freshly reset complex \`bw-demo\` ([docs/testing.md](../../testing.md)), in a real VS Code window. The \`bd\` writes between each before and after screenshot are real; each scene asserts what it claims before its screenshot is written.`,
      '',
      'Epic bw-mysd, Customer value: bd refreshes used to move your viewport, drop your focus and wipe half-typed input. Now they do not.',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    lines.push('## Measured', '', ...facts.map((f) => `- ${f}`), '');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
