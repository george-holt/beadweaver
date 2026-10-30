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
  const executed: Array<{ command: string; args: unknown[] }> = [];
  const provider = new DispatchStripProvider({
    store,
    extensionUri: vscode.Uri.file(__dirname),
    execute: async (command, ...args) => void executed.push({ command, args }),
  });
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
  return { store, provider, executed, sent, view };
}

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

  test('Open opens Dispatch', async () => {
    const { provider, executed } = await harness();
    await provider.handleMessage({ type: 'open' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.openDispatch', args: [] }]);
  });

  test('the strip starts nothing: a `sling` message is ignored (bw-zqwg removed Start #1; a bead starts from its own context menu)', async () => {
    const { provider, executed } = await harness();
    await provider.handleMessage({ type: 'sling' });
    await provider.handleMessage({ type: 'sling', id: 'bw-r2' });
    assert.deepStrictEqual(executed, []);
  });

  test('malformed messages do nothing', async () => {
    const { provider, executed } = await harness();
    for (const m of [undefined, null, 'sling', 5, {}, { type: 'rm -rf' }]) {
      await provider.handleMessage(m);
    }
    assert.deepStrictEqual(executed, []);
  });
});
