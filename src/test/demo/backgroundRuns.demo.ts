/**
 * The Background Runs pane (bw-caxn), seen in a real extension host: driven by scripts/demo/run-background-runs-demo.js.
 * Writes a running shadow run, a running post-merge validation and a run queued for a slot into the (throwaway) test-slot
 * directory, and a finished red run into the demo repo's run log -- the files the real runners write -- then opens the
 * Beadweaver sidebar and reads the pane's rows back from the live DOM before taking each screenshot.
 * Writes docs/demos/bw-caxn/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { runLogFile } from '../../dispatch/testRuns';
import { sidebarPaneText } from './promoUi';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const SLOT_DIR = process.env.BW_TEST_SLOT_DIR ?? '';
const TITLE = 'Background Runs';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function shot(name: string): Promise<void> {
  const t = (await (await fetch(`http://127.0.0.1:${process.env.BW_DEMO_DEBUG_PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const page = t.find((x) => x.type === 'page' && /workbench/.test(x.url));
  assert.ok(page, 'no workbench page');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(page.webSocketDebuggerUrl);
  const data = await new Promise<string>((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        m.error ? reject(new Error(m.error.message)) : resolve(m.result.data);
      }
    };
  });
  ws.close();
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
}

const lock = (file: string, cls: string, beads: string[], command: string, ageMs: number): void =>
  fs.writeFileSync(
    path.join(SLOT_DIR, file),
    JSON.stringify({ pid: process.pid, token: file, at: new Date(Date.now() - ageMs).toISOString(), cwd: DEMO, class: cls, project: path.basename(DEMO), beads, command }),
  );

async function until(what: string, text: () => Promise<string>, re: RegExp): Promise<string> {
  let last = '';
  for (let i = 0; i < 40; i++) {
    last = await text();
    if (re.test(last)) {
      return last;
    }
    await sleep(1000);
  }
  assert.fail(`${what}: pane never matched ${re}; last text:\n${last}`);
}

const steps: { title: string; shot: string; note: string }[] = [];

suite('bw-caxn: Background Runs pane', function () {
  suiteSetup(async function () {
    this.timeout(60000);
    assert.ok(SLOT_DIR && OUT, 'BW_TEST_SLOT_DIR and BW_DEMO_OUT must be set by the runner');
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    fs.mkdirSync(SLOT_DIR, { recursive: true });
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(4000);
  });

  test('running shadow and post-merge runs, and one waiting for a slot, are listed', async function () {
    this.timeout(120000);
    lock('slot-0.lock', 'shadow', ['demo-aaaa'], 'npm run test:integration', 3 * 60_000);
    lock('slot-1.lock', 'post-merge', ['demo-bbbb'], 'npm test', 60_000);
    fs.writeFileSync(
      path.join(SLOT_DIR, 'wait-000000000000001-1-aaaa.json'),
      JSON.stringify({ pid: process.pid, token: 'w', at: new Date(Date.now() - 20_000).toISOString(), cwd: DEMO, class: 'queue', project: path.basename(DEMO), beads: ['demo-cccc'], command: 'npm test' }),
    );
    const text = await until('running rows', () => sidebarPaneText(TITLE), /Shadow run · demo-aaaa[\s\S]*Post-merge validation · demo-bbbb/);
    assert.match(text, /npm run test:integration · running 3m/);
    assert.match(text, /Merge rerun · demo-cccc[\s\S]*waiting/);
    await shot('01-running-and-waiting');
    steps.push({ title: 'Running and queued runs', shot: '01-running-and-waiting', note: 'A shadow run of 3m and a post-merge validation of 1m hold the two slots; the merge queue\'s rerun waits behind them.' });
  });

  test('a finished red run stays listed and names each failing test', async function () {
    this.timeout(120000);
    const log = runLogFile(DEMO);
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(
      log,
      JSON.stringify({ at: new Date(Date.now() - 5 * 60_000).toISOString(), tier: 'integration', command: 'npm run test:integration', source: 'shadow', scope: 'shadow', beads: ['demo-dddd'], passed: 40, failed: 1, skipped: 0, failingTests: ['demo: brand new failure'], durationMs: 14 * 60_000 }) + '\n',
    );
    const text = await until('finished row', () => sidebarPaneText(TITLE), /failed in 14m[\s\S]*demo: brand new failure — new with this bead/);
    await shot('02-finished-red');
    steps.push({ title: 'A finished red run', shot: '02-finished-red', note: 'The run stays listed with its duration; its failing test is marked "new with this bead" and raised one notification.' });
    assert.ok(text.length > 0);
  });

  suiteTeardown(() => {
    const md = ['# bw-caxn: Background Runs pane', '', 'Captured by `npm run demo:background-runs` in a downloaded VS Code against a fresh bw-demo.', '', ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.note, '', `![${s.title}](screenshots/${s.shot}.png)`, ''])].join('\n');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), md);
  });
});
