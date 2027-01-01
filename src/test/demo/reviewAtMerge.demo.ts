/**
 * The "[review] criteria are judged at Merge" demo (bw-puwb.4), driven inside the extension host by
 * scripts/demo/run-review-demo.js. Two beads of bw-demo each carry a `[review]` criterion. The scripted session
 * (scripts/demo/fake-session.js, run by the stand-in `claude` scripts/demo/fake-claude.js) hands each off `done` with a `review` pointer; verify passes
 * and lists the criterion as awaiting review, so the bead is Ready to merge rather than Failed. The user then runs
 * Merge... on each, which opens the decision screen (decisionPanel.ts, bw-btfj): the [review] criterion with the
 * session's evidence and review pointer, and the Checks line from verify, read out of the webview's DOM, and
 *   - demo-approve: the screen's Merge button records review_approval, and the merge queue lands and closes the bead;
 *   - demo-decline: Reject with reason... records review_rejection and the note, sends the bead back, and nothing merges.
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

/**
 * VS Code refuses modal dialogs while an extension-test run is hosting it ("DialogService: refused to show dialog in
 * tests"), so the one-time "Before Beadweaver starts its first AI session" disclosure (dispatchCommands.ts's
 * `confirmDispatchPolicy`, bw-cgns) cannot be a real modal here: answered Continue.
 */
function acknowledgeFirstSessionPolicy(): void {
  const win = vscode.window as unknown as { showWarningMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: string, ...rest: any[]) =>
    /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
}

/**
 * Runs `expression` against the document of whichever webview target has an element matching `marker` (an
 * expression over `document_`), trying every `vscode-webview` DevTools target -- a webview is an out-of-process
 * iframe, and its page sits in a nested `#active-frame` when it has one. Same mechanism as beadCrud.demo.ts's.
 * Throws when no webview matches, so a missing decision screen fails the step that waits for it.
 */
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
/** The decision screen for `id` (its header names the bead; only the Ready-to-merge state has #btn-merge). */
const inDecisionScreen = <T>(id: string, expr: string) =>
  inWebview<T>(`document_.getElementById('btn-merge') && (document_.querySelector('header h1') || {}).textContent?.startsWith(${JSON.stringify(id + ' ')})`, expr);

interface DecisionContent {
  /** The [review] criterion's row: number, text, met, evidence and the session's review pointer. */
  review: string;
  /** The Checks section's summary line (verify's results). */
  checks: string;
}
/** What the decision screen shows for `id`'s [review] criterion and verify result, read from the webview's DOM. */
const decisionContent = (id: string) =>
  inDecisionScreen<DecisionContent>(
    id,
    `(() => { const checks = [...document.querySelectorAll('h2')].find(h => h.textContent.trim() === 'Checks'); return { review: (document.querySelector('.review-row') || {}).innerText || '', checks: (checks && checks.nextElementSibling && checks.nextElementSibling.innerText) || '' }; })()`,
  );
/** Clicks `button` on `id`'s decision screen: the page's own handler posts the message, as a real click does. */
async function click(id: string, button: string): Promise<void> {
  assert.ok(await inDecisionScreen<boolean>(id, `(() => { const b = document.getElementById(${JSON.stringify(button)}); if (!b) return false; b.click(); return true; })()`), `no #${button} on the decision screen`);
}

