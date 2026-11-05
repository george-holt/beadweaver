import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { CENTRE_VIEWS, Centre, DISPATCH_TAB_LIST, opensFocusOnEnter, restoreCentre, restoreTab, tabAfterKey } from '../../../views/centreView';

suite('centre views: the toggle, its saved choice, and the shared-selection Enter (bw-uczr.3)', () => {
  test('the toggle lists all five, in order: Graph, Dependencies, Focus, Matrix, Beads', () => {
    assert.deepStrictEqual(
      CENTRE_VIEWS.map((v) => v.label),
      ['Graph', 'Dependencies', 'Focus', 'Matrix', 'Beads'],
    );
    assert.deepStrictEqual(
      CENTRE_VIEWS.map((v) => v.id),
      ['graph', 'dependencies', 'focus', 'matrix', 'list'],
    );
  });

  test('bw-rdad AC1: the one tab bar lists Now then the five, built from DISPATCH_TAB_LIST; no second toggle remains', () => {
    assert.deepStrictEqual(
      DISPATCH_TAB_LIST.map((t) => t.label),
      ['Now', 'Graph', 'Dependencies', 'Focus', 'Matrix', 'Beads'],
    );
    const dir = path.resolve(__dirname, '..', '..', '..', '..', 'webview', 'dispatch');
    const tsx = fs.readFileSync(path.join(dir, 'index.tsx'), 'utf8');
    assert.match(tsx, /DISPATCH_TAB_LIST\.map\(/, 'the tabs are built from the list, not hand-rolled');
    assert.match(tsx, /role="tab"[^>]*aria-selected/, 'each tab carries role=tab and aria-selected');
    assert.doesNotMatch(tsx, /aria-label="Centre view"|class="views"|\{views\}/, 'no second view toggle in the page');
    assert.doesNotMatch(fs.readFileSync(path.join(dir, 'graph.tsx'), 'utf8'), /\{lead\}/, 'nor in the Graph\'s frozen header');
  });

  test('bw-rdad AC4: every path that used setTab(\'dispatch\') + choose(X) lands on tab X directly', () => {
    const tsx = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '..', 'webview', 'dispatch', 'index.tsx'), 'utf8');
    assert.doesNotMatch(tsx, /setTab\('dispatch'\)/, 'the Dispatch tab is gone');
    assert.match(tsx, /m\.type === 'showCentre'\) \{\s*setTab\(m\.centre\)/, 'showCentre goes to that centre\'s tab');
    assert.match(tsx, /m\.type === 'reveal'\) \{\s*setTab\('graph'\)|setTab\('graph'\);\s*if \(m\.type === 'reveal'\)/, 'showGraph, peek, spotlight and reveal go to Graph');
    assert.match(tsx, /setTab\('graph'\);\s*setPeekRequest/, 'Peek from Now goes to Graph');
    assert.match(tsx, /opensFocusOnEnter\([^)]*\)\) \{\s*e\.preventDefault\(\);\s*choose\('focus'\)/, 'Enter opens the Focus tab');
  });

  test('bw-rdad AC5: arrow keys move between tabs (WAI-ARIA tabs): Left/Right wrap, Home/End jump, other keys ignored', () => {
    assert.strictEqual(tabAfterKey('now', 'ArrowRight'), 'graph');
    assert.strictEqual(tabAfterKey('list', 'ArrowRight'), 'now');
    assert.strictEqual(tabAfterKey('now', 'ArrowLeft'), 'list');
    assert.strictEqual(tabAfterKey('matrix', 'ArrowLeft'), 'focus');
    assert.strictEqual(tabAfterKey('focus', 'Home'), 'now');
    assert.strictEqual(tabAfterKey('focus', 'End'), 'list');
    assert.strictEqual(tabAfterKey('focus', 'Enter'), undefined);
  });

  test('bw-rdad: restoreTab maps the old \'dispatch\' tab to its centre', () => {
    assert.strictEqual(restoreTab('dispatch', 'matrix'), 'matrix');
    assert.strictEqual(restoreTab('dispatch', undefined), 'graph');
    assert.strictEqual(restoreTab('now', 'matrix'), 'now');
    assert.strictEqual(restoreTab('focus', undefined), 'focus');
    assert.strictEqual(restoreTab('map', undefined), 'now');
  });

  test('a saved choice is restored', () => {
    for (const id of CENTRE_VIEWS.map((v) => v.id)) {
      assert.strictEqual(restoreCentre(id), id);
    }
  });

  test('an unknown, missing, or malformed saved value falls back to Graph', () => {
    for (const saved of [undefined, null, 'dependency', 'beads', 42, {}, '']) {
      assert.strictEqual(restoreCentre(saved), 'graph', JSON.stringify(saved));
    }
  });

  const NO_MODS = { ctrlKey: false, metaKey: false, altKey: false };
  const enterKey = (mods: Partial<typeof NO_MODS> = {}) => ({ key: 'Enter', ...NO_MODS, ...mods });

  test('a plain Enter with a selection, focus off any control, opens Focus -- from any view except Focus itself', () => {
    for (const centre of CENTRE_VIEWS.map((v) => v.id)) {
      const expect = centre !== 'focus';
      assert.strictEqual(opensFocusOnEnter(enterKey(), null, true, centre as Centre), expect, centre);
    }
  });

  test('no selection: Enter does nothing', () => {
    assert.strictEqual(opensFocusOnEnter(enterKey(), null, false, 'graph'), false);
  });

  test('a modifier key: Enter is left to whatever else wants it (e.g. Ctrl+Enter)', () => {
    assert.strictEqual(opensFocusOnEnter(enterKey({ ctrlKey: true }), null, true, 'graph'), false);
    assert.strictEqual(opensFocusOnEnter(enterKey({ metaKey: true }), null, true, 'graph'), false);
    assert.strictEqual(opensFocusOnEnter(enterKey({ altKey: true }), null, true, 'graph'), false);
  });

  test('focus already on an input, a button, a link, or inside a graph card: that element\'s own Enter wins', () => {
    const cases = [
      { tagName: 'INPUT', isContentEditable: false, closesCard: false },
      { tagName: 'TEXTAREA', isContentEditable: false, closesCard: false },
      { tagName: 'SELECT', isContentEditable: false, closesCard: false },
      { tagName: 'BUTTON', isContentEditable: false, closesCard: false },
      { tagName: 'A', isContentEditable: false, closesCard: false },
      { tagName: 'DIV', isContentEditable: true, closesCard: false },
      { tagName: 'DIV', isContentEditable: false, closesCard: true },
    ];
    for (const active of cases) {
      assert.strictEqual(opensFocusOnEnter(enterKey(), active, true, 'graph'), false, JSON.stringify(active));
    }
  });

  test('focus on a plain, non-interactive element still opens Focus', () => {
    assert.strictEqual(opensFocusOnEnter(enterKey(), { tagName: 'DIV', isContentEditable: false, closesCard: false }, true, 'graph'), true);
  });
});
