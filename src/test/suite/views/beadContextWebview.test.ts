import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { beadContext, contextProps } from '../../../views/beadContext';
import { PLANNING_VIEW_TYPE } from '../../../views/planningPanel';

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
  test('components.tsx: bead row, unblock-path link, the selected row\'s expanded detail, a Peek neighbour link, a mention pill (bw-suxd.6; the epic list row went with the epic column, bw-qsau)', () => {
    assert.strictEqual(uses(source('components.tsx')), 5);
  });

  test('graph.tsx: the card and Peek (bw-vczt.7, was bw-pqcq\'s popover); the epic lane header is the shared epicBox.tsx control (bw-tzap.6; No epic has none)', () => {
    // The card builds its attribute once (`const ctx = contextProps(`, bw-hnwp: shared with its ⋯ button); Peek spreads one.
    assert.strictEqual(uses(source('graph.tsx')), 1);
    assert.strictEqual(source('graph.tsx').match(/const ctx = contextProps\(/g)?.length, 1);
    // Spread conditionally: Other / No epic get no context menu.
    assert.strictEqual(source('epicBox.tsx').match(/\{\.\.\.\(data\.other \? \{\} : contextProps\(/g)?.length, 1);
  });

  test('planner.tsx: in-session card, batch card, held card, candidate row, batch-lands entry, valve entry', () => {
    assert.strictEqual(uses(source('planner.tsx')), 6);
  });

  test('the page posts no message for the menu: the bead elements neither post nor listen for contextmenu', () => {
    for (const f of ['components.tsx', 'graph.tsx', 'planner.tsx']) {
      assert.ok(!/postMessage\(|contextmenu|onContextMenu/i.test(source(f)), f);
    }
  });
});

suite('the Planning Board (bw-1wr.3): a card gets the same bead menu as the Dispatch page', () => {
  const board = () => fs.readFileSync(path.join(ROOT, 'webview', 'planning', 'board.tsx'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  test('board.tsx spreads contextProps onto the card, with the bead state, session, terminal, manual claim and hold', () => {
    // Built once (`const ctx`, bw-hnwp) and spread onto the card; the same object goes to its ⋯ button.
    assert.strictEqual(board().match(/const ctx = contextProps\(/g)?.length, 1);
    assert.match(board(), /contextProps\(card\.id, card\.state, card\.session, card\.terminal, card\.manualClaim, false, card\.held\)/);
    assert.ok(!/contextmenu|onContextMenu/i.test(board()));
  });

  test('every webview/context bead entry matches the Planning panel\'s view type, so its menu is the shared one', () => {
    const entries = (manifest.contributes.menus['webview/context'] as { when?: string }[]).filter((e) => e.when?.includes("webviewSection == 'bead'"));
    assert.ok(entries.length > 0);
    for (const e of entries) {
      const re = /webviewId =~ \/(.+?)\/ &&/.exec(e.when!)?.[1];
      assert.ok(re && new RegExp(re).test(PLANNING_VIEW_TYPE), e.when);
    }
  });
});
