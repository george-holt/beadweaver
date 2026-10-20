import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchStore } from '../../../dispatch/store';
import { CENTRE_VIEWS } from '../../../views/centreView';
import { DispatchPanel, DispatchPanelDeps } from '../../../views/dispatchPanel';
import { webviewErrors } from '../../../views/webviewErrors';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

/**
 * bw-eekz: the real Dispatch page (dist/webview/dispatch.js, built by pretest) in a real webview, unlike
 * dispatchPanel.test.ts, whose page never loads. The host cannot click the page, so errors are provoked through
 * what it can send: a model the page cannot render, and one its message handler cannot read.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(what: string, read: () => boolean, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!read()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(50);
  }
}

function harness() {
  let issues: Issue[] = syntheticIssues();
  const listeners: Array<() => void> = [];
  const store = new DispatchStore(
    { get: async () => issues, onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => ({ rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 }),
  );
  const lines: string[] = [];
  let readies = 0;
  const deps: DispatchPanelDeps = {
    store,
    extensionUri: vscode.Uri.file(ROOT),
    execute: async () => undefined,
    reveal: async () => true,
    reorderEpic: async () => ({ ok: true }),
    resetEpicOrder: async () => ({ ok: true }),
    lastLookAt: { get: () => undefined, set: () => undefined },
    output: { error: (line) => void lines.push(line), show: () => undefined },
    warn: async () => undefined,
  };
  const setIssues = async (next: Issue[]) => {
    issues = next;
    listeners.forEach((l) => l());
    await store.refresh();
  };
  return { store, deps, lines, setIssues, readies: () => readies, countReady: () => readies++ };
}

/** The real page, open and past its `ready`. */
async function openPage(h = harness()) {
  await h.store.refresh();
  const panel = DispatchPanel.show(h.deps);
  const handle = panel.handleMessage.bind(panel);
  panel.handleMessage = async (m: unknown) => {
    if ((m as { type?: unknown } | null)?.type === 'ready') {
      h.countReady();
    }
    return handle(m);
  };
  await until("the page's ready", () => h.readies() > 0);
  return { ...h, panel };
}

suite('the real Dispatch page reports its errors (bw-eekz)', function () {
  this.timeout(90000);
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  test('AC1: a model the page cannot render is reported with its stack, from the error boundary', async () => {
    const { panel, lines } = await openPage();
    await panel.panel.webview.postMessage({ type: 'model', view: { ids: [], beads: [] } });
    await until('a webviewError line', () => lines.length > 0);
    assert.match(lines[0], /^webviewError \(Dispatch, view now, centre \w+, from render\): /, `caught by the error boundary: ${lines[0]}`);
    assert.match(lines[0], /\n.*\bat\b/, `a stack follows the message: ${lines[0]}`);
    assert.strictEqual(panel.webviewErrorCount, lines.length);
    assert.strictEqual(lines.length, 1, `one report, not one per re-render: ${lines.join('\n---\n')}`);
  });

  test('AC2: an uncaught error in the page\'s message handler is reported', async () => {
    const { panel, lines } = await openPage();
    await panel.panel.webview.postMessage({ type: 'model' });
    await until('a webviewError line', () => lines.length > 0);
    assert.match(lines[0], /^webviewError \(Dispatch, view now, centre \w+, from error\): .*reading 'ids'/, lines[0]);
    assert.match(lines[0], /\n.*\bat\b/, `a stack follows the message: ${lines[0]}`);
  });

  test('AC4: switching every centre view while the store data changes records no webviewError', async () => {
    const h = harness();
    const { panel, lines, setIssues } = await openPage(h);
    const all = syntheticIssues();
    for (const [n, { id }] of CENTRE_VIEWS.entries()) {
      panel.showCentre(id);
      await setIssues(n % 2 === 0 ? all.slice(0, Math.max(1, all.length - n - 1)) : all);
      await sleep(150);
      h.store.select(all[n % all.length].id);
      await sleep(150);
    }
    // A round trip the page answers only once it has handled everything sent before it: an epic spotlight
    // makes it post focusEpic. Then a beat for the render that follows, whose errors would post after it.
    let focused = false;
    const handle = panel.handleMessage.bind(panel);
    panel.handleMessage = async (m: unknown) => {
      if ((m as { type?: unknown } | null)?.type === 'focusEpic') {
        focused = true;
      }
      return handle(m);
    };
    panel.spotlight({ epic: h.store.model!.epics[0].id });
    await until('the round trip', () => focused);
    await sleep(500);
    assert.deepStrictEqual(lines, []);
    assert.strictEqual(webviewErrors.count(), 0);
  });
});
