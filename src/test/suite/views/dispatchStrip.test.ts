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

suite('DispatchStripProvider', () => {
  test('its page is a nonce-guarded script from the extension, with no inline script', async () => {
    const { view } = await harness();
    const html = view.webview.html;
    const nonce = /script-src 'nonce-([0-9a-f]+)'/.exec(html)?.[1];
    assert.ok(nonce, html);
    assert.ok(html.includes(`<script nonce="${nonce}" src=`));
    assert.ok(!/<script(?![^>]* src=)/.test(html), 'no inline script');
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
