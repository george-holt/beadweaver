import * as assert from 'assert';
import * as vscode from 'vscode';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { DispatchStripProvider } from '../../../views/dispatchStrip';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };

async function harness() {
  const store = new DispatchStore(
    { get: async () => syntheticIssues(), onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => PREFS,
  );
  await store.refresh();
  const provider = new DispatchStripProvider({ store, extensionUri: vscode.Uri.file(__dirname) });
  const sent: unknown[] = [];
  const view = {
    webview: {
      options: {},
      html: '',
      cspSource: 'csp',
      asWebviewUri: (u: vscode.Uri) => u,
      onDidReceiveMessage: () => ({ dispose: () => undefined }),
      postMessage: async (m: unknown) => (sent.push(m), true),
    },
    onDidDispose: () => ({ dispose: () => undefined }),
  } as unknown as vscode.WebviewView;
  provider.resolveWebviewView(view);
  return { store, provider, sent, view };
}

suite('cockpit pages post only changes (bw-mysd.2): dispatch strip', () => {
  test('an unchanged model is not posted again; a failed read keeps the last counts, marked stale', async () => {
    const { store, provider, sent } = await harness();
    await provider.handleMessage({ type: 'ready' });
    const first = provider.posted;
    assert.strictEqual(first?.type, 'strip');
    const fire = () => (store as unknown as { fire(): void }).fire();
    fire();
    fire();
    assert.strictEqual(sent.length, 1);
    store.model = undefined;
    store.error = new Error('bd is gone');
    fire();
    assert.strictEqual(sent.length, 2);
    assert.ok(provider.posted?.type === 'strip' && provider.posted.stale !== undefined, `posted ${provider.posted?.type}`);
    assert.deepStrictEqual(provider.posted.view, first.view);
  });
});

suite('DispatchStripProvider search box (bw-fffn)', () => {
  test('AC2: a search message hands its text to the search; other messages and non-text do not', async () => {
    const searched: string[] = [];
    const { store } = await harness();
    const provider = new DispatchStripProvider({ store, extensionUri: vscode.Uri.file(__dirname), search: (t) => void searched.push(t) });
    await provider.handleMessage({ type: 'search', text: 'bw-kdnq' });
    await provider.handleMessage({ type: 'search', text: 42 });
    await provider.handleMessage({ type: 'ready' });
    assert.deepStrictEqual(searched, ['bw-kdnq']);
  });

  test('AC5: the page has a labelled input and a submit button, styled from theme variables', () => {
    const fs = require('fs') as typeof import('fs');
    const path = require('path') as typeof import('path');
    const root = path.resolve(__dirname, '..', '..', '..', '..');
    const tsx = fs.readFileSync(path.join(root, 'webview', 'dispatch', 'strip.tsx'), 'utf8');
    assert.match(tsx, /<form class="search"[^>]*onSubmit/, 'a form, so Enter submits');
    assert.match(tsx, /<input[^>]*aria-label=/s, 'the box is labelled');
    assert.match(tsx, /<button type="submit"/, 'a real submit button, reachable by Tab');
    const css = fs.readFileSync(path.join(root, 'webview', 'dispatch', 'strip.css'), 'utf8');
    assert.match(css, /\.search-input[^}]*var\(--vscode-input-background\)/s);
    assert.match(css, /\.search-input:focus-visible[^}]*var\(--vscode-focusBorder\)/s);
  });
});

suite('DispatchStripProvider', () => {
  test('its page is a nonce-guarded script from the extension, with no inline script', async () => {
    const { view } = await harness();
    const html = view.webview.html;
    const nonce = /script-src 'nonce-([0-9a-f]+)'/.exec(html)?.[1];
    assert.ok(nonce, html);
    assert.ok(html.includes(`<script nonce="${nonce}" src=`));
    assert.ok(!/<script(?![^>]* src=)/.test(html), `no inline script: ${JSON.stringify(/<script(?![^>]* src=)[^]{0,100}/.exec(html)?.[0])}`);
  });

  test('nothing is posted until the page is ready; then the strip shows the same state bar as the panel’s own', async () => {
    const { store, provider, sent } = await harness();
    store.select(undefined);
    assert.deepStrictEqual(sent, []);
    await provider.handleMessage({ type: 'ready' });
    assert.strictEqual(provider.posted?.type, 'strip');
    assert.deepStrictEqual(provider.posted.view.stateBar, buildDispatchView(store.model!, undefined).stateBar);
    assert.strictEqual(sent.length, 1);
  });

  test('the page can only say `ready`: `sling` (bw-zqwg) and `open` (bw-qenv) messages, and malformed ones, post nothing', async () => {
    const { provider, sent } = await harness();
    for (const m of [{ type: 'sling' }, { type: 'sling', id: 'bw-r2' }, { type: 'open' }, undefined, null, 'sling', 5, {}, { type: 'rm -rf' }]) {
      await provider.handleMessage(m);
    }
    assert.deepStrictEqual(sent, []);
    assert.strictEqual(provider.posted, undefined);
  });
});
