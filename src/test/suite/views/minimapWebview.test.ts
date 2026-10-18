import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

suite('the Focus minimap webview: List rows, Map marks and shapes (bw-uczr.9)', () => {
  test('a List row shows the shape, the class marker and the bead look, and clicking it posts the new focus', () => {
    const tsx = read('webview/dispatch/minimap.tsx');
    const row = /function ListRow\(([\s\S]*?)\n\}/.exec(tsx)?.[1] ?? '';
    assert.match(row, /<Shape cls=\{bead\.cls\} \/>/, 'the shape swatch is drawn');
    assert.match(row, /\{shape\.marker\}/, 'the class marker glyph (◀ ▶ ●, blank for other) is drawn');
    assert.match(row, /codicon-\$\{bead\.icon\}/, 'the same look every other view draws (cardLook) is kept');
    assert.match(row, /onClick=\{\(\) => onSelect\(bead\.id\)\}/, 'clicking a row recentres Focus on it, through the shared selection channel');
  });

  test('a Map mark is one bead, shaped by its class, and clicking it posts the new focus', () => {
    const tsx = read('webview/dispatch/minimap.tsx');
    const mark = /layout\.beads\.map\(\(b\) => \(([\s\S]*?)\)\)\}/.exec(tsx)?.[1] ?? '';
    assert.match(mark, /class=\{`mm-mark mm-\$\{b\.cls\}`\}/, "the mark's class carries its own non-colour shape rule (mm-<shape> on Shape)");
    assert.match(mark, /<Shape cls=\{b\.cls\} \/>/);
    assert.match(mark, /onClick=\{\(\) => onSelect\(b\.id\)\}/, 'clicking a mark recentres Focus on it');
  });

  test('Shape draws one of MINIMAP_SHAPES\' tokens, never a literal colour', () => {
    const tsx = read('webview/dispatch/minimap.tsx');
    assert.match(tsx, /class=\{`mm-shape mm-\$\{MINIMAP_SHAPES\[cls\]\.shape\}`\}/);
  });

  test('FocusPane mounts the mini-map beside the board, passing the shared selection through', () => {
    const tsx = read('webview/dispatch/focus.tsx');
    assert.match(tsx, /<MiniMap[\s\S]*?onSelect=\{recentre\}[\s\S]*?\/>/, 'the mini-map recentres Focus the same way a neighbour column does');
  });

  test('index.tsx remembers the Map/List choice via vscode.setState, beside the centre choice', () => {
    const tsx = read('webview/dispatch/index.tsx');
    assert.match(tsx, /restoreMinimapMode\(\(vscode\.getState\(\) as \{ ?minimapMode\?: ?unknown ?\} \| undefined\)\?\.minimapMode\)/);
    assert.match(tsx, /vscode\.setState\(keepZoom\(vscode, \{ \.\.\.\(vscode\.getState\(\) as object\), minimapMode: next \}\)\)/);
  });

  test('Other carries no shape colour of its own and the group box is dashed, like depGraph.css\'s own Other rule', () => {
    const css = read('webview/dispatch/minimap.css');
    assert.match(css, /\.mm-group\.other\s*\{[^}]*border-style:\s*dashed/);
  });

  test('the four shapes are geometry (border/clip, not a background colour alone) so they read without colour', () => {
    const css = read('webview/dispatch/minimap.css');
    for (const shape of ['mm-circle', 'mm-triangle-left', 'mm-triangle-right', 'mm-square']) {
      assert.match(css, new RegExp(`\\.mm-shape\\.${shape}\\s*\\{`), `.mm-shape.${shape} is defined`);
    }
    assert.match(css, /\.mm-shape\.mm-triangle-left\s*\{[^}]*border-right:/, 'a CSS triangle, not a circle or square');
    assert.match(css, /\.mm-shape\.mm-triangle-right\s*\{[^}]*border-left:/);
  });
});
