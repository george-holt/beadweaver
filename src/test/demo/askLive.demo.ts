/**
 * The ask-live demo (bw-qjxw.3), driven inside the extension host by scripts/demo/run-ask-demo.js. It slings
 * `demo-shout`, whose session is scripts/demo/fake-ask-session.js: a stand-in for Claude Code that asks through the
 * real permission-prompt MCP server and pipe. The window is captured and its notification buttons clicked over
 * the DevTools protocol the runner opened; the answers reach the real broker, UI and bd store. Writes
 * docs/demos/ask-live/ (screenshots + walkthrough.md) from what was observed.
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const LOG = process.env.BW_ASK_LIVE_LOG ?? path.join(os.tmpdir(), 'bw-ask-live-session.log'); // per run under scripts/demo/run-ask-demo.js (bw-evtx)
const BEAD = 'demo-shout';

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  metadata?: Record<string, unknown>;
}
function show(): Shown {
  const v = JSON.parse(bd('show', BEAD, '--json'));
  return Array.isArray(v) ? v[0] : v;
}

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

async function capture(name: string): Promise<string> {
  await sleep(1500);
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, 'base64'));
  return file;
}

/** Runs `expression` in the page; the notification buttons are in its DOM. */
async function inPage<T>(expression: string): Promise<T> {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
  return r.result.value as T;
}
/** The notification items about a dispatched session's ask whose message contains `about`. */
const ITEMS = (about: string) => `[...document.querySelectorAll('.notification-list-item')].filter(i => { const m = i.querySelector('.notification-list-item-message'); return m && m.textContent.startsWith('Dispatched session') && m.textContent.includes(${JSON.stringify(about)}); })`;
const buttons = (about: string) => inPage<string[]>(`${ITEMS(about)}.flatMap(i => [...i.querySelectorAll('.monaco-button')].map(b => b.textContent.trim()))`);
const clickExpr = (about: string, label: string) => `(() => { const b = ${ITEMS(about)}.flatMap(i => [...i.querySelectorAll('.monaco-button')]).find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (b) { b.click(); return true; } return false; })()`;

/** Waits for the notification about `about` to offer `label`, so a stale notification from an earlier ask cannot satisfy it. */
const waitForButton = (about: string, label: string) => until(`a notification button "${label}" for "${about}"`, async () => (await buttons(about)).includes(label));
async function click(about: string, label: string): Promise<void> {
  assert.ok(await inPage<boolean>(clickExpr(about, label)), `no notification button "${label}"`);
}
const notificationText = (about: string) => inPage<string>(`${ITEMS(about)}.map(i => i.querySelector('.notification-list-item-message').textContent.trim()).join(' | ')`);
const quickInputShown = (selector: string) => inPage<boolean>(`!!document.querySelector('.quick-input-widget:not([style*="display: none"]) ${selector}')`);

/**
 * Runs `expression` in the question form's document (bw-kahf). A webview is an out-of-process iframe with its own
 * DevTools target; its page sits in a nested `#active-frame`. Tries each webview target until one holds the form.
 */
async function inForm<T>(expression: string): Promise<T> {
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const wrapped = `(() => { const f = document.querySelector('iframe#active-frame'); const document_ = f ? f.contentDocument : document; if (!document_ || !document_.getElementById('form')) return { none: true }; return { value: (function (document) { return ${expression}; })(document_) }; })()`;
  for (const t of list.filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
    const ws = new WS(t.webSocketDebuggerUrl);
    // A closed tab's target can linger in the list with a dead socket: skip it rather than fail.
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
  throw new Error(`no question form among ${list.map((x) => `${x.type}:${x.url.slice(0, 40)}`).join(', ')}`);
}

/** The bead's labels and handoff, as bd holds them right now. */
function state(): string {
  const s = show();
  const meta = Object.entries(s.metadata ?? {}).filter(([k]) => /^(dispatch_|outcome$|summary$|question$|handoff$|tests_touched$|ac_evidence$)/.test(k));
  const labels = `Labels: ${(s.labels ?? []).map((l) => `\`${l}\``).join(', ') || '(none)'}`;
  const handoff = meta.length === 0 ? 'Handoff metadata: none yet.' : `Handoff metadata:\n\n${meta.map(([k, v]) => `- \`${k}\`: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n')}`;
  return `**Bead state (\`bd show ${BEAD}\`)**\n\n${labels}\n\n${handoff}`;
}

/** What the scripted session has printed so far (its terminal output, tee'd to a file by the session command). */
function transcript(): string {
  try {
    const text = fs.readFileSync(LOG, 'utf8').replace(/\0/g, '').replace(/^﻿/, '').trim();
    return text === '' ? '' : `\n\n**What the session has printed so far:**\n\n\`\`\`\n${text}\n\`\`\``;
  } catch {
    return '';
  }
}

async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body: `${body}\n\n${state()}${transcript()}` });
}

