/**
 * The show-session demo (bw-eptd.2), driven inside the extension host by scripts/demo/run-show-session-demo.js,
 * which points `beadweaver.lite.sessionMode` at `terminal` and `beadweaver.lite.sessionCommand` at
 * scripts/demo/fake-terminal-session.js: a stand-in for the interactive `claude` process. Slings `demo-shout` and
 * shows that nothing appears: its `bead demo-shout` terminal exists, created with `hideFromUser`, but is not shown.
 * The bead runs to Ready to merge with its session still alive. Show session brings the terminal forward; Hide
 * session puts it away again, still running. The window is captured through its own DevTools protocol
 * (Page.captureScreenshot), for step screenshots and a continuous frame recording the runner turns into
 * recording.mp4. Writes docs/demos/bw-eptd.2/ (screenshots + walkthrough.md; the runner adds recording.mp4).
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { autoAcceptDispatchPolicy } from './promoDialogs';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const LOG = process.env.BW_TERMINAL_SESSION_LOG ?? path.join(require('os').tmpdir(), 'bw-terminal-session.log');
const BEAD = 'demo-shout';
const TERMINAL_NAME = `bead ${BEAD}`;

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];
/** Continuous frames for recording.mp4, captured while polling in `until()` and `hold()`; thinned if a run runs long. */
const frames: Buffer[] = [];
const FRAME_EVERY_MS = 500; // 2 fps, matching the other mp4 demos
const MAX_FRAMES = 400;
let lastFrameAt = 0;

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
}
function show(): Shown {
  const v = JSON.parse(bd('show', BEAD, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
const hasLabel = (label: string) => (show().labels ?? []).includes(label);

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

async function screenshotPng(): Promise<Buffer> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  return Buffer.from(data, 'base64');
}

/** Whether the workbench's terminal panel is on screen right now, read from the page itself (not from the API). */
async function terminalPanelVisible(): Promise<boolean> {
  const { result } = await cdp('Runtime.evaluate', {
    expression: `(() => { const el = document.querySelector('.terminal-outer-container, .integrated-terminal'); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`,
    returnByValue: true,
  });
  return result.value === true;
}

async function capture(name: string): Promise<string> {
  await sleep(1500);
  const buf = await screenshotPng();
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), buf);
  return file;
}

/** Grabs one recording frame, at most once per FRAME_EVERY_MS, thinning the buffer if a run runs long. */
async function maybeFrame(): Promise<void> {
  const now = Date.now();
  if (now - lastFrameAt < FRAME_EVERY_MS) {
    return;
  }
  lastFrameAt = now;
  try {
    frames.push(await screenshotPng());
  } catch {
    // a frame missed mid-transition is fine
  }
  if (frames.length > MAX_FRAMES) {
    for (let i = frames.length - 1; i > 0; i -= 2) {
      frames.splice(i, 1);
    }
  }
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
    await maybeFrame();
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Keep recording for `ms`, so the recording shows each state long enough to see. */
const hold = (ms: number) => until(`${ms} ms`, () => false, ms).catch(() => undefined);

const terminal = () => vscode.window.terminals.find((t) => t.name === TERMINAL_NAME);

const printed = (needle: string) => {
  try {
    return fs.readFileSync(LOG, 'utf8').includes(needle);
  } catch {
    return false;
  }
};

/** What the extension and the window say about the session right now, as evidence beside each screenshot. */
async function facts(): Promise<string> {
  const t = terminal();
  const s = show();
  const lines = [
    `- Bead labels: ${(s.labels ?? []).map((l) => `\`${l}\``).join(', ') || '(none)'}`,
    `- \`${TERMINAL_NAME}\` in \`vscode.window.terminals\`: ${t ? 'yes' : 'no'}`,
    `- created with \`hideFromUser\`: ${t ? String((t.creationOptions as vscode.TerminalOptions).hideFromUser === true) : 'n/a'}`,
    `- terminal panel visible in the window (read from the page's DOM): ${await terminalPanelVisible()}`,
  ];
  return `**What the window and the extension report at this moment**\n\n${lines.join('\n')}`;
}

async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body: `${body}\n\n${await facts()}` });
}

