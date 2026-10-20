import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { restoreCentre } from '../../../views/centreView';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const INDEX_TSX = path.join(ROOT, 'webview', 'dispatch', 'index.tsx');
const text = () => fs.readFileSync(INDEX_TSX, 'utf8');

suite('nowTab: the Dispatch panel opens on Now, and the Graph is one click away (bw-vkgh.2 AC1/AC2)', () => {
  test('the tab state defaults to \'now\'', () => {
    assert.match(text(), /useState<'now' \| 'dispatch' \| 'map'>\('now'\)/, 'Now is the panel\'s default tab');
  });

  test('Now is the first tab button; Dispatch and Epic map are each a sibling tab, one click away', () => {
    const tabsRow = /<div class="tabs" role="tablist">([\s\S]*?)<\/div>/.exec(text())?.[1];
    assert.ok(tabsRow, 'a tabs row exists');
    const order = [...tabsRow!.matchAll(/setTab\('(now|dispatch|map)'\)/g)].map((m) => m[1]);
    assert.deepStrictEqual(order, ['now', 'dispatch', 'map']);
  });

  test('the Now tab renders NowTab; selecting the Dispatch tab (one click from Now) reaches the Graph centre view', () => {
    const body = text();
    assert.match(body, /\{tab === 'now' \? \(\s*<NowTab/, 'the Now branch renders NowTab');
    // The final branch (neither 'now' nor 'map') is the Dispatch tab's own content: the epic column plus
    // the centre view switcher, which includes the Graph (`BeadGraph`, `centre === 'graph'`).
    const dispatchBranch = body.slice(body.indexOf("tab === 'map' ?"));
    assert.match(dispatchBranch, /centre === 'graph'/);
    assert.match(dispatchBranch, /<BeadGraph/);
  });

  test('with no saved centre choice, the Dispatch tab defaults to Graph', () => {
    assert.strictEqual(restoreCentre(undefined), 'graph');
  });
});
