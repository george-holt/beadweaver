/**
 * Emphasis styles (bw-ysqd), seen on the real decision screen in a real extension host: driven by
 * scripts/demo/run-emphasis-demo.js. The "Merge" decision (renderDecisionPanel, kind 'ready') is opened under Dark Modern and
 * the eye is drawn to three things the explainer lights -- a paragraph (Customer value), a phrase (a criterion's claim) and
 * the Merge button -- first as the film does today (HIGHLIGHT, beatCues.ts: a 3 px gold outline), then as EMPHASIS
 * (emphasis.ts: dim the rest and a warm wash for a block, a highlighter swipe for text, a fading ring for a button).
 * Writes docs/demos/emphasis-styles/ (screenshots, README.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { renderDecisionPanel } from '../../views/decisionHtml';
import { OUTLINE_HIGHLIGHT as HIGHLIGHT } from './beatCues';
import { EMPHASIS, CLEAR_EMPHASIS } from './emphasis';

const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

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
      if (m.id === 1) {
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    };
  });
  ws.close();
  return result;
}

/**
 * Calls `fn` (an expression for a function of one document) on the decision panel's own document, the webview's inner frame,
 * from its outer frame: the inner frame's CSP allows no eval, and HIGHLIGHT and EMPHASIS work on `el.ownerDocument`.
 */
