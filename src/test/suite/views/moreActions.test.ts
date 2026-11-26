import * as assert from 'assert';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h as hyper } from 'preact';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

/** Bundle one webview source file to an in-memory CommonJS module (webview/ is outside tsc's rootDir; see beadweaverMark.test.ts). */
function load(entry: string): any {
  const file = path.join(ROOT, entry);
  const out = esbuildLib.buildSync({ entryPoints: [file], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', jsxImportSource: 'preact', external: ['preact', 'preact/hooks', 'preact/jsx-runtime'], logLevel: 'silent' });
  const mod = new Module(file, undefined);
  mod.filename = file;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(file));
  (mod as any)._compile(out.outputFiles[0].text, file);
  return mod.exports;
}

const { MoreActions, openNativeMenu, MORE_ACTIONS_LABEL } = load('webview/shared/MoreActions.tsx');

const card = { id: 'bw-a', title: 'A bead', issueType: 'task', priority: 2, state: 'ready', waitingOn: 0, session: undefined, terminal: false, manualClaim: false, held: false };

/** The `<button ...>` open tags in `html`, so an assertion reads one element's attributes. */
const buttons = (html: string): string[] => html.match(/<button\b[^>]*>/g) ?? [];
const nth = (html: string, i: number): string => buttons(html)[i] ?? '';
const h = hyper as (...args: any[]) => unknown;

suite('the ⋯ More Actions button (bw-hnwp)', () => {
  test('MoreActions is a button labelled "More Actions…", aria-haspopup=menu, with the codicon-ellipsis glyph and the card\'s context', () => {
    const html = render(h(MoreActions, { context: { 'data-vscode-context': '{"id":"bw-a"}' } }));
    const tag = nth(html, 0);
    assert.ok(tag.includes('type="button"'), tag);
    assert.ok(tag.includes(`aria-label="${MORE_ACTIONS_LABEL}"`) && tag.includes(`title="${MORE_ACTIONS_LABEL}"`), tag);
    assert.ok(tag.includes('aria-haspopup="menu"'), tag);
    assert.ok(tag.includes('data-vscode-context='), tag);
    assert.ok(html.includes('codicon-ellipsis'), html);
    assert.strictEqual(MORE_ACTIONS_LABEL, 'More Actions…');
  });

  test('the selected card\'s button carries .shown so it is visible without hover', () => {
    assert.ok(nth(render(h(MoreActions, { context: { 'data-vscode-context': '{}' }, shown: true })), 0).includes('shown'));
    assert.ok(!nth(render(h(MoreActions, { context: { 'data-vscode-context': '{}' } })), 0).includes('shown'));
  });

  test('openNativeMenu dispatches a bubbling, cancelable contextmenu at the button (clientX/Y at it): the native menu\'s own event', () => {
    class FakeMouseEvent extends Event {
      clientX: number;
      clientY: number;
      constructor(type: string, init: { bubbles?: boolean; cancelable?: boolean; clientX?: number; clientY?: number }) {
        super(type, init);
        this.clientX = init.clientX ?? 0;
        this.clientY = init.clientY ?? 0;
      }
    }
    const g = globalThis as any;
    const saved = g.MouseEvent;
    g.MouseEvent = FakeMouseEvent;
    try {
      const seen: FakeMouseEvent[] = [];
      const button = { getBoundingClientRect: () => ({ left: 100, width: 20, bottom: 50 }), dispatchEvent: (e: FakeMouseEvent) => (seen.push(e), true) };
      openNativeMenu(button);
      assert.strictEqual(seen.length, 1);
      assert.strictEqual(seen[0].type, 'contextmenu');
      assert.ok(seen[0].bubbles && seen[0].cancelable);
      assert.deepStrictEqual([seen[0].clientX, seen[0].clientY], [110, 50]);
    } finally {
      g.MouseEvent = saved;
    }
  });

  test('clicking it stops propagation (the card\'s open/select does not also fire), then opens the menu', () => {
    const html = read('webview', 'shared', 'MoreActions.tsx');
    assert.match(html, /e\.stopPropagation\(\);\s*openNativeMenu\(e\.currentTarget as HTMLElement\)/);
  });

  test('Board: each card has a ⋯ button beside the card button, not inside it (no nested buttons)', () => {
    const { Board } = load('webview/planning/board.tsx');
    const board = { filter: { epic: 'all', type: 'all' }, epicOptions: [], typeOptions: [], columns: [{ bucket: 'ready', label: 'Ready', cards: [card] }] };
    const html = render(h(Board, { board, onFilter() {}, onOpen() {} }));
    assert.strictEqual(buttons(html).length, 2);
    assert.ok(nth(html, 1).includes('aria-haspopup="menu"') && nth(html, 1).includes('aria-label="More Actions…"'));
    assert.ok(/<\/button><button[^>]*aria-haspopup="menu"/.test(html), 'the ⋯ button follows the closed card button');
    assert.strictEqual(nth(html, 0).match(/data-vscode-context="([^"]*)"/)?.[1], nth(html, 1).match(/data-vscode-context="([^"]*)"/)?.[1], 'same menu context as the card');
  });

  test('Lanes: a card has a ⋯ button beside it, shown while selected', () => {
    const { Lanes } = load('webview/planning/lanes.tsx');
    const lanes = { selected: 'bw-a', columnLabels: ['a', 'b', 'c', 'd'], lanes: [{ id: 'e', title: 'E', columns: [[{ ...card, selected: true }], [], [], []] }], edges: [] };
    const html = render(h(Lanes, { lanes, onSelect() {} }));
    const more = buttons(html).filter((b) => b.includes('aria-haspopup="menu"'));
    assert.strictEqual(more.length, 1);
    assert.ok(more[0].includes('shown'), more[0]);
    assert.ok(/<\/button><button[^>]*aria-haspopup="menu"/.test(html));
  });

  test('Dispatch graph: the card button is closed before its ⋯ sibling, which shares the card\'s context and is not a pan target', () => {
    const src = read('webview', 'dispatch', 'graph.tsx');
    assert.match(src, /<\/button>\s*<MoreActions context=\{ctx\} shown=\{c\.selected\} tabIndex=\{tabIndex\}/);
    assert.match(src, /\{\.\.\.ctx\}\s*onClick=\{\(\) => onSelect\(c\.id\)\}/);
    assert.match(src, /closest\('\.card, \.more-actions'\)/);
  });

  test('an epic\'s header has a ⋯ button with the epic menu\'s context, beside its box; Other and No epic have none (bw-ddse)', () => {
    const { EpicBoxView } = load('webview/dispatch/epicBox.tsx');
    const box = { x: 0, y: 0, w: 600, h: 40 };
    const data = { id: 'bw-epic', title: 'An epic', other: false, open: 3, done: 1, steps: 2 };
    const html = render(h(EpicBoxView, { box, data, strip: true }));
    const more = buttons(html).filter((b) => b.includes('aria-haspopup="menu"'));
    assert.strictEqual(more.length, 1, html);
    assert.ok(more[0].includes('aria-label="More Actions…"') && more[0].includes('epic-more') && more[0].includes('shown'), more[0]);
    const ctx = JSON.parse(more[0].match(/data-vscode-context="([^"]*)"/)![1].replace(/&quot;/g, '"')) as { beadEpic?: boolean };
    assert.strictEqual(ctx.beadEpic, true, 'the menu is the epic\'s, which offers Start Epic…');
    assert.strictEqual(buttons(render(h(EpicBoxView, { box, data: { ...data, other: true } }))).filter((b) => b.includes('aria-haspopup="menu"')).length, 0, 'Other has no menu');
  });

  test('the Planning page loads codicon.css and allows the font, since the glyph is a codicon', () => {
    const src = read('src', 'views', 'planningPanel.ts');
    assert.ok(src.includes("asset('codicon.css')"));
    assert.ok(/font-src \$\{web\.cspSource\}/.test(src));
  });
});
