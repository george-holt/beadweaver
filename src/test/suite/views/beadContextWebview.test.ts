import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { beadContext, contextProps } from '../../../views/beadContext';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const source = (file: string) => fs.readFileSync(path.join(ROOT, 'webview', 'dispatch', file), 'utf8');
const uses = (text: string) => text.match(/\{\.\.\.contextProps\(/g)?.length ?? 0;

suite('contextProps: the attribute the Preact Dispatch page spreads onto a bead element', () => {
  test('is data-vscode-context holding the same JSON the server-rendered pages carry', () => {
    assert.deepStrictEqual(contextProps('bw-a', 'ready'), { 'data-vscode-context': JSON.stringify(beadContext('bw-a', 'ready')) });
  });
});

suite('the Dispatch page: every place a bead is drawn carries its context menu attribute', () => {
  // One per element that stands for a bead: a click selects it, so a right-click offers the menu.
  test('components.tsx: slot cell, held cell, bead row, unblock-path link, bead column header, epic list row, epic map card', () => {
    assert.strictEqual(uses(source('components.tsx')), 7);
  });

  test('graph.tsx: the tile (shared by the epic graph and the no-epic list) and the epic capstone', () => {
    assert.strictEqual(uses(source('graph.tsx')), 2);
  });

  test('planner.tsx: in-session card, batch card, held card, candidate row', () => {
    assert.strictEqual(uses(source('planner.tsx')), 4);
  });

  test('the page posts no message for the menu: the bead elements neither post nor listen for contextmenu', () => {
    for (const f of ['components.tsx', 'graph.tsx', 'planner.tsx']) {
      assert.ok(!/postMessage\(|contextmenu|onContextMenu/i.test(source(f)), f);
    }
  });
});