suite('Ask-live demo', function () {
  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-ask-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('0. sling the bead: its hidden session starts', async () => {
    await vscode.commands.executeCommand('beadweaver.launchBead', BEAD);
    await until('dispatch-running', () => (show().labels ?? []).includes('dispatch-running'));
  });

  test('1. an ask outside the allowlist: Allow once', async () => {
    await waitForButton('python greet.py', 'Allow once');
    await vscode.commands.executeCommand('beadweaver.needsYou.focus');
    const message = await notificationText('python greet.py');
    await step(
      'The session asks to run a command; the user allows it once',
      '01-ask-allow-once',
      `The hidden session wants to run a command that its launch rules neither allow nor deny. Nothing is refused: VS Code shows a notification, and the ask stands as an **Asking** entry under Needs You until it is answered.\n\nNotification: _${message}_`,
    );
    await click('python greet.py', 'Allow once');
  });

  test('2. a second ask: Allow for this session, then the same command is not asked', async () => {
    await waitForButton('python -m pip list', 'Allow for this session');
    await click('python -m pip list', 'Allow for this session');
    await until('the permission form', async () => (await inForm<number>(`document.querySelectorAll('input[data-prefix]').length`)) > 0);
    const prefix = await inForm<string>(`document.querySelector('input[data-prefix]').value`);
    const chosen = await inForm<string>(`document.querySelector('input[name=choice]:checked').value`);
    assert.strictEqual(chosen, 'Allow for this session');
    await step(
      'A second ask: Allow for this session, in the permission form',
      '02-allow-for-session-form',
      `"Allow for this session" opens an editor tab with the whole command, the three choices (this one already checked) and the session prefix to edit, prefilled from the command (here \`${prefix}\`) (bw-wubr). The user sends it as is. The session then runs the same command a second time **without asking**: the rule lives for the rest of the session only.`,
    );
    await inForm(`(() => { const b = document.querySelector('button[type=submit]'); setTimeout(() => b.click(), 50); return true; })()`);
  });

  test('3. the session asks two questions: answered together in one form (bw-kahf)', async () => {
    await waitForButton('asks:', 'Answer…');
    const message = await notificationText('asks:');
    await click('asks:', 'Answer…');
    await until('the question form', async () => (await inForm<number>(`document.querySelectorAll('fieldset[data-q]').length`)) === 2);
    const shown = await inForm<string>(`document.body.innerText`);
    for (const text of ['How should --shout write the greeting?', 'Which tests should cover --shout?', 'Adds one "!" at the end.', 'HELLO, WORLD!', 'Runs greet.py as a subprocess.']) {
      assert.ok(shown.includes(text), `the form does not show ${text}`);
    }
    await inForm(`(() => { document.querySelector('input[name=q0][value="Uppercase with an exclamation mark"]').click(); document.querySelector('input[name=q1][value="CLI test"]').click(); return true; })()`);
    await step(
      'The session asks two questions; the user answers both in one form',
      '03-question-form',
      `The session's \`AskUserQuestion\` arrives as a question, not a permission. "Answer…" opens an editor tab with **every question at once**: a radio group for the single-select, checkboxes for the multi-select, each option with its description and preview, and an *Other* field per question. The user has picked "Uppercase with an exclamation mark" and "CLI test".\n\nNotification: _${message}_`,
    );
    await inForm(`(() => { const b = document.querySelector('button[type=submit]'); setTimeout(() => b.click(), 50); return true; })()`);
    await until('the answer reaching the session', () => /the human answered: .*Uppercase with an exclamation mark.*CLI test/.test(fs.readFileSync(LOG, 'utf8').replace(/\0/g, '')));
  });

  test('4. a denied ask: the bead lands in needs-input naming the command', async () => {
    await waitForButton('pip install left-pad', 'Deny');
    await click('pip install left-pad', 'Deny');
    await until('dispatch-needs-input', () => (show().labels ?? []).includes('dispatch-needs-input'), 180_000);
    await vscode.commands.executeCommand('beadweaver.needsYou.focus');
    await step(
      'A denied ask: the bead lands in needs-input, naming the command',
      '04-denied-needs-input',
      'The user denied `pip install left-pad`. The denial tells the session not to retry it and to hand off `needs-input` naming it; the session ends, verify reads the handoff, and the bead moves to Needs You as `dispatch-needs-input`.',
    );
  });

  test('5. Input needed: the whole question in an editor tab with a multi-line answer (bw-wubr)', async () => {
    void vscode.commands.executeCommand('beadweaver.answerQuestion', BEAD);
    await until('the Input needed tab', async () => (await inForm<number>(`document.querySelectorAll('textarea#answer').length`)) === 1);
    const shown = await inForm<string>(`document.querySelector('.body').textContent`);
    assert.match(shown, /May the session run `pip install left-pad`\?/);
    await inForm(`(() => { const t = document.querySelector('textarea#answer'); t.value = 'Yes, install it.\\nPin it to the latest 1.x.'; return true; })()`);
    await step(
      'Input needed: the question in full, answered in an editor tab',
      '05-input-needed-form',
      "*Input needed…* opens an editor tab with the session's whole question (an input box prompt used to cut it at 600 characters) and a multi-line answer box (bw-wubr). Sending resumes the bead's own session. **Not shown here:** this demo's session is a script set through `beadweaver.lite.sessionCommand`, and a custom session command cannot be resumed, so the send ends in the launcher's refusal rather than a resumed session.",
    );
    // The click is deferred in the page: the tab closes on a valid send, and an evaluate still running in it would never return.
    await inForm(`(() => { const b = document.querySelector('button[type=submit]'); setTimeout(() => b.click(), 50); return true; })()`);
    await until('the tab to close', async () => {
      try {
        return (await inForm<number>(`document.querySelectorAll('textarea#answer').length`)) === 0;
      } catch {
        return true; // no form left in any webview
      }
    });
    // The send reached actions.answer: with a custom session command the launcher refuses to resume, and says so.
    await until('the resume refusal', () => inPage<boolean>(`[...document.querySelectorAll('.notification-list-item-message')].some((m) => m.textContent.includes('cannot be resumed'))`), 30_000);
  });

  suiteTeardown(() => {
    if (!OUT || steps.length === 0) {
      return;
    }
    const lines = [
      '# Demo: a dispatched session asks the human, live, in VS Code',
      '',
      '> **Only Claude Code is replaced by a script.** The session is `scripts/demo/fake-ask-session.js`, set through',
      '> `beadweaver.lite.sessionCommand` with the real `{permissions}` flags. It starts the real',
      '> `scripts/dispatch/permission-server.js` from the launcher-written `--mcp-config`, speaks MCP to it, and calls',
      '> `approve` as `claude -p --permission-prompt-tool mcp__bw__approve` does. It does not run the commands, it',
      '> honours the session rule itself (as Claude Code does: spike bw-pcvv E8), and the questions and commands are',
      '> fixed. The pipe, the broker, the notifications, the Needs You *Asking* group, the pickers, the answers and the',
      '> bd handoff are the real extension. A live Claude session has not been exercised by this demo.',
      '',
      `Generated by \`npm run demo:ask\` on ${new Date().toISOString().slice(0, 10)} from a freshly reset \`bw-demo\` (see [docs/testing.md](../../testing.md)), clicking the real notification buttons over the DevTools protocol.`,
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
