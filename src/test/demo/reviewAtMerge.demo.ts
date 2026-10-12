/**
 * The "[review] criteria are judged at Merge" demo (bw-puwb.4), driven inside the extension host by
 * scripts/demo/run-review-demo.js. Two beads of bw-demo each carry a `[review]` criterion. The scripted session
 * (scripts/demo/fake-session.js, run by the stand-in `claude` scripts/demo/fake-claude.js) hands each off `done` with a `review` pointer; verify passes
 * and lists the criterion as awaiting review, so the bead is Ready to merge rather than Failed. The user then runs
 * Merge... on each: the review opens with "Awaiting your review", the confirmation names the [review] count, and
 *   - demo-approve: Merge confirms, records review_approval, and the merge queue lands and closes the bead;
 *   - demo-decline: Send back... takes a note, recorded on the bead, and nothing merges.
 * The window is captured over the DevTools protocol the runner opened; every write is read back with `bd show`.
 * Writes docs/demos/review-at-merge/ (screenshots, walkthrough.md, and the frames the runner turns into recording.mp4).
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
const APPROVE = 'demo-approve';
const DECLINE = 'demo-decline';
const NOTE = 'The goodbye blurb is too curt: make it warmer and name the visitor.';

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
/** A read-back for the walkthrough: the command a reader could run, and the part of its answer that matters. */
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
async function inPage<T>(expression: string): Promise<T> {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
  return r.result.value as T;
}

/**
 * VS Code refuses modal dialogs while an extension-test run is hosting it ("DialogService: refused to show dialog in
 * tests"), so the Merge... confirmation cannot be a real modal here. The same call, with the extension's own message text
 * and the same two buttons, is shown as a QuickPick instead: the text and choices are the extension's, only the widget differs.
 */
