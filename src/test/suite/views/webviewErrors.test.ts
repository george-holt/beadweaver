import * as assert from 'assert';
import { Module } from 'module';
import * as path from 'path';
import * as vscode from 'vscode';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;
import { DispatchStore } from '../../../dispatch/store';
import { DispatchPanel, DispatchPanelDeps } from '../../../views/dispatchPanel';
import { checkCopies, errorReport, formatWebviewError, installErrorReporting, parseWebviewError, WebviewErrorMessage, webviewErrors } from '../../../views/webviewErrors';
import { assertNoWebviewErrors } from '../webviewErrorGuard';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

/** webview/ is outside this program's rootDir: compiled in memory, as dispatchWebview.test.ts does for components.tsx. */
function loadBoundary(): any {
  const entryFile = path.join(ROOT, 'webview', 'dispatch', 'errorBoundary.tsx');
  const result = esbuildLib.buildSync({
    entryPoints: [entryFile],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    logLevel: 'silent',
  });
  const mod = new Module(entryFile, undefined);
  mod.filename = entryFile;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(entryFile));
  (mod as any)._compile(result.outputFiles[0].text, entryFile);
  return mod.exports;
}

suite('webview errors: the page side (bw-eekz)', () => {
  // preact-render-to-string does not run error boundaries, so the boundary's own hooks are driven here as Preact
  // would; the real page (dispatchPage.test.ts) shows Preact really calling them.
  test('AC1: a component that throws while rendering shows the fallback with Reload, and is reported with message and stack', () => {
    const { ErrorBoundary } = loadBoundary();
    const posted: WebviewErrorMessage[] = [];
    let reloads = 0;
    const props = {
      post: (m: WebviewErrorMessage) => posted.push(m),
      where: () => ({ view: 'dispatch', centre: 'dependencies' }),
      onReload: () => void reloads++,
      children: h('div', { class: 'dispatch' }, 'the page'),
    };
    const boundary = new ErrorBoundary(props);
    boundary.props = props;
    boundary.state = {};
    boundary.setState = (s: object) => Object.assign(boundary.state, s);
    assert.strictEqual(render(boundary.render()), '<div class="dispatch">the page</div>', 'no error: the page itself, nothing reported');
    assert.strictEqual(posted.length, 0);

    const err = new Error('kaboom in render');
    assert.deepStrictEqual(ErrorBoundary.getDerivedStateFromError(err), { error: err });
    boundary.componentDidCatch(err);
    const html = render(boundary.render());
    assert.match(html, /Something went wrong/);
    assert.match(html, /<button[^>]*>Reload view<\/button>/);
    assert.match(html, /kaboom in render/, 'the fallback shows the error');
    assert.doesNotMatch(html, /the page/, 'the broken page is gone');
    assert.strictEqual(posted.length, 1, JSON.stringify(posted));
    assert.strictEqual(posted[0].type, 'webviewError');
    assert.strictEqual(posted[0].message, 'kaboom in render');
    assert.match(posted[0].stack ?? '', /kaboom in render/);
    assert.strictEqual(posted[0].view, 'dispatch');
    assert.strictEqual(posted[0].centre, 'dependencies');
    assert.strictEqual(posted[0].source, 'render');
    const button = boundary.render().props.children[0].props.children[1];
    button.props.onClick();
    assert.strictEqual(reloads, 1, 'Reload view asks for a reload');
  });

  test('errorReport carries message, stack and where; a non-Error thrown value still has a message', () => {
    const err = new Error('boom');
    const r = errorReport(err, { view: 'now', centre: 'graph' });
    assert.deepStrictEqual({ ...r, stack: undefined }, { type: 'webviewError', message: 'boom', stack: undefined, view: 'now', centre: 'graph' });
    assert.match(r.stack ?? '', /boom/);
    assert.strictEqual(errorReport('plain string', {}).message, 'plain string');
    assert.strictEqual(errorReport(undefined, {}).message, 'undefined');
  });

  test('AC2: an uncaught error on the window is posted as a webviewError', () => {
    const win = new EventTarget();
    const posted: WebviewErrorMessage[] = [];
    installErrorReporting((m) => posted.push(m), win, () => ({ view: 'dispatch', centre: 'matrix' }));
    const err = new TypeError("Cannot read properties of undefined (reading 'ids')");
    win.dispatchEvent(Object.assign(new Event('error'), { message: `Uncaught ${err.message}`, error: err }));
    assert.strictEqual(posted.length, 1);
    assert.strictEqual(posted[0].message, err.message);
    assert.strictEqual(posted[0].stack, err.stack);
    assert.strictEqual(posted[0].centre, 'matrix');
    assert.strictEqual(posted[0].source, 'error');
  });

  test("AC2: Chromium's benign ResizeObserver loop notice is not reported", () => {
    const win = new EventTarget();
    const posted: WebviewErrorMessage[] = [];
    installErrorReporting((m) => posted.push(m), win, () => ({}));
    win.dispatchEvent(Object.assign(new Event('error'), { message: 'ResizeObserver loop completed with undelivered notifications.', error: null }));
    win.dispatchEvent(Object.assign(new Event('error'), { message: 'ResizeObserver loop limit exceeded', error: undefined }));
    assert.strictEqual(posted.length, 0);
  });

  test('AC2: an error event without an error object (a cross-origin "Script error.") still reports its message', () => {
    const win = new EventTarget();
    const posted: WebviewErrorMessage[] = [];
    installErrorReporting((m) => posted.push(m), win, () => ({}));
    win.dispatchEvent(Object.assign(new Event('error'), { message: 'Script error.', error: null }));
    assert.strictEqual(posted.length, 1);
    assert.strictEqual(posted[0].message, 'Script error.');
  });

  test('AC2: an unhandled promise rejection is posted as a webviewError', () => {
    const win = new EventTarget();
    const posted: WebviewErrorMessage[] = [];
    installErrorReporting((m) => posted.push(m), win, () => ({ view: 'now' }));
    const reason = new Error('rejected later');
    win.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
    assert.strictEqual(posted.length, 1);
    assert.strictEqual(posted[0].message, 'Unhandled rejection: rejected later');
    assert.strictEqual(posted[0].stack, reason.stack);
    assert.strictEqual(posted[0].view, 'now');
    assert.strictEqual(posted[0].source, 'rejection');
  });

  test('AC3: #root holding more than one .dispatch posts "page duplicated (N copies)", once per new count', () => {
    const posted: WebviewErrorMessage[] = [];
    const root = (n: number) => ({ querySelectorAll: (s: string) => (assert.strictEqual(s, '.dispatch'), { length: n }) });
    const post = (m: WebviewErrorMessage) => posted.push(m);
    let last = checkCopies(root(1), 0, post, { view: 'dispatch', centre: 'dependencies' });
    assert.strictEqual(last, 1);
    assert.strictEqual(posted.length, 0, 'one copy is the healthy page');
    last = checkCopies(root(0), last, post, {});
    assert.strictEqual(posted.length, 0, 'no copy (the Reading beads… note, the fallback) is not duplication');
    last = checkCopies(root(5), last, post, { view: 'dispatch', centre: 'dependencies' });
    assert.strictEqual(posted.length, 1);
    assert.strictEqual(posted[0].message, 'page duplicated (5 copies)');
    assert.strictEqual(posted[0].centre, 'dependencies');
    assert.strictEqual(posted[0].source, 'duplicate');
    last = checkCopies(root(5), last, post, {});
    assert.strictEqual(posted.length, 1, 'the same count is not reported again on the next render');
    checkCopies(root(6), last, post, {});
    assert.strictEqual(posted.length, 2);
    assert.strictEqual(posted[1].message, 'page duplicated (6 copies)');
  });
});

