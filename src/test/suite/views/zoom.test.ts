import * as assert from 'assert';
import * as vm from 'vm';
import { ZOOM_SOURCE, zoomSource } from '../../../views/html';
import { installZoom, keepZoom } from '../../../views/zoom';

type Handler = (e: Record<string, unknown>) => void;

/** A fake page: records listeners and the root's zoom, with a saved-state slot like the webview API's. */
function page(initial?: unknown) {
  const listeners: Record<string, { fn: Handler; opts: unknown }> = {};
  const root = { style: { zoom: '' } };
  let state: unknown = initial;
  const api = { getState: () => state, setState: (s: unknown) => (state = s) };
  const win = { addEventListener: (t: string, fn: Handler, opts: unknown) => (listeners[t] = { fn, opts }) };
  const doc = { documentElement: root };
  const fire = (type: string, over: Record<string, unknown>) => {
    let prevented = false;
    listeners[type].fn({ ctrlKey: false, metaKey: false, preventDefault: () => (prevented = true), ...over });
    return prevented;
  };
  return { api, win, doc, root, listeners, fire, state: () => state };
}

suite('installZoom', () => {
  test('Ctrl+wheel up zooms in, Ctrl+wheel down zooms out, and the wheel event is cancelled', () => {
    const p = page();
    installZoom(p.api, p.win, p.doc);
    assert.strictEqual(p.fire('wheel', { ctrlKey: true, deltaY: -100 }), true);
    assert.strictEqual(p.root.style.zoom, '1.1');
    p.fire('wheel', { ctrlKey: true, deltaY: 100 });
    p.fire('wheel', { ctrlKey: true, deltaY: 100 });
    assert.strictEqual(p.root.style.zoom, '0.9');
  });

  test('a plain wheel is left alone: not cancelled, zoom unchanged', () => {
    const p = page();
    installZoom(p.api, p.win, p.doc);
    assert.strictEqual(p.fire('wheel', { deltaY: -100 }), false);
    assert.strictEqual(p.root.style.zoom, '');
  });

  test('the wheel listener is not passive, so preventDefault works', () => {
    const p = page();
    installZoom(p.api, p.win, p.doc);
    assert.deepStrictEqual(p.listeners.wheel.opts, { passive: false });
  });

  test('zoom is clamped to 50%..200%', () => {
    const p = page();
    installZoom(p.api, p.win, p.doc);
    for (let i = 0; i < 40; i++) p.fire('wheel', { ctrlKey: true, deltaY: -1 });
    assert.strictEqual(p.root.style.zoom, '2');
    for (let i = 0; i < 80; i++) p.fire('wheel', { ctrlKey: true, deltaY: 1 });
    assert.strictEqual(p.root.style.zoom, '0.5');
  });

  test('Ctrl+0 resets to 100%; a bare 0 does nothing', () => {
    const p = page();
    installZoom(p.api, p.win, p.doc);
    p.fire('wheel', { ctrlKey: true, deltaY: -1 });
    assert.strictEqual(p.fire('keydown', { key: '0' }), false);
    assert.strictEqual(p.root.style.zoom, '1.1');
    assert.strictEqual(p.fire('keydown', { key: '0', ctrlKey: true }), true);
    assert.strictEqual(p.root.style.zoom, '1');
  });

  test('zoom is saved in webview state, keeping other state, and restored on the next load', () => {
    const p = page({ other: 7 });
    installZoom(p.api, p.win, p.doc);
    p.fire('wheel', { ctrlKey: true, deltaY: -1 });
    assert.deepStrictEqual(p.state(), { other: 7, zoom: 1.1 });
    const again = page(p.state());
    installZoom(again.api, again.win, again.doc);
    assert.strictEqual(again.root.style.zoom, '1.1');
  });

  test('a saved zoom outside the range is ignored', () => {
    const p = page({ zoom: 50 });
    installZoom(p.api, p.win, p.doc);
    assert.notStrictEqual(p.root.style.zoom, '50');
  });

  test('the stringified function runs standalone as page script, with no host reference', () => {
    const p = page();
    const ctx = vm.createContext({ vscode: p.api, window: p.win, document: p.doc });
    new vm.Script(`${installZoom.toString()}; installZoom(vscode, window, document);`).runInContext(ctx);
    p.fire('wheel', { ctrlKey: true, deltaY: -1 });
    assert.strictEqual(p.root.style.zoom, '1.1');
  });
});

suite('zoomSource', () => {
  // The shipped bundle is minified (esbuild.js, bw-aabv), so installZoom/keepZoom's toString() names them af/df or
  // similar: the page script must not reach them by their source names, or it throws before a page's own wiring runs.
  const renamed = <T>(fn: T, name: string): T => vm.runInNewContext(`(${String(fn).replace(/^function \w+/, `function ${name}`)})`);

  test('the page script runs with minified function names, then the page code after it still runs (bw-zttv)', () => {
    const p = page({ zoom: 1.5 });
    const ctx = vm.createContext({ vscode: p.api, window: p.win, document: p.doc, after: false });
    const source = zoomSource(renamed(installZoom, 'af'), renamed(keepZoom, 'df'));
    new vm.Script(`${source}\nafter = keepZoom(vscode, {}).zoom;`).runInContext(ctx);
    assert.strictEqual(ctx.after, 1.5, 'the code after the zoom source did not run');
    p.fire('wheel', { ctrlKey: true, deltaY: -1 });
    assert.strictEqual(p.root.style.zoom, '1.6');
  });

  test('ZOOM_SOURCE is zoomSource() of the real functions', () => {
    assert.strictEqual(ZOOM_SOURCE, zoomSource());
  });
});

suite('keepZoom', () => {
  test("a page's own state save carries the zoom already saved, not a stale copy", () => {
    const p = page({ zoom: 1.5, drafts: {} });
    const stale = { zoom: 1, drafts: { a: 'x' } };
    p.api.setState(keepZoom(p.api, stale));
    assert.deepStrictEqual(p.state(), { zoom: 1.5, drafts: { a: 'x' } });
  });
});
