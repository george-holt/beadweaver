/**
 * The "customer-value thread, end to end" demo (bw-jmqz.7), the closing demo of epic bw-jmqz, driven inside
 * the extension host by scripts/demo/run-decision-demo.js. One epic carries a Customer value paragraph and
 * one child bead whose second criterion is [review]. The scripted session (scripts/demo/fake-decision-session.js,
 * set through `beadweaver.lite.sessionCommand`) raises a real AskUserQuestion shaped as the Scope ask
 * (bw-jmqz.6) before it hands off `done`. This demo drives, in order: Sling Epic...'s preview and its Confirm
 * (the one child launches); the Scope ask, answered Defer to a new bead, in the decision-style ask screen; the
 * bead reaching Ready to merge; Merge... opening the decision screen, where the [review] criterion is marked
 * unsatisfied and Accept and defer... both queues the merge (which lands and closes the bead) and files a
 * second follow-up; and, with both follow-ups now children of the epic, Sling Epic... run again on it, showing
 * them carrying the inherited customer value. Writes docs/demos/decision-screen/ (screenshots, walkthrough.md,
 * frames the runner turns into recording.mp4).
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
const EPIC = 'demo-flow';
const BEAD = 'demo-flow-a';
const PREVIEW_TAB_LABEL = `Sling preview: ${EPIC}`;
const SCOPE_SNIPPET = 'README blurb';
const DEFER_REASON = "The wording doesn't read warm yet; worth its own pass rather than blocking this merge.";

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
  return new Promise((resolve, reject) => {
    execFile(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error(`bd ${args.join(' ')} failed: ${stderr || err.message}`)) : resolve(stdout),
    );
  });
}

interface Shown {
  id: string;
  status: string;
  labels?: string[];
  description?: string;
  acceptance_criteria?: string;
  metadata?: Record<string, unknown>;
}
async function show(id: string): Promise<Shown> {
  const v = JSON.parse(await bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
const hasLabel = async (id: string, label: string) => ((await show(id)).labels ?? []).includes(label);
async function childrenOf(epic: string): Promise<Shown[]> {
  const v = JSON.parse(await bd('list', '--parent', epic, '--all', '--json', '--limit', '0'));
  return Array.isArray(v) ? v : [];
}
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
  // No notifications.clearAll here (unlike reviewAtMerge.demo.ts): this demo's own step 3 needs the "Dispatched
  // session... asks" notification to still be on screen, and to click it, right after this capture.
  await sleep(1200);
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), await png());
  return file;
}
async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body });
}
function tabLabels(): string[] {
  return vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label);
}
async function inPage<T>(expression: string): Promise<T> {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
  return r.result.value as T;
}

/** The notification items about a dispatched session's ask whose message contains `about`. */
const ITEMS = (about: string) =>
  `[...document.querySelectorAll('.notification-list-item')].filter(i => { const m = i.querySelector('.notification-list-item-message'); return m && m.textContent.startsWith('Dispatched session') && m.textContent.includes(${JSON.stringify(about)}); })`;
const buttons = (about: string) => inPage<string[]>(`${ITEMS(about)}.flatMap(i => [...i.querySelectorAll('.monaco-button')].map(b => b.textContent.trim()))`);
const clickExpr = (about: string, label: string) =>
  `(() => { const b = ${ITEMS(about)}.flatMap(i => [...i.querySelectorAll('.monaco-button')]).find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (b) { b.click(); return true; } return false; })()`;
const waitForButton = (about: string, label: string) => until(`a notification button "${label}" for "${about}"`, async () => (await buttons(about)).includes(label));
async function click(about: string, label: string): Promise<void> {
  assert.ok(await inPage<boolean>(clickExpr(about, label)), `no notification button "${label}"`);
}
const notificationText = (about: string) => inPage<string>(`${ITEMS(about)}.map(i => i.querySelector('.notification-list-item-message').textContent.trim()).join(' | ')`);