suite('webview errors: the host side (bw-eekz)', () => {
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('parseWebviewError accepts only a well-formed webviewError, capping its text', () => {
    assert.strictEqual(parseWebviewError(undefined), undefined);
    assert.strictEqual(parseWebviewError({ type: 'select', message: 'x' }), undefined);
    assert.strictEqual(parseWebviewError({ type: 'webviewError' }), undefined);
    assert.strictEqual(parseWebviewError({ type: 'webviewError', message: 5 }), undefined);
    assert.deepStrictEqual(parseWebviewError({ type: 'webviewError', message: 'm', stack: 7, view: 'dispatch', centre: {}, source: 'nonsense' }), { type: 'webviewError', message: 'm', view: 'dispatch' });
    assert.strictEqual(parseWebviewError({ type: 'webviewError', message: 'm', source: 'render' })?.source, 'render');
    const long = parseWebviewError({ type: 'webviewError', message: 'x'.repeat(10000), stack: 'y'.repeat(100000) })!;
    assert.ok(long.message.length <= 2000 && long.stack!.length <= 20000);
  });

  test('formatWebviewError names the panel, where, the message and the stack', () => {
    const line = formatWebviewError('Dispatch', { type: 'webviewError', message: 'boom', stack: 'Error: boom\n    at App', view: 'dispatch', centre: 'graph' });
    assert.strictEqual(line, 'webviewError (Dispatch, view dispatch, centre graph): boom\nError: boom\n    at App');
    assert.strictEqual(formatWebviewError('Dispatch', { type: 'webviewError', message: 'boom' }), 'webviewError (Dispatch): boom');
    assert.strictEqual(formatWebviewError('Dispatch', { type: 'webviewError', message: 'boom', view: 'now', source: 'render' }), 'webviewError (Dispatch, view now, from render): boom');
  });

  function harness() {
    const store = new DispatchStore(
      { get: async () => syntheticIssues(), onDidChange: () => ({ dispose: () => undefined }) },
      { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
      () => ({ rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 }),
    );
    const lines: string[] = [];
    const warnings: string[] = [];
    let shown = 0;
    let answer: string | undefined;
    const deps: DispatchPanelDeps = {
      store,
      extensionUri: vscode.Uri.file(__dirname),
      execute: async () => undefined,
      reveal: async () => true,
      reorderEpic: async () => ({ ok: true }),
      resetEpicOrder: async () => ({ ok: true }),
      lastLookAt: { get: () => undefined, set: () => undefined },
      output: { error: (line) => void lines.push(line), show: () => void shown++ },
      warn: async (message) => (warnings.push(message), answer),
    };
    return { deps, lines, warnings, shown: () => shown, answerWith: (a: string | undefined) => (answer = a) };
  }

  test('AC1/AC2: a webviewError from the page is written to the output channel and counted', async () => {
    const h = harness();
    const panel = DispatchPanel.show(h.deps);
    await panel.handleMessage({ type: 'webviewError', message: 'boom', stack: 'Error: boom\n    at App', view: 'dispatch', centre: 'graph' });
    assert.deepStrictEqual(h.lines, ['webviewError (Dispatch, view dispatch, centre graph): boom\nError: boom\n    at App']);
    assert.strictEqual(panel.webviewErrorCount, 1);
    assert.strictEqual(webviewErrors.count(), 1);
    assert.strictEqual(webviewErrors.list()[0].error.message, 'boom');
  });

  test('one warning per panel session points to Output; Show Output opens it; a malformed report is ignored', async () => {
    const h = harness();
    h.answerWith('Show Output');
    const panel = DispatchPanel.show(h.deps);
    await panel.handleMessage({ type: 'webviewError', message: 'first' });
    await panel.handleMessage({ type: 'webviewError', message: 'second' });
    await panel.handleMessage({ type: 'webviewError', message: 7 });
    assert.strictEqual(h.lines.length, 2);
    assert.strictEqual(panel.webviewErrorCount, 2);
    assert.strictEqual(h.warnings.length, 1, 'one warning for the panel session, however many errors');
    assert.match(h.warnings[0], /Output/);
    assert.strictEqual(h.shown(), 1);
    // A new panel session warns again.
    panel.panel.dispose();
    const again = DispatchPanel.show(h.deps);
    await again.handleMessage({ type: 'webviewError', message: 'third' });
    assert.strictEqual(h.warnings.length, 2);
  });

  test('Reload view reloads the page: the host re-sets its html and waits for ready again', async () => {
    const h = harness();
    await h.deps.store.refresh();
    const panel = DispatchPanel.show(h.deps);
    await panel.handleMessage({ type: 'ready' });
    const before = panel.panel.webview.html;
    await panel.handleMessage({ type: 'reloadView' });
    assert.notStrictEqual(panel.panel.webview.html, before, 'a fresh page (new nonce)');
    panel.posted = undefined;
    h.deps.store.select('bw-r1');
    assert.strictEqual(panel.posted, undefined, 'quiet until the reloaded page says it is ready');
  });
});

suite('webview errors: the suite guard (bw-eekz AC4)', () => {
  const source = () => {
    const errors: Array<{ panel: string; error: WebviewErrorMessage }> = [];
    return { errors, list: () => errors, clear: () => void errors.splice(0) };
  };

  test('passes, and clears nothing it needs to, when no source recorded an error', () => {
    const a = source();
    assertNoWebviewErrors([a, undefined]);
  });

  test('throws naming every recorded error, and clears each source so the next test starts clean', () => {
    const a = source();
    const b = source();
    a.errors.push({ panel: 'Dispatch', error: { type: 'webviewError', message: 'page duplicated (3 copies)' } });
    b.errors.push({ panel: 'Dispatch', error: { type: 'webviewError', message: 'boom', centre: 'graph' } });
    assert.throws(() => assertNoWebviewErrors([a, b]), (e: Error) => /2 Dispatch webviewErrors/.test(e.message) && /page duplicated \(3 copies\)/.test(e.message) && /boom/.test(e.message));
    assert.deepStrictEqual([a.errors.length, b.errors.length], [0, 0]);
    assertNoWebviewErrors([a, b]);
  });
});