/** Waits for the decision screen Merge... opened on `id`, then asserts its [review] row, evidence and checks are there. */
async function readDecisionScreen(id: string): Promise<DecisionContent> {
  await until(`the decision screen for ${id}`, async () => (await decisionContent(id)).review !== '', 60_000);
  const c = await decisionContent(id);
  assert.ok(/#2 \[review\]/.test(c.review), `the decision screen shows no [review] criterion 2:\n${c.review}`);
  assert.ok(c.review.includes('scripted demo session'), `the decision screen shows no evidence for the [review] criterion:\n${c.review}`);
  assert.ok(c.review.includes(`scripted/${id}.md`), `the decision screen shows no review pointer for the [review] criterion:\n${c.review}`);
  assert.ok(c.checks.trim() !== '' && !/No verify results recorded/.test(c.checks), `the decision screen shows no verify result: "${c.checks}"`);
  return c;
}

suite('[review] criteria are judged at Merge demo', function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-review-demo.js');
    const ext = vscode.extensions.getExtension('Beadweaver.beadweaver');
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

  test('1. two beads whose second criterion is [review], slung together', async () => {
    const criteria = (await show(APPROVE)).acceptance_criteria ?? '';
    assert.ok(/^\s*2\.\s*\[review\]/m.test(criteria), `criterion 2 of ${APPROVE} is not [review]: ${criteria}`);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('Two beads, each with a [review] criterion', '01-before', `\`${APPROVE}\` and \`${DECLINE}\` are ready. Criterion 1 of each is checkable by the session; criterion 2 starts with \`[review]\`: only a human can judge it. Before this work such a bead could never leave Failed.`);
    await vscode.commands.executeCommand('beadweaver.startBatch', [APPROVE, DECLINE]);
    await until('both beads Ready to merge', async () => (await hasLabel(APPROVE, 'dispatch-needs-merge')) && (await hasLabel(DECLINE, 'dispatch-needs-merge')));
    assert.ok(!(await hasLabel(APPROVE, 'dispatch-failed')) && !(await hasLabel(DECLINE, 'dispatch-failed')));
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('Both sessions end Ready to merge, not Failed', '02-ready-to-merge', 'The scripted sessions handed off `done`; the [review] criterion carries a `review` pointer instead of blocking the handoff. Verify reran the tests, passed, and listed the [review] criterion as awaiting review.');
    for (const id of [APPROVE, DECLINE]) {
      const v = JSON.parse(await metaText(id, 'verify'));
      assert.strictEqual(v.passed, true);
      assert.deepStrictEqual(v.awaiting_review, [2]);
      readback(`${id}: verify passed and lists criterion 2 as awaiting review`, `bd show ${id} --json  (metadata.verify)`, JSON.stringify({ passed: v.passed, label: v.label, awaiting_review: v.awaiting_review }));
      readback(`${id}: dispatch labels`, `bd show ${id}  (labels)`, (await dispatchLabels(id)).join(', '));
    }
  });

  test('2. Merge... on demo-approve: the decision screen shows the [review] criterion, then Merge', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.mergeReviewBead', APPROVE);
    const shown = await readDecisionScreen(APPROVE);
    await step(
      "Merge... opens the decision screen: the [review] criterion, its evidence and verify's checks",
      '03-approve-decision-screen',
      `Merge... on \`${APPROVE}\` opens the decision screen. The \`[review]\` criterion is listed first, highlighted, with the session's evidence and its pointer to what to judge on the branch; **Checks** above it carries verify's result. Pressing **Merge** here is the human approving criterion 2; **Reject with reason...** is the way to say no.`,
    );
    readback(`${APPROVE}: the decision screen's [review] row`, 'decision screen, .review-row card', shown.review);
    readback(`${APPROVE}: the decision screen's Checks line`, 'decision screen, Checks', shown.checks);
    await click(APPROVE, 'vd-okb-2'); // Looks right (bw-rabb): without it Merge asks, in a modal a script cannot press
    await click(APPROVE, 'btn-merge');
    await until(`${APPROVE} closed`, async () => (await show(APPROVE)).status === 'closed', 240_000);
    const s = await show(APPROVE);
    const approval = JSON.parse(await metaText(APPROVE, 'review_approval'));
    assert.deepStrictEqual(approval.criteria, [2]);
    assert.ok(approval.by && approval.at);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('Merged and closed', '04-approve-closed', `The merge queue landed the branch and closed \`${APPROVE}\`. \`review_approval\` on the bead records who approved criterion 2 and when.`);
    readback(`${APPROVE}: review_approval recorded by Merge`, `bd show ${APPROVE} --json  (metadata.review_approval)`, JSON.stringify(approval));
    readback(`${APPROVE}: closed`, `bd show ${APPROVE} --json  (status, close_reason)`, JSON.stringify({ status: s.status, close_reason: s.close_reason }));
  });

  test('3. Merge... on demo-decline: Reject with reason...', async () => {
    await vscode.commands.executeCommand('beadweaver.mergeReviewBead', DECLINE);
    await readDecisionScreen(DECLINE);
    await inDecisionScreen(DECLINE, `(() => { document.getElementById('reason').value = ${JSON.stringify(NOTE)}; return true; })()`);
    await step(
      'The reviewer is not satisfied, and says why',
      '05-decline-reason',
      `The same decision screen for \`${DECLINE}\`, but the wording does not satisfy the human. They write what the session should change in the reason box and choose **Reject with reason...** instead of Merge.`,
    );
    await click(DECLINE, 'btn-reject');
    await until('the note on the bead', async () => ((await show(DECLINE)).notes ?? '').includes(NOTE));
    await sleep(3000);
    const s = await show(DECLINE);
    assert.notStrictEqual(s.status, 'closed');
    assert.strictEqual(await metaText(DECLINE, 'review_approval'), '', 'a rejected bead must carry no review_approval');
    const rejection = JSON.parse(await metaText(DECLINE, 'review_rejection'));
    assert.deepStrictEqual(rejection.criteria, [2]);
    assert.strictEqual(rejection.reason, NOTE);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('Sent back, nothing merged', '06-decline-sent-back', `\`${DECLINE}\` is back with a session, the reason is on the bead as \`review_rejection\` and in its notes, there is no \`review_approval\`, and nothing reached \`main\`.`);
    readback(`${DECLINE}: review_rejection recorded by Reject with reason...`, `bd show ${DECLINE} --json  (metadata.review_rejection)`, JSON.stringify(rejection));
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
      '> pointer on the `[review]` criterion. Verify, Active beads, Merge... and its decision screen, Reject with reason..., the merge queue,',
      '> `review_approval` and `review_rejection` are the real extension acting on a real bd store in the disposable `bw-demo` ([docs/testing.md](../../testing.md)).',
      '',
      `Generated by \`npm run demo:review\` on ${new Date().toISOString().slice(0, 10)} from a freshly reset \`bw-demo\`. Recording: [recording.mp4](recording.mp4).`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings. A recording with captions carries them as a subtitle track in the file (what to validate at each step) and as a sidecar `recording.srt` next to it, which VLC loads on its own, so they show from the start: switch them off and on with **Subtitle > Sub Track** (*Disable*, then a track) or press **V** to cycle the subtitle tracks. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '> **One substitution:** VS Code refuses modal dialogs while hosting an extension test run, so the one-time',
      '> "Before Beadweaver starts its first AI session" disclosure is answered **Continue** without being shown.',
      '',
      '## What a user can now do',
      '',
      "A bead whose author wrote a criterion starting with `[review]` no longer ends Failed because only a human can judge it. The session hands off with evidence, the bead reaches Ready to merge, and Merge... opens the decision screen: the `[review]` criterion with the session's evidence and pointer, and verify's checks. The human approves the criterion by pressing **Merge** there, or declines with **Reject with reason...**.",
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