suite('Show session demo (bw-eptd.2)', function () {
  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-show-session-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    autoAcceptDispatchPolicy(); // the first-session disclosure is a modal, which a test host refuses (promoDialogs.ts)
    await ext.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closePanel');
  });

  test('0. sling the bead: it runs, and nothing appears', async () => {
    await vscode.commands.executeCommand('beadweaver.launchBead', BEAD);
    await until('dispatch-running', () => hasLabel('dispatch-running'));
    await until('the session terminal to exist', () => terminal() !== undefined, 15_000);
    await until('the session to start working', () => printed('standing in for an interactive claude'), 30_000);
    const t = terminal()!;
    assert.strictEqual((t.creationOptions as vscode.TerminalOptions).hideFromUser, true, 'created hidden');
    assert.strictEqual(await terminalPanelVisible(), false, 'no terminal panel on screen');
    await hold(3000);
    await step(
      'Sling the bead: it runs, and nothing appears',
      '01-running-hidden',
      `Slinging \`${BEAD}\` starts its session in a terminal named \`${TERMINAL_NAME}\`, created with \`hideFromUser\` (bw-eptd.2). The session is running -- it has already printed its first lines to its log -- but no terminal panel opened and nothing took focus.`,
    );
  });

  test('1. it reaches Ready to merge with its session still alive, still out of sight', async () => {
    await until('dispatch-needs-merge', () => hasLabel('dispatch-needs-merge'));
    assert.ok(terminal(), 'the session terminal is still there after the handoff: no /exit');
    assert.strictEqual(await terminalPanelVisible(), false, 'and still not on screen');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await hold(3000);
    await step(
      'Ready to merge, session still alive and hidden',
      '02-ready-to-merge-hidden',
      'The session wrote its `done` handoff; verify reran the tests and the bead is **Ready to merge**. The session was not sent `/exit` (bw-eptd.2): it stays alive, at its prompt, so a failed check, a Send back or a conflict can go into the same session. It is still out of sight.',
    );
  });

  test('2. Show session brings its terminal forward', async () => {
    await vscode.commands.executeCommand('beadweaver.showSessionBead', BEAD);
    await until('the terminal panel to appear', () => terminalPanelVisible(), 15_000);
    assert.strictEqual(vscode.window.activeTerminal?.name, TERMINAL_NAME);
    await hold(4000);
    await step(
      'Show session',
      '03-shown',
      `**Show session** (the bead's right-click menu, the command palette, or the button on a "is waiting on you" notification) reveals the live \`${TERMINAL_NAME}\` terminal: the same session, with everything it printed while hidden.`,
    );
  });

  test('3. Hide session puts it away again; it keeps running', async () => {
    await vscode.commands.executeCommand('beadweaver.hideSessionBead', BEAD);
    await until('the terminal panel to go', async () => !(await terminalPanelVisible()), 15_000);
    assert.ok(terminal(), 'still in the terminal list: hidden, not closed');
    await hold(3000);
    await step(
      'Hide session',
      '04-hidden-again',
      `**Hide session** hides the terminal panel again. The session is not closed: \`${TERMINAL_NAME}\` is still in the terminal list and its process is still running. It closes when the bead is merged or set aside.`,
    );
  });

  suiteTeardown(() => {
    if (!OUT) {
      return;
    }
    if (frames.length > 0) {
      const dir = path.join(OUT, 'frames');
      fs.mkdirSync(dir, { recursive: true });
      frames.forEach((f, i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(5, '0')}.png`), f));
    }
    if (steps.length === 0) {
      return;
    }
    const lines = [
      '# Demo: a bead runs out of sight until you ask to see it (bw-eptd.2)',
      '',
      '> **Only Claude Code is replaced by a script.** The session is `scripts/demo/fake-terminal-session.js`, set through',
      '> `beadweaver.lite.sessionCommand` with the real `{permissions}` flags. The hidden terminal, the launcher, Show session,',
      '> Hide session, verify, the Needs You views and the bd store are the real extension. A live Claude Code session was',
      '> not exercised by this demo, and neither was the "is waiting on you" notification (it needs a real `claude` reporting',
      '> `status: waiting`; it is covered by unit tests only).',
      '',
      `Generated by \`npm run demo:show-session\` on ${new Date().toISOString().slice(0, 10)} from a freshly seeded, isolated \`bw-demo\` (see [docs/testing.md](../../testing.md)). Recording: [recording.mp4](recording.mp4).`,
      '',
      '**For the reviewer ([review] criterion 5):** judge that nothing appears until asked -- no terminal in screenshots 1 and 2, the',
      'terminal in 3 after Show session, and gone again in 4 after Hide session.',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
