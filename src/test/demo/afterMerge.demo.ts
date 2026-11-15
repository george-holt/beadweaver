/**
 * The "[after-merge] criterion: Ready to merge, Merge, Review, Done, closed" demo (bw-uvke.24, split from bw-jjmt AC11),
 * driven inside the extension host by scripts/demo/run-after-merge-demo.js. One bead of bw-demo carries an `[after-merge]`
 * criterion. The scripted session (scripts/demo/fake-session.js) hands it off `done` with an `after_merge` step; verify passes,
 * so the bead is Ready to merge. Merge... opens the decision screen (the step is listed under "After merge, you will need
 * to"); its Merge button hands the bead to the merge queue, which lands it and, because of the criterion, leaves it open as
 * Review (`dispatch-review`) instead of closing it. Needs You (Active Beads) lists it as Review with the step text; Done
 * records `review_done` and closes it. "Review" here is the state, not the `[review]` criterion tag.
 * The window is captured over the DevTools protocol the runner opened; every write is read back with `bd show`.
 * Writes docs/demos/after-merge/ (screenshots, walkthrough.md, and the frames the runner turns into recording.mp4).
 */

import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const FRAME_EVERY_MS = 500;
const ID = 'demo-after-merge';

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];
const readbacks: { heading: string; command: string; output: string }[] = [];
let frameNo = 0;
let recording = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node. */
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
  // Async with a timeout: a synchronous bd would freeze the extension host that the sessions and the sling run in.
  return new Promise((resolve, reject) => {
    execFile(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error(`bd ${args.join(' ')} failed: ${stderr || err.message}`)) : resolve(stdout),
    );
  });
}

interface Shown {
  status: string;
  labels?: string[];
  notes?: string;
  close_reason?: string;
  acceptance_criteria?: string;
  metadata?: Record<string, unknown>;
}
async function show(id: string): Promise<Shown> {
  const v = JSON.parse(await bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
const hasLabel = async (id: string, label: string) => ((await show(id)).labels ?? []).includes(label);
const dispatchLabels = async (id: string) => ((await show(id)).labels ?? []).filter((l) => l.startsWith('dispatch-'));
const metaText = async (id: string, key: string): Promise<string> => {
  const v = (await show(id)).metadata?.[key];
  return v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
};
function readback(heading: string, command: string, output: string): void {
  readbacks.push({ heading, command, output });
}

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 180_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // bd briefly locked, or the window busy: try again
    }
    await sleep(500);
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
/** Frames for the recording: one every FRAME_EVERY_MS while `recording` is set, written as they are taken. */
async function recordFrames(): Promise<void> {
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
async function capture(name: string): Promise<string> {
  await vscode.commands.executeCommand('notifications.clearAll'); // bw-demo has no remote: the branch-push warnings are noise here
  await sleep(1500);
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), await png());
  return file;
}
async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body });
}

/** VS Code refuses modal dialogs while an extension-test run hosts it: the one-time first-session disclosure is answered Continue. */
function acknowledgeFirstSessionPolicy(): void {
  const win = vscode.window as unknown as { showWarningMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: string, ...rest: any[]) =>
    /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
}

/** Same mechanism as reviewAtMerge.demo.ts's: runs `expression` in whichever webview has an element matching `marker`. */
async function inWebview<T>(marker: string, expression: string): Promise<T> {
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const wrapped = `(() => { const f = document.querySelector('iframe#active-frame'); const document_ = f ? f.contentDocument : document; if (!document_ || !(${marker})) return { none: true }; return { value: (function (document) { return ${expression}; })(document_) }; })()`;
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
  throw new Error(`no webview among ${list.map((x) => `${x.type}:${x.url.slice(0, 40)}`).join(', ')} matches ${marker}`);
}
const inDecisionScreen = <T>(expr: string) =>
  inWebview<T>(`document_.getElementById('btn-merge') && (document_.querySelector('header h1') || {}).textContent?.startsWith(${JSON.stringify(ID + ' ')})`, expr);