/**
 * Runs `expression` against the document of whichever webview target has an element matching `marker` (an
 * expression over `document`), trying every `vscode-webview` DevTools target -- a webview is an out-of-process
 * iframe, and its page sits in a nested `#active-frame` when it has one. Covers the Scope-ask/plain-ask form
 * (`askFormHtml.ts`), the decision screen (`decisionHtml.ts`) and the Sling preview (`slingPreviewHtml.ts`):
 * same mechanism as `askLive.demo.ts`'s `inForm`, generalized past its `#form` marker.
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
const inAskForm = <T>(expr: string) => inWebview<T>(`document_.getElementById('form')`, expr);
const inDecisionPanel = <T>(expr: string) => inWebview<T>(`document_.getElementById('btn-merge')`, expr);
const inSlingPreview = <T>(expr: string) => inWebview<T>(`document_.getElementById('confirm')`, expr);

/**
 * VS Code refuses modal dialogs while an extension-test run is hosting it ("DialogService: refused to show
 * dialog in tests"), so the one-time "Before Beadweaver starts its first AI session" disclosure
 * (dispatchCommands.ts's `confirmDispatchPolicy`, bw-cgns) cannot be a real modal here. Answered the same way
 * flagship.demo.ts and reviewAtMerge.demo.ts answer their own modals: substituted, not skipped.
 */
function acknowledgeFirstSessionPolicy(): void {
  const win = vscode.window as unknown as { showWarningMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: string, ...rest: any[]) =>
    /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
}

