import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { CENTRE_VIEWS, Centre, opensFocusOnEnter, restoreCentre } from '../../../views/centreView';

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

  test('the page renders the toggle from CENTRE_VIEWS, so the rendered list and the model can never disagree', () => {
    const tsx = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '..', 'webview', 'dispatch', 'index.tsx'), 'utf8');
    assert.match(tsx, /CENTRE_VIEWS\.map\(/, 'the toggle is built from CENTRE_VIEWS, not a hand-rolled list of buttons');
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
