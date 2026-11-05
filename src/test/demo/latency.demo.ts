/**
 * The action-latency demo (bw-pjwd.9, epic bw-pjwd), driven inside the extension host by scripts/demo/run-latency-demo.js.
 * Two phases, one VS Code window each (BW_DEMO_PHASE):
 *   actions: clicks Merge... (the real command to the real decision form) and slings a bead (the real Dispatch panel, strip,
 *            Issues list and the two sidebar trees on a fixture store, as stateRig.ts wires them) with the Issues list
 *            deliberately slowed by a fixture delay. Every sample the recorder takes is written to the scratch
 *            BEADWEAVER_HOME's metrics/latency, screenshots and GIF frames go to BW_DEMO_OUT.
 *   status:  after the runner has run `npm run metrics -- --latency` on that scratch home (which writes breaches.json),
 *            a window opened on it shows the metric-alerts status bar item.
 * Fixture store, no real bd: this shows the measurement, not the speed of any real machine.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { LatencySample } from '../../metrics/actionLatency';
import { DecisionPanel } from '../../views/decisionPanel';
import { CommandDeps, registerDispatchCommands } from '../../views/dispatchCommands';
import { FakeIssueBackend } from '../fakes/fakeBackend';
import { unwire, wire } from '../suite/metrics/formRig';
import { closeAll, rig, sleep, until } from '../suite/metrics/stateRig';

const OUT = process.env.BW_DEMO_OUT ?? '';
const HOME = process.env.BEADWEAVER_HOME ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const PHASE = process.env.BW_DEMO_PHASE ?? 'actions';
/** The deliberately slowed view: the Issues list reads the store this much slower than every other view. */
const SLOW_MS = 1600;
const RUNS = 3;
/** More Sling runs than Merge... runs, so the view most often slowest overall is the Sling one's, not a tie broken alphabetically. */
const SLING_RUNS = 5;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { encodeGif, decodePng } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'gif.js')) as {
  encodeGif(frames: unknown[], delayCs: number, maxWidth?: number): Buffer;
  decodePng(buf: Buffer): unknown;
};

const WS = () => (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
async function png(): Promise<Buffer> {
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const page = list.find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  const ws = new (WS())(page.webSocketDebuggerUrl);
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
  return Buffer.from(data, 'base64');
}
const shot = async (name: string) => fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), await png());

const issue = (id: string, labels: string[]): Issue => ({ id, title: `Demo ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], labels });

function capture(): { handler(id: string): (...a: any[]) => unknown; restore(): void } {
  const handlers = new Map<string, (...a: any[]) => unknown>();
  const original = vscode.commands.registerCommand;
  (vscode.commands as any).registerCommand = (id: string, fn: (...a: any[]) => unknown) => (handlers.set(id, fn), { dispose: () => handlers.delete(id) });
  return { handler: (id) => handlers.get(id)!, restore: () => void ((vscode.commands as any).registerCommand = original) };
}

const samples: LatencySample[] = [];
const frames: Buffer[] = [];

/** Screenshots every ~250 ms until `done`, keeping the frames for the GIF; returns the frames of the first `window` ms by label. */
async function filming(done: () => boolean, marks: Record<number, string>): Promise<void> {
  const t0 = Date.now();
  const pending = Object.entries(marks).map(([ms, name]) => ({ ms: Number(ms), name })).sort((a, b) => a.ms - b.ms);
  while (!done() || pending.length) {
    const f = await png();
    frames.push(f);
    const at = Date.now() - t0;
    while (pending.length && at >= pending[0].ms) {
      fs.writeFileSync(path.join(OUT, 'screenshots', `${pending.shift()!.name}.png`), f);
    }
    if (done() && !pending.length) {
      break;
    }
    if (at > 20000) {
      throw new Error('the scene did not finish in 20 s');
    }
    await sleep(120);
  }
}

suite(`Latency demo (bw-pjwd.9), phase ${PHASE}`, function () {
  this.timeout(10 * 60 * 1000);

  suiteSetup(async () => {
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    await sleep(4000); // activation
    await vscode.commands.executeCommand('notifications.clearAll');
  });

  if (PHASE === 'status') {
    test('the status bar names the breach', async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await sleep(3000);
      await vscode.commands.executeCommand('notifications.clearAll');
      await shot('05-status-bar-breach');
    });
    return;
  }

  test(`Merge... x${RUNS}: the decision form`, async () => {
    for (let i = 0; i < RUNS; i++) {
      const got: LatencySample[] = [];
      const { forms } = wire(got);
      try {
        const backend = new FakeIssueBackend();
        backend.seed(issue('bw-d1', ['dispatch-needs-merge']));
        const deps = { openDecision: (id: string) => void DecisionPanel.show(id, { backend, actions: {} as never, report: () => undefined }, new vscode.EventEmitter<void>().event), latency: forms } as unknown as CommandDeps;
        const cap = capture();
        try {
          registerDispatchCommands(deps);
        } finally {
          cap.restore();
        }
        await cap.handler('beadweaver.mergeReviewBead')('bw-d1');
        await until('the Merge... sample', () => got.length >= 1, 30000);
        await sleep(600); // the page's quiet report (responsive) follows its first paint
        if (i === 0) {
          await shot('01-merge-decision-form');
        }
        samples.push(...got);
      } finally {
        unwire();
        DecisionPanel.of('bw-d1')?.panel.dispose();
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      }
    }
  });

  test(`Sling x${SLING_RUNS}: every visible view, the Issues list slowed by ${SLOW_MS} ms`, async () => {
    for (let i = 0; i < SLING_RUNS; i++) {
      const r = await rig({ issuesDelayMs: SLOW_MS });
      try {
        r.expandNoEpic();
        await sleep(SLOW_MS + 800); // the first draw of the slowed list
        if (i === 0) {
          await shot('02-sling-before');
        }
        const click = r.command('launchBead')({ id: 'bw-a' });
        if (i === 0) {
          // 450 ms after the click the fast views show the sling and the slowed Issues list does not yet; then everything shows it.
          await Promise.all([click, filming(() => r.samples.length >= 1, { 450: '03-sling-fast-views-updated-issues-list-waiting', [SLOW_MS + 700]: '04-sling-all-views-showing-it' })]);
        } else {
          await click;
        }
        await until('the Sling sample', () => r.samples.length >= 1, 30000);
        samples.push(...r.samples);
      } finally {
        r.dispose();
        await closeAll();
      }
    }
  });

  suiteTeardown(() => {
    const dir = path.join(HOME, 'metrics', 'latency');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${new Date().toISOString().slice(0, 10)}.jsonl`), samples.map((s) => JSON.stringify(s)).join('\n') + '\n');
    fs.writeFileSync(path.join(OUT, 'samples.json'), JSON.stringify(samples, null, 2));
    if (frames.length) {
      fs.writeFileSync(path.join(OUT, 'sling.gif'), encodeGif(frames.map((f) => () => decodePng(f)), 18, 900));
    }
  });
});
