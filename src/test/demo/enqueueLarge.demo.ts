/**
 * "Sling 300 beads and keep working" (bw-szyr.6), driven inside the extension host by
 * scripts/demo/run-enqueue-large-demo.js against 300 seeded task beads. It slings all of them with the real
 * Sling epic command (once per epic, each preview's Confirm) and watches the cockpit for BW_ENQUEUE_RUN_SECONDS: the sling's return time, the host's
 * own event-loop delay (perf_hooks, in this same process, every 5 s), and how many beads are queued, running and past
 * running. Frames are captured over the DevTools protocol the runner opened; the runner turns them into recording.mp4.
 *
 * Nothing here blocks the host: `bd` runs through async `execFile`, never `spawnSync`, because a blocking call in this
 * process would be measured as the cockpit freezing.
 */

import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import { monitorEventLoopDelay } from 'perf_hooks';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const IDS = (process.env.BW_ENQUEUE_IDS ?? '').split(',').filter(Boolean);
const EPICS = Number(process.env.BW_ENQUEUE_EPICS ?? '0');
const RUN_SECONDS = Number(process.env.BW_ENQUEUE_RUN_SECONDS ?? '240');
const FRAME_EVERY_MS = 500;
const SAMPLE_EVERY_MS = 5000;

interface Section {
  text: string;
  startFrame: number;
  endFrame: number;
}
const sections: Section[] = [];
let frameNo = 0;
let recording = false;
const shots: string[] = [];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node. Async: see the file comment. */
function bd(...args: string[]): Promise<string> {
  let cmd = 'bd';
  let pre: string[] = [];
  if (process.platform === 'win32') {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
      if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
        cmd = 'node';
        pre = [js];
        break;
      }
    }
  }
  return new Promise((resolve, reject) => {
    execFile(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) =>
      err ? reject(new Error(`bd ${args.join(' ')} failed: ${stderr || err.message}`)) : resolve(stdout),
    );
  });
}

interface Row {
  id: string;
  status: string;
  labels?: string[];
  metadata?: Record<string, unknown>;
}
async function listTasks(): Promise<Row[]> {
  const rows = JSON.parse(await bd('list', '--all', '--json', '--limit', '0')) as Row[];
  return rows.filter((r) => /^demo-e\d\d-\d\d$/.test(r.id));
}
const PAST_RUNNING = ['dispatch-needs-merge', 'dispatch-merging', 'dispatch-merged', 'dispatch-verifying'];
const has = (r: Row, ...labels: string[]): boolean => (r.labels ?? []).some((l) => labels.includes(l));

async function cdp(method: string, params: Record<string, unknown> = {}): Promise<any> {
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const page = list.find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(page.webSocketDebuggerUrl);
  const result = await new Promise<any>((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    };
  });
  ws.close();
  return result;
}
async function png(): Promise<Buffer> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  return Buffer.from(data, 'base64');
}

async function captureLoop(): Promise<void> {
  while (recording) {
    const started = Date.now();
    try {
      await fs.promises.writeFile(path.join(OUT, 'frames', `${String(frameNo++).padStart(5, '0')}.png`), await png());
    } catch {
      // window busy: skip a frame
    }
    await sleep(Math.max(0, FRAME_EVERY_MS - (Date.now() - started)));
  }
}
async function capture(name: string): Promise<void> {
  await fs.promises.writeFile(path.join(OUT, 'screenshots', `${name}.png`), await png());
  shots.push(`${name}.png`);
}
function beginSection(text: string): void {
  sections.push({ text, startFrame: frameNo, endFrame: frameNo });
}
function endSection(): void {
  if (sections.length) sections[sections.length - 1].endFrame = frameNo;
}

async function until(what: string, pred: () => boolean | Promise<boolean>, timeoutMs = 30_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if (await pred()) return;
    } catch {
      // window busy: try again
    }
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Clicks the Sling preview's Confirm (`#confirm`, in a webview's nested active frame) if one is open; true when clicked. */
async function clickConfirm(): Promise<boolean> {
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const expr = `(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; const b = d && d.getElementById('confirm'); if (!b) return false; b.click(); return true; })()`;
  for (const t of list.filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
    const ws = new WS(t.webSocketDebuggerUrl);
    const r = await new Promise<any>((resolve) => {
      ws.onerror = () => resolve(undefined);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } }));
      ws.onmessage = (e: { data: string }) => {
        const m = JSON.parse(e.data);
        if (m.id === 1) resolve(m.error ? undefined : m.result);
      };
    });
    try {
      ws.close();
    } catch {
      // already closed
    }
    if (r?.result?.value === true) return true;
  }
  return false;
}

const round = (n: number): number => Math.round(n * 100) / 100;
const ms = (ns: number): number => round(ns / 1e6);

interface Sample {
  tSeconds: number;
  maxDelayMs: number;
  p99DelayMs: number;
  queued: number;
  running: number;
  pastRunning: number;
}