async function inPanel<T>(fn: string): Promise<T> {
  const wrapped = `(() => { const f = document.querySelector('iframe#active-frame'); const d = f && f.contentDocument; if (!d || !d.getElementById('btn-merge')) return null; return (${fn})(d); })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url) && x.webSocketDebuggerUrl)) {
    try {
      const r = await cdp('Runtime.evaluate', { expression: wrapped, returnByValue: true }, t);
      if (r.result?.value !== null && r.result?.value !== undefined) {
        return r.result.value as T;
      }
    } catch {
      // a frame that went away or is not a webview: try the next
    }
  }
  throw new Error('no webview frame holds the decision panel');
}

const issue = (over: Partial<Issue> = {}): Issue => ({ id: 'demo-hello.1', title: 'Parse arguments', status: 'in_progress', priority: 2, issueType: 'task', dependencies: [], ...over });

const CUSTOMER_VALUE = 'someone at a terminal is greeted, by name and in their language if they give them, and seen off; a first-time user can learn every command from the README.';
const CRITERIA = [
  "1. `python hello.py` prints 'Hello, world!'",
  "2. `--name`, `--lang` and `--bye` are accepted",
  '3. [review] the flag reads well',
].join('\n');

const shots: { name: string; title: string; note: string }[] = [];

/** One screenshot of the whole window, after letting any smooth scroll and fade settle. */
async function shoot(name: string, title: string, note: string, settleMs = 900): Promise<void> {
  await sleep(settleMs);
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
  shots.push({ name, title, note });
}

const apply = (fn: string, selector: string, mode?: string, index = 0): string => `(d) => (${fn})(d.querySelectorAll(${JSON.stringify(selector)})[${index}], ${JSON.stringify(mode ?? null)})`;
/** The second criterion row: an ordinary row, not the [review] one the panel selects (its blue would tint any gold laid over it). */
const TEXT_INDEX = 1;
const BLOCK = 'h2 + p';
const TEXT = '.ac-text';
const BUTTON = '#btn-merge';

suite('bw-ysqd: emphasis styles on the decision screen', function () {
  suiteSetup(async function () {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    assert.ok(PORT, 'BW_DEMO_DEBUG_PORT is not set');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(2000);
  });

  test('the same screen, plain, as the film lights it today, and as it would be lit instead', async function () {
    this.timeout(180000);
    await vscode.workspace.getConfiguration('workbench').update('colorTheme', 'Default Dark Modern', vscode.ConfigurationTarget.Global);
    await sleep(2500);
    const p = vscode.window.createWebviewPanel('beadweaver.demo.emphasis', 'Merge demo-hello.1?', vscode.ViewColumn.One, { enableScripts: true });
    p.webview.html = renderDecisionPanel({ kind: 'ready', issue: issue({ acceptanceCriteria: CRITERIA }), demoMedia: [] }, CUSTOMER_VALUE);
    // As the film frames it: the panel alone, across the window (no explorer, no chat, no bottom panel).
    for (const c of ['workbench.action.closeSidebar', 'workbench.action.closeAuxiliaryBar', 'workbench.action.closePanel']) await vscode.commands.executeCommand(c);
    await sleep(2500);
    assert.strictEqual(await inPanel<boolean>(`(d) => !!d.querySelector(${JSON.stringify(BLOCK)}) && !!d.querySelector(${JSON.stringify(TEXT)})`), true, 'the panel has a customer-value paragraph and a criterion');

    const clear = async (): Promise<void> => {
      await inPanel(`(d) => { for (const o of d.querySelectorAll('[data-bw-highlight]')) { o.style.outline = ''; o.style.boxShadow = ''; o.removeAttribute('data-bw-highlight'); } return true; }`);
      await inPanel(CLEAR_EMPHASIS);
    };

    await shoot('0-plain', 'Plain', 'No emphasis.');

    // Today: HIGHLIGHT, a 3 px gold outline and inset ring.
    for (const [name, sel, what] of [['1-today-block', BLOCK, 'the Customer value paragraph'], ['1-today-text', TEXT, "a criterion's claim"], ['1-today-button', BUTTON, 'the Merge button']] as const) {
      await inPanel(apply(HIGHLIGHT, sel, undefined, sel === TEXT ? TEXT_INDEX : 0));
      await shoot(name, `Today: ${what}`, 'HIGHLIGHT (beatCues.ts): a 3 px solid #e5c07b outline, 3 px out, and an inset ring.');
      await clear();
    }

    // Instead: EMPHASIS.
    await inPanel(apply(EMPHASIS, BLOCK, 'block'));
    assert.strictEqual(await inPanel<boolean>(`(d) => d.querySelectorAll('[data-bw-dim]').length > 0 && d.defaultView.getComputedStyle(d.querySelector(${JSON.stringify(BLOCK)})).backgroundImage.includes('gradient')`), true, 'the rest is dimmed and the block has its wash');
    await shoot('2-block', 'Instead: the Customer value paragraph', 'Everything else at 40%; a warm 14% wash and a soft glow on the paragraph; no edge.');
    await clear();

    await inPanel(apply(EMPHASIS, TEXT, 'text', TEXT_INDEX));
    await shoot('3-text', "Instead: a criterion's claim", 'A highlighter swipe over the lower part of the words.');
    await clear();

    await inPanel(apply(EMPHASIS, BUTTON, 'button'));
    await sleep(700); // the scroll
    for (const [ms, label] of [[0, 'pulse starts'], [450, 'ring growing'], [900, 'ring wide, fading'], [1500, 'second pulse, ring small again']] as const) {
      await inPanel(`(d) => { const a = d.querySelector(${JSON.stringify(BUTTON)}).__bwPulse; a.pause(); a.currentTime = ${ms}; return true; }`);
      await shoot(`4-button-${ms}ms`, `Instead: the Merge button, ${label} (${ms} ms)`, 'A ring that expands and fades, twice; a faint warm glow stays.', 200);
    }
    await inPanel(`(d) => { d.querySelector(${JSON.stringify(BUTTON)}).__bwPulse.finish(); return true; }`);
    await shoot('4-button-after', 'Instead: the Merge button, after the pulse', 'What a held frame shows: the faint warm glow.', 200);
    await clear();
    p.dispose();
  });

  suiteTeardown(() => {
    if (shots.length === 0) {
      return;
    }
    const md = [
      '# Emphasis styles on the decision screen (bw-ysqd)',
      '',
      "The explainer lights things with `HIGHLIGHT` (src/test/demo/beatCues.ts): a 3 px gold outline. The proposal is `EMPHASIS` (src/test/demo/emphasis.ts): dim the rest and a warm wash for a block, a highlighter swipe for text, a fading ring for a button. Captured by `npm run demo:emphasis` on the real decision panel (`renderDecisionPanel`, kind `ready`) under Dark Modern.",
      '',
      ...shots.flatMap((s) => [`## ${s.title}`, '', s.note, '', `![${s.title}](screenshots/${s.name}.png)`, '']),
    ].join('\n');
    fs.writeFileSync(path.join(OUT, 'README.md'), md);
  });
});
