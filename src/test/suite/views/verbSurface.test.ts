import * as assert from 'assert';
import { VerbSurface, WEBVIEW_SURFACE_WINDOW_MS } from '../../../views/verbSurface';

suite('VerbSurface (bw-ysaa AC3)', () => {
  test('names the webview that just ran a command, else the tree views and their selections', () => {
    let t = 0;
    const s = new VerbSurface(
      [
        { id: 'beadweaver.activeBeads', visible: () => true, selected: () => 'bw-a' },
        { id: 'beadweaver.epics', visible: () => false, selected: () => undefined },
      ],
      () => t,
    );
    assert.strictEqual(s.describe(), 'tree-or-palette views=[beadweaver.activeBeads(visible,sel=bw-a),beadweaver.epics(hidden)]');
    s.markWebview('dispatch');
    t += WEBVIEW_SURFACE_WINDOW_MS;
    assert.strictEqual(s.describe(), 'webview:dispatch');
    t += 1;
    assert.ok(s.describe().startsWith('tree-or-palette'));
  });
});