suite('The customer-value thread, end to end', function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-decision-demo.js');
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

  test('1. an epic with a customer-value paragraph, and a child carrying a [review] criterion', async () => {
    await vscode.commands.executeCommand('beadweaver.spotlightEpic', EPIC);
    await sleep(1000);
    await step(
      'An epic with a Customer value paragraph, and one child carrying a [review] criterion',
      '01-epic-graph',
      `\`${EPIC}\` opens with "Customer value: a first-time visitor who currently lands on a bare page, so they get a warm welcome and a clear goodbye instead." Its one child, \`${BEAD}\`, has a \`[review]\` criterion: only a human can judge whether the blurb reads warm.`,
    );
    const epic = await show(EPIC);
    readback(`${EPIC}: the Customer value paragraph`, `bd show ${EPIC}  (description)`, epic.description ?? '');
  });

  test('2. Sling Epic... opens the preview; Confirm launches the one child', async () => {
    await vscode.commands.executeCommand('beadweaver.slingEpic', EPIC);
    await until(`the "${PREVIEW_TAB_LABEL}" tab`, () => tabLabels().includes(PREVIEW_TAB_LABEL));
    await step(
      "Sling Epic...'s preview: the epic's customer value and the estimate's basis",
      '02-preview',
      `Clicking Sling Epic… opens this preview before anything launches: \`${EPIC}\`'s customer value at the top, \`${BEAD}\` as the one child to start, and an estimate stating its basis.`,
    );
    assert.ok(!(await hasLabel(BEAD, 'dispatch-running')), `${BEAD} must still be untouched before Confirm`);
    assert.ok(await inSlingPreview<boolean>(`(() => { document.getElementById('confirm').click(); return true; })()`), 'no Confirm button in the preview');
    await until(`${BEAD} dispatch-running`, () => hasLabel(BEAD, 'dispatch-running'));
  });

  test('3. the session finds more scope mid-work and asks; the human defers it to a new bead', async () => {
    await waitForButton(SCOPE_SNIPPET, 'Answer…');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    const message = await notificationText(SCOPE_SNIPPET);
    await step(
      'The session finds more scope mid-work and asks',
      '03-scope-ask-notification',
      `The hidden session's \`AskUserQuestion\` is shaped as the Scope ask (header \`Scope\`, the three fixed options): the ask form recognises it and will open the decision-style screen instead of a plain form.\n\nNotification: _${message}_`,
    );
    await click(SCOPE_SNIPPET, 'Answer…');
    await until('the Scope-ask screen', async () => (await inAskForm<number>(`document.querySelectorAll('input[name=choice]').length`)) === 3);
    const shown = await inAskForm<string>(`document.body.innerText`);
    assert.ok(shown.includes('Customer value'), 'the Scope-ask screen must show the Customer value section');
    assert.ok(shown.includes('Bill'), 'the Scope-ask screen must show the Bill section');
    assert.ok(shown.includes('first-time visitor'), "the Scope-ask screen must show the epic's own customer value text");
    const before = (await childrenOf(EPIC)).map((c) => c.id);
    await inAskForm(`(() => { document.querySelector('input[name=choice][value="Defer to a new bead"]').click(); return true; })()`);
    await step(
      'The Scope ask opens the decision screen: customer value and bill in view before deciding',
      '04-scope-ask-form',
      `Same screen Merge and Stuck show: \`${EPIC}\`'s customer value and the bill so far, above the fork itself. The human picks **Defer to a new bead** rather than growing this bead's scope or dropping it.`,
    );
    await inAskForm(`(() => { const b = document.querySelector('button[type=submit]'); setTimeout(() => b.click(), 50); return true; })()`);
    await until('a new child of the epic (the Scope-ask follow-up)', async () => (await childrenOf(EPIC)).length > before.length);
    const after = await childrenOf(EPIC);
    const followUp1 = after.find((c) => !before.includes(c.id));
    assert.ok(followUp1, 'no new follow-up bead found under the epic after Defer');
    readback(
      `${followUp1!.id}: created by Defer, carrying the epic's customer value`,
      `bd show ${followUp1!.id}  (description)`,
      followUp1!.description ?? '',
    );
  });

  test('4. the session hands off done; the bead is Ready to merge, not Failed', async () => {
    await until(`${BEAD} dispatch-needs-merge`, () => hasLabel(BEAD, 'dispatch-needs-merge'));
    assert.ok(!(await hasLabel(BEAD, 'dispatch-failed')), 'the scripted session should hand off done, not fail verify');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step(
      'The session hands off done; the bead is Ready to merge',
      '05-ready-to-merge',
      `\`${BEAD}\` reached Ready to merge after answering the Scope ask: the \`[review]\` criterion carries a review pointer instead of blocking the handoff.`,
    );
  });

  test('5. Merge... opens the decision screen; Accept and defer... queues the merge and files a second follow-up', async () => {
    await vscode.commands.executeCommand('beadweaver.mergeReviewBead', BEAD);
    await until('the decision screen', async () => (await inDecisionPanel<number>(`document.querySelectorAll('.unsat').length`)) === 1);
    await step(
      "Merge...'s decision screen: customer value, checks, bill and the [review] criterion",
      '06-decision-screen',
      `The same screen as the Scope ask, now at Merge: customer value, the checks line, the bill, and every criterion with its evidence -- the \`[review]\` one first. The human is not satisfied with it yet.`,
    );
    // bw-ypkh.2 AC2: the rev-4 restyle (Merge as the one primary action, state words, the aligned Bill) judged
    // in both themes, fixture-matched by filename to the step above -- not added to `steps`, so the narrative's
    // numbering stays the one bw-jmqz.7 wrote.
    for (const [theme, key] of [['Light Modern', 'light'], ['Dark Modern', 'dark']] as const) {
      await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
      await sleep(800);
      fs.writeFileSync(path.join(OUT, 'screenshots', `06-decision-screen-${key}.png`), await png());
    }
    await inDecisionPanel(`(() => { document.querySelector('.unsat').checked = true; document.getElementById('reason').value = ${JSON.stringify(DEFER_REASON)}; return true; })()`);
    const before = (await childrenOf(EPIC)).map((c) => c.id);
    assert.ok(await inDecisionPanel<boolean>(`(() => { document.getElementById('btn-defer').click(); return true; })()`), 'no Accept and defer button');
    await step(
      'Accept and defer...: marked unsatisfied, with a reason, instead of a plain Merge',
      '07-accept-and-defer',
      `**Accept and defer…** both queues the merge -- the \`[review]\` criterion is still approved, so nothing is left blocking main -- and files a second follow-up bead for the wording itself, carrying the reason: "${DEFER_REASON}"`,
    );
    await until(`${BEAD} closed`, async () => (await show(BEAD)).status === 'closed');
    await until('a second new child of the epic (the Accept-and-defer follow-up)', async () => (await childrenOf(EPIC)).length > before.length);
    const after = await childrenOf(EPIC);
    const followUp2 = after.find((c) => !before.includes(c.id));
    assert.ok(followUp2, 'no second follow-up bead found under the epic after Accept and defer');
    const approval = JSON.parse(String((await show(BEAD)).metadata?.review_approval ?? '{}'));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('The merge lands on main; the bead closes', '08-merged-closed', `The merge queue landed \`${BEAD}\`'s branch and closed it. \`review_approval.deferred\` maps the deferred criterion to the new follow-up's id.`);
    readback(`${BEAD}: review_approval, with the deferred criterion mapped to the new follow-up`, `bd show ${BEAD} --json  (metadata.review_approval)`, JSON.stringify(approval));
    readback(`${followUp2!.id}: created by Accept and defer, carrying the epic's customer value`, `bd show ${followUp2!.id}  (description)`, followUp2!.description ?? '');
  });

  test('6. Sling Epic... run again shows both follow-ups, carrying the inherited customer value', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.slingEpic', EPIC);
    await until(`the "${PREVIEW_TAB_LABEL}" tab`, () => tabLabels().includes(PREVIEW_TAB_LABEL));
    const epicDescription = (await show(EPIC)).description ?? '';
    const customerValue = epicDescription.replace(/^.*Customer value: /, '').trim();
    await step(
      "Sling Epic...'s preview, run again: both follow-ups are now in the same backlog",
      '09-preview-with-followups',
      `The epic's customer value is unchanged; its child list now includes both follow-up beads created above, each carrying "Customer value: ${customerValue}" in its own description -- copied onto the new bead by followUp.ts, not just inherited by reference, so it survives even once the bead leaves this epic.`,
    );
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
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
      '# Demo: the customer-value thread, from plan to decision',
      '',
      '> **Only Claude Code is replaced by a script.** The session is `scripts/demo/fake-decision-session.js`, set',
      '> through `beadweaver.lite.sessionCommand` with the real `{permissions}` flags. It starts the real',
      '> `scripts/dispatch/permission-server.js`, speaks MCP to it and calls `approve` as `claude -p',
      '> --permission-prompt-tool mcp__bw__approve` does, raising one `AskUserQuestion` shaped as the Scope ask',
      '> (bw-jmqz.6) before it hands off `done`. Sling Epic…, its preview, the Scope ask, the decision screen,',
      '> Accept and defer…, the merge queue and `review_approval` are the real extension acting on a real bd',
      '> store in the disposable `bw-demo` ([docs/testing.md](../../testing.md)).',
      '',
      `Generated by \`npm run demo:decision\` on ${new Date().toISOString().slice(0, 10)} from a freshly reset \`bw-demo\`. Recording: [recording.mp4](recording.mp4).`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings.',
      '',
      '## What a user can now do',
      '',
      "An epic's customer value follows its work everywhere a human decides something about it: in the Sling preview before anything launches, in the Scope ask when a session finds more to do than was asked, and at Merge when a `[review]` criterion needs a human's judgement. Deciding scope and merging no longer require reading a diff: the customer value, the bill so far and the evidence are all on screen, and deferring either kind of decision creates a real follow-up bead, in the same backlog, carrying that value forward.",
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
