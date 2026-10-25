import * as assert from 'assert';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
import * as vscode from 'vscode';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PAGE = path.join(ROOT, 'webview', 'dispatch');

/** Compiles `components.tsx` to an in-memory CommonJS module, as dispatchPolish.test.ts does. */
function loadComponents(): any {
  const entryFile = path.join(PAGE, 'components.tsx');
  const result = esbuildLib.buildSync({
    entryPoints: [entryFile],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  const mod = new Module(entryFile, undefined);
  mod.filename = entryFile;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(entryFile));
  (mod as any)._compile(code, entryFile);
  return mod.exports;
}

const STRIPES = ['blue', 'orange', 'purple', 'neutral'];
const TITLES = [
  'Lanes graph: bus routing so edges heading the same way share one trunk',
  'Capacity meters',
  'Merge queue squash-merges, pushes, records merged_commit and closes the bead',
  'Dale cut: the assembled film with narration, captions and cursor end to end',
  'Ask form',
];

/** 41 epics, the count in the bw-tqqv report, cycling through every live state and title length. */
function epicCards() {
  return Array.from({ length: 41 }, (_, n) => ({
    id: `bw-e${String(n).padStart(3, '0')}`,
    title: TITLES[n % TITLES.length],
    capstone: n % 3 === 0 ? 'Capstone: a user-point-of-view demo of the change' : '',
    capstoneText: n % 3 === 0 ? [{ text: 'Capstone: a user-point-of-view demo of the change' }] : [],
    rank: n + 1,
    stripe: STRIPES[n % STRIPES.length],
    open: 12,
    bar: { done: 3, inSession: n % 3 === 0 ? 1 : 0, held: n % 3 === 1 ? 2 : 0, eligible: 4, gated: 2, blocked: 3 },
    live: (['session', 'parked', 'none'] as const)[n % 3],
    needs: n % 4 === 0 ? [{ id: 'bw-e001', rank: 2, title: 'Capacity meters' }] : [],
    unblocks: n % 5 === 0 ? [{ id: 'bw-e002', rank: 3, title: 'Merge queue squash-merges and closes the bead' }] : [],
  }));
}

/** Widths in px: a narrow side panel, a typical editor column, a wide editor, and the 8-column row in the report. */
const WIDTHS = [320, 800, 1400, 2100];

/**
 * Runs in the webview (real Chromium layout): for each width, every card must sit inside its own grid cell,
 * no two cards' border boxes may overlap, and every element inside a card must stay inside that card or, when
 * its text is wider than its box, be cut with an ellipsis. Posts the list of failures back.
 */
const PROBE = `
(() => {
  const vscode = acquireVsCodeApi();
  const failures = [];
  const frame = document.getElementById('frame');
  const T = 0.5;
  const inside = (a, b) => a.left >= b.left - T && a.top >= b.top - T && a.right <= b.right + T && a.bottom <= b.bottom + T;
  const overlap = (a, b) => a.left < b.right - T && b.left < a.right - T && a.top < b.bottom - T && b.top < a.bottom - T;
  for (const w of ${JSON.stringify(WIDTHS)}) {
    frame.style.width = w + 'px';
    const cards = [...frame.querySelectorAll('.cards > li > button')];
    if (cards.length !== 41) failures.push(w + 'px: ' + cards.length + ' cards rendered, expected 41');
    const rects = cards.map((c) => c.getBoundingClientRect());
    cards.forEach((card, i) => {
      const r = rects[i];
      const name = w + 'px ' + card.querySelector('.id').textContent;
      if (r.width < 1 || r.height < 1) failures.push(name + ': card has no size');
      if (!inside(r, card.parentElement.getBoundingClientRect())) failures.push(name + ': card spills out of its grid cell');
      for (let j = i + 1; j < cards.length; j++) {
        if (overlap(r, rects[j])) failures.push(name + ' overlaps ' + cards[j].querySelector('.id').textContent);
      }
      for (const el of card.querySelectorAll('*')) {
        const er = el.getBoundingClientRect();
        if (er.width === 0 && er.height === 0) continue;
        if (!inside(er, r)) failures.push(name + ': .' + el.className + ' is drawn outside its card');
        const cs = getComputedStyle(el);
        if (el.scrollWidth > el.clientWidth + 1 && cs.display !== 'inline' && !(cs.textOverflow === 'ellipsis' && cs.overflowX === 'hidden')) {
          failures.push(name + ': .' + el.className + ' text is clipped without an ellipsis');
        }
        if (el.scrollHeight > el.clientHeight + 1 && cs.display !== 'inline' && cs.overflowY === 'hidden') {
          failures.push(name + ': .' + el.className + ' text is cut off vertically');
        }
      }
      const cs = getComputedStyle(card);
      if (card.scrollHeight > card.clientHeight + 1 && cs.overflowY === 'hidden') failures.push(name + ': card cuts off its own text');
    });
  }
  vscode.postMessage({ failures });
})();
`;

function page(css: string, body: string): string {
  // The bundled stylesheet's @font-face url() is relative to dist/webview; it is not needed to measure layout.
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>${css}</style></head>
<body><div id="frame">${body}</div><script>${PROBE}</script></body></html>`;
}

suite('Epic map layout (bw-tqqv): 41 epic cards never overlap and keep their text and borders in their own box', () => {
  test('measured in a real webview at 320, 800, 1400 and 2100px, with the shipped dispatch stylesheet', async function () {
    this.timeout(30000);
    const cssFile = path.join(ROOT, 'dist', 'webview', 'dispatch.css');
    assert.ok(fs.existsSync(cssFile), `${cssFile} exists (npm run compile builds it)`);
    const { EpicMap } = loadComponents();
    const markup = render(h(EpicMap, { cards: epicCards(), filter: 'all', onFilter: () => {}, onOpen: () => {} }));
    const panel = vscode.window.createWebviewPanel('bw-test.epicMapLayout', 'Epic map layout', vscode.ViewColumn.One, { enableScripts: true });
    try {
      const result = new Promise<{ failures: string[] }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('the webview never reported its measurements')), 25000);
        panel.webview.onDidReceiveMessage((m) => (clearTimeout(timer), resolve(m)));
      });
      panel.webview.html = page(fs.readFileSync(cssFile, 'utf8'), markup);
      const { failures } = await result;
      assert.deepStrictEqual(failures.slice(0, 15), [], `${failures.length} layout failure(s)`);
    } finally {
      panel.dispose();
    }
  });
});
