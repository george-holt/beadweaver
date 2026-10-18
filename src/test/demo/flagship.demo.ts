/**
 * The flagship demo, as-is cut (bw-ujmx), driven inside the extension host by
 * scripts/demo/run-flagship-demo.js, against docs/demos/flagship/script.md's sections 0, 2 and 3. A scripted
 * stand-in for `claude` (scripts/demo/fake-claude.js, running fake-session.js) sits first on PATH, so the extension
 * takes its real launch, resume and merge paths; only the agent's own work is scripted. Pre-flight (off camera):
 * sling demo-shout and demo-lang and confirm they land Ready to merge / Needs you for real, never staged with
 * labels (the script's honesty rule) -- their states are written to preflight.json for the runner's notes.md.
 * Then the camera: section 0 (the sidebar), section 2 (product management: Show Bead, Drafts, approve, Dispatch),
 * section 3 (engineering: Sling an epic, Answer the open question, Merge... a Ready-to-merge bead). Frames are
 * captured over the DevTools protocol the runner opened; the runner turns them into recording.mp4 and
 * recording.srt (scripts/demo/recorder.js) from the section captions this file writes to captions.json.
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const LANG_ANSWER = process.env.BW_FLAGSHIP_LANG_ANSWER ?? 'English, French, Spanish; a --lang flag; default English.';
const FRAME_EVERY_MS = 500;

interface Section {
  /** The on-screen cue for this section (docs/demos/flagship/script.md, "On-screen cues"). */
  text: string;
  startFrame: number;
  endFrame: number;
}
const sections: Section[] = [];
let frameNo = 0;
let recording = false;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node. */
function bd(...args: string[]): string {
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
  const r = spawnSync(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`bd ${args.join(' ')} failed: ${r.stderr || r.error}`);
  }
  return r.stdout;
}

interface Shown {
  status: string;
  labels?: string[];
  notes?: string;
  metadata?: Record<string, unknown>;
}
function show(id: string): Shown {
  const v = JSON.parse(bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
const hasLabel = (id: string, label: string): boolean => (show(id).labels ?? []).includes(label);

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 120_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // bd briefly locked, or the window busy: try again
    }
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** One DevTools-protocol call against the workbench page. */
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
async function inPage<T>(expression: string): Promise<T> {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
  return r.result.value as T;
}

/** Runs `expression` in a webview's document (the Input needed tab, the permission form): an out-of-process iframe. */
async function inForm<T>(expression: string): Promise<T> {
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const wrapped = `(() => { const f = document.querySelector('iframe#active-frame'); const document_ = f ? f.contentDocument : document; if (!document_ || !document_.getElementById('form')) return { none: true }; return { value: (function (document) { return ${expression}; })(document_) }; })()`;
  for (const t of list.filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
    const ws = new WS(t.webSocketDebuggerUrl);
    const r = await new Promise<any>((resolve) => {
      ws.onerror = () => resolve(undefined);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: wrapped, returnByValue: true } }));
      ws.onmessage = (e: { data: string }) => {
        const m = JSON.parse(e.data);
        if (m.id === 1) {
          resolve(m.error ? undefined : m.result);
        }
      };
    });
    try {
      ws.close();
    } catch {
      // already closed
    }
    const v = r?.result?.value;
    if (v && !v.none) {
      return v.value as T;
    }
  }
  throw new Error(`no form among ${list.map((x) => `${x.type}:${x.url.slice(0, 40)}`).join(', ')}`);
}

/** Frames for the recording: one every FRAME_EVERY_MS while `recording` is set. */
async function captureLoop(): Promise<void> {
  while (recording) {
    const started = Date.now();
    try {
      fs.writeFileSync(path.join(OUT, 'frames', `${String(frameNo++).padStart(5, '0')}.png`), await png());
    } catch {
      // window busy: skip a frame
    }
    await sleep(Math.max(0, FRAME_EVERY_MS - (Date.now() - started)));
  }
}
async function capture(name: string): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll'); // bw-demo has no remote: the branch-push warnings are noise here
  await sleep(1200);
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), await png());
}
function beginSection(text: string): void {
  sections.push({ text, startFrame: frameNo, endFrame: frameNo });
}
function endSection(): void {
  if (sections.length) sections[sections.length - 1].endFrame = frameNo;
}

/**
 * VS Code refuses modal dialogs while an extension-test run is hosting it, so the Merge... confirmation is shown
 * as a QuickPick instead: the extension's own message text and choices, only the widget differs.
 */
function showConfirmAsQuickPick(): void {
  const win = vscode.window as unknown as { showInformationMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showInformationMessage.bind(vscode.window);
  win.showInformationMessage = (message: string, ...rest: any[]) =>
    /^Merging approves|^Queue /.test(message) && rest[0] && typeof rest[0] === 'object'
      ? Promise.resolve(vscode.window.showQuickPick(rest.slice(1) as string[], { title: 'Confirm', placeHolder: message, ignoreFocusOut: true }))
      : original(message, ...rest);
}
const placeholder = () => inPage<string>(`(document.querySelector('.quick-input-widget:not([style*="display: none"]) input') || {}).placeholder || ''`);
const clickPick = (label: string) =>
  inPage<boolean>(`(() => { const r = [...document.querySelectorAll('.quick-input-widget .monaco-list-row')].find(r => r.textContent.trim() === ${JSON.stringify(label)}); if (r) { r.click(); return true; } return false; })()`);

/**
 * The bead panel's review text (src/views/mergeReview.ts: Merge... opens the bead panel itself -- a webview, not a
 * plain text editor). Scans every webview target for its `#active-frame` body text, same nested-iframe indirection
 * `inForm` uses for the question/permission forms.
 */
async function reviewText(): Promise<string> {
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const expr = `(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; return (d && d.body) ? d.body.innerText : ''; })()`;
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
    const text = r?.result?.value as string | undefined;
    if (text && text.includes('Awaiting your review')) {
      return text;
    }
  }
  return '';
}

