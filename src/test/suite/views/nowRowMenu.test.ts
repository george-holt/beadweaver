import * as assert from 'assert';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h as hyper } from 'preact';
import { deriveDispatch, DispatchPrefs } from '../../../dispatch/model/dispatch';
import { buildLanesView } from '../../../views/dispatchGraphModel';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { buildNowView } from '../../../views/nowModel';
import { bead, NOW } from '../dispatch/model/fixture';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 };

/** Bundle one webview source file to an in-memory CommonJS module (webview/ is outside tsc's rootDir; see moreActions.test.ts). */
function load(entry: string): any {
  const file = path.join(ROOT, entry);
  const out = esbuildLib.buildSync({ entryPoints: [file], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', jsxImportSource: 'preact', external: ['preact', 'preact/hooks', 'preact/jsx-runtime'], loader: { '.css': 'empty' }, logLevel: 'silent' });
  const mod = new Module(file, undefined);
  mod.filename = file;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(file));
  (mod as any)._compile(out.outputFiles[0].text, file);
  return mod.exports;
}

const { NowTab } = load('webview/dispatch/now.tsx');
const { Card } = load('webview/dispatch/graph.tsx');
const h = hyper as (...args: any[]) => unknown;

// bw-jpbr AC4: the Now tab's Needs You row for a session-waiting bead offers Show session (the webview context menu).
suite('Now tab: a Needs You row carries its bead\'s context menu (bw-jpbr AC4)', () => {
  const issues = [bead('bw-w', { status: 'in_progress', labels: ['dispatch-running'], metadata: { claude_session_id: 's-w' } })];
  const model = deriveDispatch({ issues, liveSessions: new Set(['bw-w']), terminalSessions: new Set(['bw-w']), waitingSessions: new Set(['bw-w']), now: NOW }, PREFS);
  const view = buildDispatchView(model, undefined, undefined, NOW, buildNowView(model, undefined));

  const tab = (nowView: typeof view.nowView): string =>
    render(h(NowTab, { nowView, upNext: [], onSelect: () => undefined, onPeek: () => undefined, onShowInGraph: () => undefined, onSling: () => undefined, onOpenPlanner: () => undefined, pending: {}, failures: {} }));

  test('the row\'s data-vscode-context is a bead context in a state the manifest\'s Show Session entry covers', () => {
    const html = tab(view.nowView);
    const attr = /<button[^>]*data-vscode-context="([^"]*)"[^>]*>/.exec(html.slice(html.indexOf('now-needsyou')))?.[1];
    assert.ok(attr, `no context on the Needs You row: ${html}`);
    const ctx = JSON.parse(attr!.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    assert.strictEqual(ctx.id, 'bw-w');
    assert.strictEqual(ctx.webviewSection, 'bead');
    assert.strictEqual(ctx.beadState, 'in-session');
    assert.strictEqual(ctx.beadTerminal, true);
    const entry = (manifest.contributes.menus['webview/context'] as { command: string; when: string }[]).find((e) => e.command === 'beadweaver.showSessionBead')!;
    const states = /beadState =~ \/\^\(([^)]*)\)\$\//.exec(entry.when)![1].split('|');
    assert.ok(states.includes(ctx.beadState), entry.when);
    assert.strictEqual(ctx.beadManual, false, 'the entry is hidden on a manual claim');
  });

  // bw-byxb AC1/AC2: the Now entry is the Graph's Card, carrying the very same menu as that bead's graph card.
  test('the Now card is a Card with the same data-vscode-context as the same bead\'s Graph card', () => {
    const html = tab(view.nowView);
    const attrOf = (s: string) => /<button[^>]*class="card [^"]*"[^>]*data-vscode-context="([^"]*)"/.exec(s)?.[1];
    const nowAttr = attrOf(html.slice(html.indexOf('now-needsyou')));
    assert.ok(nowAttr, `no Card on the Needs You column: ${html}`);
    assert.ok(!html.includes('now-row'), 'no plain text rows are left');
    const graphCard = buildLanesView(model, {}).lanes.flatMap((l) => l.columns.flat()).find((c) => c.id === 'bw-w')!;
    const graphHtml = render(h(Card, { c: graphCard, at: { x: 0, y: 0 }, now: NOW, onSelect() {}, onPeek() {}, onRightClick() {}, onHover() {}, tabIndex: 0, onKeyDown() {}, cardRef() {}, showCritical: false, dim: false }));
    assert.strictEqual(nowAttr, attrOf(graphHtml));
  });

  test('a selected card shows its one hop (Show in graph) under it', () => {
    const selected = buildNowView(model, undefined, 'bw-w');
    const html = tab(selected);
    assert.match(html, /class="card[^"]*selected[^"]*"/);
    assert.match(html, /Show in graph/);
  });
});