suite('Sling 300 beads and keep working (bw-szyr.6)', function () {
  this.timeout((RUN_SECONDS + 600) * 1000);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT && IDS.length > 0, 'run through scripts/demo/run-enqueue-large-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    const originalWarn = vscode.window.showWarningMessage.bind(vscode.window);
    (vscode.window as any).showWarningMessage = (message: string, ...rest: any[]) => {
      // The one-time dispatch-policy disclosure is a modal VS Code refuses while hosting a test run: answered here.
      if (/^Before Beadweaver starts its first AI session$/.test(message)) {
        return Promise.resolve('Continue');
      }
      return (originalWarn as any)(message, ...rest);
    };
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    await sleep(3000);
  });

  test('sling every bead, then keep working while sessions start', async () => {
    const before = await listTasks();
    assert.equal(before.length, IDS.length, 'the seed is all there before the sling');

    recording = true;
    void captureLoop();
    beginSection('Before: 300 beads, none slung');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await sleep(2500);
    await capture('01-before-the-sling');
    endSection();

    beginSection('Sling all 300 beads');
    const histogram = monitorEventLoopDelay({ resolution: 10 });
    histogram.enable();
    // Sling epic, once per epic: its preview's Confirm. The extension runs the sling under a Window progress titled
    // "Starting epic <id>…"; that promise's duration is how long the sling took to return (wrapped, not re-timed by polling).
    const epicTimes: number[] = [];
    const win = vscode.window as any;
    const originalProgress = win.withProgress.bind(vscode.window);
    win.withProgress = (opts: { title?: string }, task: (...a: any[]) => Thenable<unknown>) => {
      console.log(`[enqueue demo] withProgress: ${opts?.title}`);
      if (!/^Starting epic /.test(opts?.title ?? '')) return originalProgress(opts, task);
      const started = Date.now();
      return Promise.resolve(originalProgress(opts, task)).finally(() => epicTimes.push(Date.now() - started));
    };
    const t0 = Date.now();
    for (let e = 1; e <= EPICS; e++) {
      const before = epicTimes.length;
      await vscode.commands.executeCommand('beadweaver.startEpic', `demo-e${String(e).padStart(2, '0')}`);
      await until('the preview Confirm button', () => clickConfirm());
      console.log(`[enqueue demo] epic ${e}: Confirm clicked`);
      try {
        await until(`epic ${e}'s sling to return`, () => epicTimes.length > before, 120_000);
      } catch (err) {
        await capture(`debug-epic-${e}-timeout`);
        throw err;
      }
      if (e === 1) await capture('02-first-epic-sling-returned');
    }
    const slingTotalMs = Date.now() - t0;
    const slingReturnMs = Math.max(...epicTimes);
    console.log(`[enqueue demo] ${EPICS} epics slung: slowest ${slingReturnMs} ms, each ${epicTimes.join(',')} ms`);
    await capture('02-sling-returned');
    endSection();

    beginSection('Working: the epic fold rows and the next starters');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await vscode.commands.executeCommand('beadweaver.jumpToNow');
    await sleep(2500);
    await capture('03-working-fold-rows-and-next-starters');
    endSection();

    beginSection('Dispatch panel: the full queue');
    await vscode.commands.executeCommand('beadweaver.openDispatch');
    await sleep(3000);
    await capture('04-dispatch-panel-queue');
    endSection();

    beginSection('Sessions start one at a time as headroom allows');
    const samples: Sample[] = [];
    const startedAt = new Map<string, number>();
    let queuedAfterSling = 0;
    let shotMid = false;
    const runStart = Date.now();
    while (Date.now() - runStart < RUN_SECONDS * 1000) {
      await sleep(SAMPLE_EVERY_MS);
      const max = ms(histogram.max);
      const p99 = ms(histogram.percentile(99));
      histogram.reset();
      let rows: Row[] = [];
      try {
        rows = await listTasks();
      } catch (err) {
        console.log(`[enqueue demo] bd list failed, sample keeps the last counts: ${err instanceof Error ? err.message : err}`);
      }
      const now = Date.now();
      for (const r of rows) {
        if (!startedAt.has(r.id) && (has(r, 'dispatch-running') || has(r, ...PAST_RUNNING))) startedAt.set(r.id, now);
      }
      const queued = rows.filter((r) => has(r, 'dispatch-queued')).length;
      if (samples.length === 0) queuedAfterSling = queued;
      samples.push({
        tSeconds: Math.round((now - runStart) / 1000),
        maxDelayMs: max,
        p99DelayMs: p99,
        queued,
        running: rows.filter((r) => has(r, 'dispatch-running')).length,
        pastRunning: rows.filter((r) => has(r, ...PAST_RUNNING)).length,
      });
      if (!shotMid && now - runStart > (RUN_SECONDS * 1000) / 2) {
        shotMid = true;
        await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
        await sleep(800);
        await capture('05-sessions-starting-midway');
      }
    }
    histogram.disable();
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await sleep(1500);
    await capture('06-end-of-the-watch');
    endSection();
    recording = false;

    const delays = samples.map((s) => s.maxDelayMs);
    const p99s = samples.map((s) => s.p99DelayMs).sort((a, b) => a - b);
    const order = [...startedAt.values()].sort((a, b) => a - b);
    const gaps = order.slice(1).map((t, i) => round((t - order[i]) / 1000));
    const metrics = {
      epics: EPICS,
      slung: IDS.length,
      slingReturnMs,
      slingTotalMs,
      epicSlingMs: epicTimes,
      queuedAfterSling,
      watchedSeconds: RUN_SECONDS,
      samples,
      p50Ms: round(p99s.length ? p99s[Math.floor(p99s.length / 2)] : 0),
      p99Ms: round(p99s.length ? p99s[Math.min(p99s.length - 1, Math.floor(p99s.length * 0.99))] : 0),
      maxEventLoopDelayMs: round(Math.max(0, ...delays)),
      startedInWatch: startedAt.size,
      peakRunning: Math.max(0, ...samples.map((s) => s.running)),
      startGapsSeconds: gaps,
      screenshots: shots,
    };
    fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify(metrics, null, 2));
    console.log(`[enqueue demo] sling ${slingReturnMs} ms, max event-loop delay ${metrics.maxEventLoopDelayMs} ms, ${metrics.startedInWatch} started`);
  });

  suiteTeardown(() => {
    recording = false;
    if (!OUT || sections.length === 0) {
      return;
    }
    fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify({ steps: sections }, null, 2));
  });
});