suite('Flagship demo, as-is cut (bw-ujmx)', function () {
  this.timeout(25 * 60_000);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-flagship-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    showConfirmAsQuickPick();
    const originalWarn = vscode.window.showWarningMessage.bind(vscode.window);
    (vscode.window as any).showWarningMessage = (message: string, ...rest: any[]) => {
      // VS Code refuses modal dialogs while hosting an extension-test run; the one-time "Before Beadweaver
      // starts its first AI session" disclosure (dispatchCommands.ts confirmDispatchPolicy) is answered here
      // instead of in a real dialog -- the same substitution reviewAtMerge.demo.ts makes for Merge....
      if (/^Before Beadweaver starts its first AI session$/.test(message)) {
        return Promise.resolve('Continue');
      }
      console.log('[flagship demo] warning:', message);
      return (originalWarn as any)(message, ...rest);
    };
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    await sleep(2000);
  });

  test('pre-flight: sling demo-shout and demo-lang, off camera', async function () {
    const results = await vscode.commands.executeCommand('beadweaver.slingBatch', ['demo-shout', 'demo-lang']);
    console.log('[flagship demo] slingBatch results:', JSON.stringify(results));
    await until('demo-shout Ready to merge', () => hasLabel('demo-shout', 'dispatch-needs-merge'), 180_000);
    await until('demo-lang Needs you', () => hasLabel('demo-lang', 'dispatch-needs-input'), 180_000);
    const shout = show('demo-shout');
    const lang = show('demo-lang');
    fs.writeFileSync(
      path.join(OUT, 'preflight.json'),
      JSON.stringify(
        {
          shout: { labels: shout.labels ?? [], verify: shout.metadata?.verify ?? null },
          lang: { labels: lang.labels ?? [], question: lang.metadata?.question ?? null },
        },
        null,
        2,
      ),
    );
  });

  test('0. elevator pitch: the sidebar', async () => {
    recording = true;
    void captureLoop();
    beginSection('Beadweaver: a cockpit for running agents');
    await vscode.commands.executeCommand('beadweaver.needsYou.focus');
    await sleep(1500);
    await capture('00-sidebar-needs-you');
    await vscode.commands.executeCommand('beadweaver.queue.focus');
    await sleep(1200);
    await vscode.commands.executeCommand('beadweaver.sessions.focus');
    await sleep(1200);
    await vscode.commands.executeCommand('beadweaver.epics.focus');
    await sleep(1500);
    await capture('01-sidebar-epics');
    endSection();
  });

  test('2. product management', async () => {
    beginSection('Agents propose; a human approves');
    await vscode.commands.executeCommand('beadweaver.showBead', 'demo-play');
    await sleep(2000);
    await capture('02-demo-play-customer-value');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.openDrafts');
    await sleep(2000);
    await capture('03-drafts-demo-plugin');
    await vscode.commands.executeCommand('beadweaver.approveDraft', 'demo-plugin');
    await vscode.commands.executeCommand('beadweaver.approveDraft', 'demo-plug1');
    await vscode.commands.executeCommand('beadweaver.approveDraft', 'demo-plug2');
    await sleep(1500);
    await capture('04-drafts-approved');
    await vscode.commands.executeCommand('beadweaver.openDispatch');
    await sleep(2000);
    await capture('05-dispatch-epic-rail');
    endSection();
  });

  test('3. engineering workflow', async () => {
    beginSection('Sling, answer, verify, merge');
    await vscode.commands.executeCommand('beadweaver.slingEpic', 'demo-play');
    await sleep(2500);
    await capture('06-slung-demo-play');

    await vscode.commands.executeCommand('beadweaver.needsYou.focus');
    await sleep(1200);
    void vscode.commands.executeCommand('beadweaver.answerQuestion', 'demo-lang');
    await until('the Input needed tab', async () => (await inForm<number>(`document.querySelectorAll('textarea#answer').length`)) === 1);
    await capture('07-input-needed-demo-lang');
    await inForm(`(() => { document.querySelector('textarea#answer').value = ${JSON.stringify(LANG_ANSWER)}; return true; })()`);
    await inForm(`(() => { const b = document.querySelector('button[type=submit]'); setTimeout(() => b.click(), 50); return true; })()`);
    await until('demo-lang resumed', () => !hasLabel('demo-lang', 'dispatch-needs-input'), 180_000);

    await vscode.commands.executeCommand('beadweaver.sessions.focus');
    await sleep(1200);
    await capture('08-sessions-demo-shout-ready');

    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const merging = vscode.commands.executeCommand('beadweaver.mergeReviewBead', 'demo-shout');
    // Many demo-play children are still being slung/verified/auto-merged in the background (slingEpic just above);
    // mergeReviewBead's own fresh-read check contends with them for the same git repo, so this needs real patience.
    await until('the review document', async () => (await reviewText()).includes('Awaiting your review'), 300_000);
    await capture('09-merge-review-demo-shout');
    await until('the confirmation dialog', async () => (await placeholder()).includes('approves'), 60_000);
    await capture('10-merge-confirm-demo-shout');
    assert.ok(await clickPick('Merge'), 'no Merge button');
    await merging;
    await until('demo-shout closed', () => show('demo-shout').status === 'closed', 240_000);
    await vscode.commands.executeCommand('beadweaver.needsYou.focus');
    await sleep(1500);
    await capture('11-demo-shout-merged');
    endSection();
  });

  suiteTeardown(() => {
    recording = false;
    if (!OUT || sections.length === 0) {
      return;
    }
    fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify({ steps: sections }, null, 2));
  });
});
