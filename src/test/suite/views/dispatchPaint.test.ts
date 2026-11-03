import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchStore } from '../../../dispatch/store';
import { configureTrace, TraceEvent } from '../../../metrics/trace';
import { DispatchPanel, DispatchPanelDeps } from '../../../views/dispatchPanel';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

/**
 * bw-tqzp: the real Dispatch page in a real webview reports back when it has painted, so a refresh shows a
 * view-build span and a send-to-painted span (AC1), and an untraced window sends no acks (AC3).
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

async function open() {
  let issues: Issue[] = syntheticIssues();
  const listeners: Array<() => void> = [];
  const store = new DispatchStore(
    { get: async () => issues, onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => ({ rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 }),
  );
  const deps: DispatchPanelDeps = {
    store,
    extensionUri: vscode.Uri.file(ROOT),
    execute: async () => undefined,
    reveal: async () => true,
    reorder: async () => ({ ok: true }),
    lastLookAt: { get: () => undefined, set: () => undefined },
    output: { error: () => undefined, show: () => undefined },
    warn: async () => undefined,
  };
  await store.refresh();
  const panel = DispatchPanel.show(deps);
  const acks: unknown[] = [];
  let readies = 0;
  const handle = panel.handleMessage.bind(panel);
  panel.handleMessage = async (m: unknown) => {
    const type = (m as { type?: unknown } | null)?.type;
    if (type === 'ready') {
      readies++;
    }
    if (type === 'bwPaintAck') {
      acks.push(m);
    }
    return handle(m);
  };
  await until("the page's ready", () => readies > 0);
  const change = async () => {
    issues = [...issues, { ...issues[0], id: `bw-extra${issues.length}`, title: 'another bead' }];
    listeners.forEach((l) => l());
    await store.refresh();
  };
  return { panel, acks, change };
}

suite('the real Dispatch page reports when it has painted (bw-tqzp)', function () {
  this.timeout(90000);
  teardown(async () => {
    configureTrace(undefined);
    DispatchPanel.current?.panel.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  test('AC1: with tracing on, the page build and the model post each get a build span and a closed paint span', async () => {
    const events: TraceEvent[] = [];
    configureTrace({ write: (e) => events.push(e) });
    const { change } = await open();
    await change();
    const painted = (kind: string) => events.some((e) => e.cat === 'paint' && e.ph === 'e' && e.args?.painted === true && events.some((b) => b.id === e.id && b.ph === 'b' && b.args?.kind === kind));
    await until('a painted html span and a painted post span', () => painted('html') && painted('post'));
    assert.ok(events.some((e) => e.cat === 'view' && e.name === 'build dispatch' && e.ph === 'X'), 'the page build is a view span');
    const posts = events.filter((e) => e.cat === 'paint' && e.ph === 'b' && e.args?.kind === 'post');
    assert.ok(posts.some((e) => e.args?.messageType === 'model'), 'a model post was traced');
  });

  test('AC3: with tracing off, the page sends no paint acks', async () => {
    configureTrace(undefined);
    const { acks, change } = await open();
    await change();
    await sleep(1000);
    assert.deepStrictEqual(acks, []);
  });
});
