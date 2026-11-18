import * as assert from 'assert';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { NOW, bead, blocks } from '../dispatch/model/fixture';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const ENTRY = path.join(ROOT, 'webview', 'dispatch', 'planner.tsx');

/** Compiles planner.tsx to an in-memory CommonJS module, as dispatchPolish.test.ts does for components.tsx. */
function loadPlanner(): any {
  const result = esbuildLib.buildSync({
    entryPoints: [ENTRY],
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
  const mod = new Module(ENTRY, undefined);
  mod.filename = ENTRY;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(ENTRY));
  (mod as any)._compile(result.outputFiles[0].text, ENTRY);
  return mod.exports;
}

const { Planner } = loadPlanner();

suite('Planner: When this batch lands and the release valve render under the planner (bw-1wr.10)', () => {
  const issues = [
    bead('bw-r1', { parent: 'bw-e1' }),
    bead('bw-r2', { priority: 3 }),
    bead('bw-e1', { issueType: 'epic', title: 'Alpha' }),
    bead('bw-w1', { dependencies: blocks('bw-r1') }),
    bead('bw-w2', { dependencies: blocks('bw-r2') }),
    bead('bw-hm', { status: 'in_progress', labels: ['dispatch-needs-merge'] }),
    bead('bw-hi', { status: 'in_progress', labels: ['dispatch-needs-input'] }),
    bead('bw-m1', { dependencies: blocks('bw-hm') }),
  ];
  const view = (cap: number) => buildDispatchView(deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, { rankMode: 'epic', cap, gateLabels: [], staleAfterDays: 5 }), undefined);
  const html = (cap: number) => render(h(Planner, { view: view(cap), onPick: () => {}, onSling: () => {} })) as string;
  const section = (s: string, label: string) => new RegExp(`<section class="[^"]*" aria-label="${label}">([\\s\\S]*?)</section>`).exec(s)![1];

  test('the batch-lands list follows the batch: a wider batch opens more', () => {
    assert.deepStrictEqual(view(1).planner.batch, ['bw-r1']);
    const one = section(html(1), 'Beads freed by this batch');
    assert.match(one, /bw-w1/);
    assert.doesNotMatch(one, /bw-w2/);
    const two = section(html(2), 'Beads freed by this batch');
    assert.match(two, /bw-w1/);
    assert.match(two, /bw-w2/);
    assert.match(two, /frees 2 beads/);
  });

  test('the valve lists held beads most-freeing first, each with its freed count', () => {
    const valve = section(html(1), 'Held beads that free the most work');
    assert.ok(valve.indexOf('bw-hm') < valve.indexOf('bw-hi'), valve);
    assert.match(valve, /frees 1/);
    assert.match(valve, /frees 0/);
  });

  test('every lands and valve entry is a bead button that picks its bead (the host selects it and focuses its epic)', () => {
    const page = fs.readFileSync(ENTRY, 'utf8');
    assert.match(page, /lands\.map\(\(r\) => \([\s\S]*?onClick=\{\(\) => onPick\(r\.id\)\}/);
    assert.match(page, /planner\.valve\.map\(\(e\) => \([\s\S]*?onClick=\{\(\) => onPick\(e\.id\)\}/);
  });
});