suite('[after-merge] criterion: Ready to merge, Merge, Review, Done, closed demo', function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-after-merge-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    acknowledgeFirstSessionPolicy();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    recording = true;
    void recordFrames();
    await sleep(2000);
  });

  test('1. a bead with an [after-merge] criterion ends Ready to merge', async () => {
    const criteria = (await show(ID)).acceptance_criteria ?? '';
    assert.ok(/^\s*2\.\s*\[after-merge\]/m.test(criteria), `criterion 2 of ${ID} is not [after-merge]: ${criteria}`);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('A bead with an [after-merge] criterion', '01-before', `\`${ID}\` is ready. Criterion 1 the session can check; criterion 2 starts with \`[after-merge]\`: a person can only do it once the work is on \`main\`.`);
    await vscode.commands.executeCommand('beadweaver.startBatch', [ID]);
    await until('Ready to merge', async () => hasLabel(ID, 'dispatch-needs-merge'));
    assert.ok(!(await hasLabel(ID, 'dispatch-failed')));
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('Ready to merge', '02-ready-to-merge', 'The scripted session handed off `done`, naming the step to do after the merge. Verify reran the tests and passed; the bead is Ready to merge, not Failed.');
    readback('verify passed', `bd show ${ID} --json  (metadata.verify)`, JSON.stringify({ passed: JSON.parse(await metaText(ID, 'verify')).passed }));
    readback('dispatch labels', `bd show ${ID}  (labels)`, (await dispatchLabels(ID)).join(', '));
  });

  test('2. Merge: the decision screen lists the after-merge step, the queue lands the bead', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.mergeReviewBead', ID);
    await until('the decision screen', async () => (await inDecisionScreen<string>(`(document.body.innerText || '')`)).includes('After merge, the user will need to'), 60_000);
    await step('Merge... lists the step the user will do afterwards', '03-decision-screen', 'The decision screen shows **After merge, the user will need to** with the step the session recorded. Pressing **Merge** hands the bead to the merge queue.');
    assert.ok(await inDecisionScreen<boolean>(`(() => { const b = document.getElementById('btn-merge'); if (!b) return false; b.click(); return true; })()`), 'no #btn-merge on the decision screen');
    await until('Review (dispatch-review)', async () => hasLabel(ID, 'dispatch-review'), 240_000);
    const s = await show(ID);
    assert.notStrictEqual(s.status, 'closed', 'a bead with an [after-merge] criterion stays open after Merge');
    assert.ok(await metaText(ID, 'merged_commit'), 'merged_commit is recorded');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    // Active Beads groups are collapsed: select Needs You (the second group) and open it so the Review row is on screen.
    await vscode.commands.executeCommand('list.focusFirst');
    await vscode.commands.executeCommand('list.focusDown');
    await vscode.commands.executeCommand('list.expand');
    // The row's text (Review, priority, the step) is long: widen the sidebar so the screenshot can read it.
    for (let i = 0; i < 12; i++) {
      await vscode.commands.executeCommand('workbench.action.decreaseViewWidth');
    }
    await sleep(1500);
    await step('Merged, and waiting in Needs You as Review', '04-review-row', 'The queue landed the commit on `main` and recorded `merged_commit`, but did not close the bead: it carries `dispatch-review`. Needs You lists it as **Review** with the step to do. This is the state, not the `[review]` criterion tag.');
    readback('merged but open', `bd show ${ID} --json  (status, labels, metadata.merged_commit)`, JSON.stringify({ status: s.status, labels: await dispatchLabels(ID), merged_commit: await metaText(ID, 'merged_commit') }));
  });

  test('3. Done records review_done and closes the bead', async () => {
    await vscode.commands.executeCommand('beadweaver.reviewDoneBead', ID);
    await until(`${ID} closed`, async () => (await show(ID)).status === 'closed', 60_000);
    const done = JSON.parse(await metaText(ID, 'review_done'));
    assert.ok(done.by && done.at);
    assert.ok(!(await hasLabel(ID, 'dispatch-review')), 'the Review label is cleared');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('Done: the bead is closed', '05-done-closed', 'The person did the step and it worked: **Done** wrote `review_done {by, at}` and closed the bead. It is no longer in Needs You.');
    readback('review_done recorded, bead closed', `bd show ${ID} --json  (status, metadata.review_done)`, JSON.stringify({ status: 'closed', review_done: done }));
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
        const sh = await show(ID);
        fs.writeFileSync(path.join(OUT, 'failure.json'), JSON.stringify({ status: sh.status, labels: sh.labels, notes: sh.notes, metadata: sh.metadata }, null, 2));
      } catch {
        // best effort
      }
    }
  });

  suiteTeardown(() => {
    recording = false;
    if (!OUT || steps.length === 0) {
      return;
    }
    const lines = [
      '# Demo: an [after-merge] criterion goes Ready to merge, Merge, Review, Done, closed',
      '',
      '> **The session is scripted; everything around it is real.** `claude` is a stand-in first on PATH (`scripts/demo/fake-claude.js`,',
      '> running `scripts/demo/fake-session.js`). Verify, Active beads, Merge... and its decision screen, the merge queue, the Review state and Done are the real extension',
      '> acting on a real bd store in the disposable `bw-demo` ([docs/testing.md](../../testing.md)).',
      '',
      `Generated by \`npm run demo:after-merge\` on ${new Date().toISOString().slice(0, 10)} from a fresh \`bw-demo\`. Recording: [recording.mp4](recording.mp4).`,
      '',
      '> **One substitution:** VS Code refuses modal dialogs while hosting an extension test run, so the one-time "Before Beadweaver starts its first AI session" disclosure is answered **Continue** without being shown.',
      '',
      '## What a user can now do',
      '',
      'A bead whose author wrote an `[after-merge]` criterion is merged like any other, but is not closed: it waits in Needs You as **Review** with the step to do. The person does it, then presses **Done** (closes the bead) or **Didn’t work…** (files a bug).',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    lines.push('## Read-back from bd', '');
    for (const r of readbacks) {
      lines.push(`**${r.heading}**`, '', `\`${r.command}\``, '', '```', r.output, '```', '');
    }
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