function showConfirmAsQuickPick(): void {
  const win = vscode.window as unknown as { showInformationMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showInformationMessage.bind(vscode.window);
  win.showInformationMessage = (message: string, ...rest: any[]) =>
    // only the Merge... confirmation (a modal with choices); every other message goes through untouched
    /^Merging approves|^Queue /.test(message) && rest[0] && typeof rest[0] === 'object'
      ? Promise.resolve(vscode.window.showQuickPick(rest.slice(1) as string[], { title: 'Confirm', placeHolder: message, ignoreFocusOut: true }))
      : original(message, ...rest);
}
const placeholder = () => inPage<string>(`(document.querySelector('.quick-input-widget:not([style*="display: none"]) input') || {}).placeholder || ''`);
const clickPick = (label: string) =>
  inPage<boolean>(`(() => { const r = [...document.querySelectorAll('.quick-input-widget .monaco-list-row')].find(r => r.textContent.trim() === ${JSON.stringify(label)}); if (r) { r.click(); return true; } return false; })()`);
const quickInputShown = () => inPage<boolean>(`!!document.querySelector('.quick-input-widget:not([style*="display: none"]) input')`);
async function type(text: string): Promise<void> {
  for (let i = 0; i < text.length; i += 3) {
    await cdp('Input.insertText', { text: text.slice(i, i + 3) });
    await sleep(40);
  }
}
/** The Merge... review document, once it is the active editor. */
const reviewText = () => vscode.window.activeTextEditor?.document.getText() ?? '';

suite('[review] criteria are judged at Merge demo', function () {
  this.bail(true);
  const running: Thenable<unknown>[] = [];

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-review-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    showConfirmAsQuickPick();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    recording = true;
    void recordFrames();
    await sleep(2000);
  });

  test('1. two beads whose second criterion is [review], slung together', async () => {
    const criteria = (await show(APPROVE)).acceptance_criteria ?? '';
    assert.ok(/^\s*2\.\s*\[review\]/m.test(criteria), `criterion 2 of ${APPROVE} is not [review]: ${criteria}`);
    await vscode.commands.executeCommand('beadweaver.queue.focus');
    await step('Two beads, each with a [review] criterion', '01-before', `\`${APPROVE}\` and \`${DECLINE}\` are ready. Criterion 1 of each is checkable by the session; criterion 2 starts with \`[review]\`: only a human can judge it. Before this work such a bead could never leave Failed.`);
    await vscode.commands.executeCommand('beadweaver.slingBatch', [APPROVE, DECLINE]);
    await until('both beads Ready to merge', async () => (await hasLabel(APPROVE, 'dispatch-needs-merge')) && (await hasLabel(DECLINE, 'dispatch-needs-merge')));
    assert.ok(!(await hasLabel(APPROVE, 'dispatch-failed')) && !(await hasLabel(DECLINE, 'dispatch-failed')));
    await vscode.commands.executeCommand('beadweaver.needsYou.focus');
    await step('Both sessions end Ready to merge, not Failed', '02-ready-to-merge', 'The scripted sessions handed off `done`; the [review] criterion carries a `review` pointer instead of blocking the handoff. Verify reran the tests, passed, and listed the [review] criterion as awaiting review.');
    for (const id of [APPROVE, DECLINE]) {
      const v = JSON.parse(await metaText(id, 'verify'));
      assert.strictEqual(v.passed, true);
      assert.deepStrictEqual(v.awaiting_review, [2]);
      readback(`${id}: verify passed and lists criterion 2 as awaiting review`, `bd show ${id} --json  (metadata.verify)`, JSON.stringify({ passed: v.passed, label: v.label, awaiting_review: v.awaiting_review }));
      readback(`${id}: dispatch labels`, `bd show ${id}  (labels)`, (await dispatchLabels(id)).join(', '));
    }
  });

  test('2. Merge... on demo-approve: Awaiting your review, then confirm', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    running.push(vscode.commands.executeCommand('beadweaver.mergeReviewBead', APPROVE));
    await until('the review document', () => reviewText().includes('Awaiting your review'), 60_000);
    const text = reviewText();
    assert.ok(/Review: .*scripted\/demo-approve\.md/.test(text), `no review pointer in the review:\n${text}`);
    await step('Merge... opens with "Awaiting your review"', '03-approve-review', `Merge... on \`${APPROVE}\` opens the review text first. Under **Awaiting your review (Merge approves these)** is criterion 2 and the session's pointer to what to judge and where the evidence is on the branch.`);
    await until('the confirmation dialog', async () => (await placeholder()).includes('approves'), 60_000);
    const dialog = await placeholder();
    assert.ok(/Merging approves 1 \[review\] criterion/.test(dialog), dialog);
    await step('The confirmation names the [review] criterion', '04-approve-confirm', 'The confirmation says "Merging approves 1 [review] criterion": pressing **Merge** is the human saying yes to it. **Send back...** is the way to say no.');
    assert.ok(await clickPick('Merge'), 'no Merge button');
    await Promise.all(running.splice(0));
    await until(`${APPROVE} closed`, async () => (await show(APPROVE)).status === 'closed', 240_000);
    const s = await show(APPROVE);
    const approval = JSON.parse(await metaText(APPROVE, 'review_approval'));
    assert.deepStrictEqual(approval.criteria, [2]);
    assert.ok(approval.by && approval.at);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.needsYou.focus');
    await step('Merged and closed', '05-approve-closed', `The merge queue landed the branch and closed \`${APPROVE}\`. \`review_approval\` on the bead records who approved criterion 2 and when.`);
    readback(`${APPROVE}: review_approval recorded by Merge`, `bd show ${APPROVE} --json  (metadata.review_approval)`, JSON.stringify(approval));
    readback(`${APPROVE}: closed`, `bd show ${APPROVE} --json  (status, close_reason)`, JSON.stringify({ status: s.status, close_reason: s.close_reason }));
  });

  test('3. Merge... on demo-decline: Send back... with a note', async () => {
    running.push(vscode.commands.executeCommand('beadweaver.mergeReviewBead', DECLINE));
    await until('the review document', () => reviewText().includes('Awaiting your review'), 60_000);
    await until('the confirmation dialog', async () => (await placeholder()).includes('approves'), 60_000);
    await step('The reviewer is not satisfied', '06-decline-confirm', `Same review for \`${DECLINE}\`, but the wording does not satisfy the human, so they choose **Send back...** instead of Merge.`);
    assert.ok(await clickPick('Send back...'), 'no Send back... button');
    await until('the note prompt', quickInputShown, 30_000);
    await type(NOTE);
    await step("Send back asks for the reviewer's note", '07-decline-note', 'The reviewer writes what the session should change. The note goes to the resumed session and is recorded on the bead.');
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await Promise.all(running.splice(0));
    await until('the note on the bead', async () => ((await show(DECLINE)).notes ?? '').includes(NOTE));
    await sleep(3000);
    const s = await show(DECLINE);
    assert.notStrictEqual(s.status, 'closed');
    assert.strictEqual(await metaText(DECLINE, 'review_approval'), '', 'a declined bead must carry no review_approval');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.sessions.focus');
    await step('Sent back, nothing merged', '08-decline-sent-back', `\`${DECLINE}\` is back with a session, the note is on the bead, there is no \`review_approval\`, and nothing reached \`main\`.`);
    readback(`${DECLINE}: the note is recorded`, `bd show ${DECLINE}  (notes)`, s.notes ?? '');
    readback(`${DECLINE}: no review_approval, not closed`, `bd show ${DECLINE} --json  (status, metadata.review_approval)`, JSON.stringify({ status: s.status, review_approval: null, labels: await dispatchLabels(DECLINE) }));
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      // kept in the output directory for diagnosis; the runner leaves failure.* behind only when the run failed
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
        const state: Record<string, unknown> = {};
        for (const id of [APPROVE, DECLINE]) {
          const sh = await show(id);
          state[id] = { status: sh.status, labels: sh.labels, notes: sh.notes, metadata: sh.metadata };
        }
        fs.writeFileSync(path.join(OUT, 'failure.json'), JSON.stringify(state, null, 2));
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
      '# Demo: a [review] criterion is judged at Merge',
      '',
      '> **The session is scripted; everything around it is real.** `claude` is a stand-in first on PATH (`scripts/demo/fake-claude.js`,',
      '> running `scripts/demo/fake-session.js`), so the extension takes its real launch and resume paths. It commits a placeholder file and hands off `done` with a `review`',
      '> pointer on the `[review]` criterion. Verify, Needs You, Merge..., Send back..., the merge queue and `review_approval`',
      '> are the real extension acting on a real bd store in the disposable `bw-demo` ([docs/testing.md](../../testing.md)).',
      '',
      `Generated by \`npm run demo:review\` on ${new Date().toISOString().slice(0, 10)} from a freshly reset \`bw-demo\`. Recording: [recording.mp4](recording.mp4).`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings. A recording with captions carries them as a subtitle track in the file (what to validate at each step) and as a sidecar `recording.srt` next to it, which VLC loads on its own, so they show from the start: switch them off and on with **Subtitle > Sub Track** (*Disable*, then a track) or press **V** to cycle the subtitle tracks. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '> **One substitution:** VS Code refuses modal dialogs while hosting an extension test run, so the Merge... confirmation',
      '> (the text of the extension itself, with its **Merge** and **Send back...** choices) is shown as a picker instead of a modal.',
      '',
      '## What a user can now do',
      '',
      'A bead whose author wrote a criterion starting with `[review]` no longer ends Failed because only a human can judge it. The session hands off with evidence, the bead reaches Ready to merge, and the human approves the criterion from that evidence by pressing Merge in Merge... (or declines with Send back...).',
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
