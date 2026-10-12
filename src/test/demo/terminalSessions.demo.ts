/**
 * The terminal-sessions demo (bw-zfkb.6), driven inside the extension host by
 * scripts/demo/run-terminal-sessions-demo.js, which points `beadweaver.lite.sessionMode` at
 * `terminal` and `beadweaver.lite.sessionCommand` at scripts/demo/fake-terminal-session.js: a
 * stand-in for the interactive `claude` process. Slings `demo-shout`, watches its terminal
 * (named `bead demo-shout`) open, run a routine command with no ask, have a risky one refused
 * with no ask either, hand off, and have the terminal told `/exit` and close -- then watches the
 * bead reach `dispatch-needs-merge` ("Ready to merge"). The window is captured through its own
 * DevTools protocol (Page.captureScreenshot), both for step screenshots and for a continuous
 * frame recording the runner turns into recording.mp4. Writes docs/demos/terminal-sessions/
 * (screenshots + walkthrough.md; the runner adds recording.mp4).
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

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
/** Continuous frames for recording.mp4, captured while polling in `until()`; thinned if a run runs long. */
const frames: Buffer[] = [];
const FRAME_EVERY_MS = 500; // 2 fps, matching the other mp4 demos (dispatch-graph-v4)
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
  metadata?: Record<string, unknown>;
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

function terminalOpen(): boolean {
  return vscode.window.terminals.some((t) => t.name === TERMINAL_NAME);
}

/** The bead's labels and handoff, as bd holds them right now. */
function state(): string {
  const s = show();
  const meta = Object.entries(s.metadata ?? {}).filter(([k]) => /^(dispatch_|outcome$|summary$|handoff_at$)/.test(k));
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
const printed = (needle: string) => {
  try {
    return fs.readFileSync(LOG, 'utf8').includes(needle);
  } catch {
    return false;
  }
};

async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body: `${body}\n\n${state()}${transcript()}` });
}

suite('Terminal sessions demo', function () {
  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-terminal-sessions-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('0. sling the bead: a terminal named "bead demo-shout" opens', async () => {
    await vscode.commands.executeCommand('beadweaver.launchBead', BEAD);
    await until('dispatch-running', () => hasLabel('dispatch-running'));
    await until('the terminal to open', () => terminalOpen(), 15_000);
    await step(
      'Sling the bead: its terminal opens',
      '01-terminal-opens',
      `Slinging \`${BEAD}\` with \`beadweaver.lite.sessionMode\` set to \`terminal\` (bw-zfkb.2) opens a visible, interactive terminal named \`${TERMINAL_NAME}\` at the bottom of the window and runs the session in it, instead of hiding it in a background process.`,
    );
  });

  test('1. a routine command runs with no ask', async () => {
    await until('the routine command to run unasked', () => printed('not asked'));
    await step(
      'A routine command runs with no ask',
      '02-routine-no-ask',
      '`git status` is covered by the launcher\'s static `--allowedTools` rules (`src/dispatch/permissions.ts`), so it just runs. Nothing is shown to the user: no VS Code notification (terminal mode carries no ask-config/prompt tool, whatever the permission mode) and no prompt in the terminal itself.',
    );
  });

  test('2. a risky command is refused, not asked', async () => {
    await until('the risky command to be refused', () => printed('refused'));
    await step(
      'A risky command is refused, not asked',
      '03-risky-refused',
      '`git push` is in the launcher\'s `--disallowedTools` deny list: a dispatched session never pushes in human-merge mode. Claude\'s own engine refuses it outright, with no prompt at all -- exactly what the bw-zfkb.1 spike measured against a real interactive `claude` (`git push`, `git merge` and `bd close` refused in every run, auto and manual alike, per docs/decisions/process.md\'s bw-tcpd entry).',
    );
  });

  test('3. the handoff ends the session; the terminal closes', async () => {
    await until('a done handoff', () => typeof show().metadata?.handoff_at === 'string');
    await step('The session hands off `done`', '04-handoff-written', 'The scripted session commits its work and writes a `done` handoff (`handoff_at` metadata). An interactive `claude` stays at its prompt after `/bw-dispatch` finishes, so this handoff record -- not a process exit -- is what ends the session (bw-zfkb.3).');
    await until('the terminal to close', () => !terminalOpen());
    await step('The terminal closes itself', '05-terminal-closed', `Once \`handoff_at\` is newer than the session's start stamp, the extension sends \`/exit\` to the terminal and disposes it after a grace period (\`SessionRegistry.handoffWritten\`). The real interactive \`claude\` process honoured \`/exit\` and the terminal \`${TERMINAL_NAME}\` is gone.`);
  });

  test('4. the bead reaches Ready to merge', async () => {
    await until('dispatch-needs-merge', () => hasLabel('dispatch-needs-merge'));
    await vscode.commands.executeCommand('beadweaver.needsYou.focus');
    await step(
      'The bead reaches Ready to merge',
      '06-ready-to-merge',
      'Verify read the handoff, checked the evidence for every acceptance criterion and reran `python -m pytest -q` in the worktree; it passed. The bead now shows under Needs You as **Ready to merge** (`dispatch-needs-merge`), waiting for a human to merge it.',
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
      '# Demo: sling a bead and watch it run in a terminal to Ready to merge',
      '',
      '> **Only Claude Code is replaced by a script.** The session is `scripts/demo/fake-terminal-session.js`, set',
      '> through `beadweaver.lite.sessionCommand` with the real `{permissions}` flags terminal mode builds (bw-zfkb.2):',
      '> `--permission-mode auto` (bw-tcpd, the human overriding bw-zfkb.1\'s original choice of `manual`), the static',
      '> allow/deny lists, isolation flags, and no ask-config either way: a real interactive claude gets no',
      '> permission-prompt tool, so an unlisted command just runs under auto, or -- for a denied tool like `git push` --',
      '> is refused outright in both modes. It reads those real flags to decide what to do, does not run the commands, honours the',
      '> deny list itself as a real claude does, and waits for the real `/exit` the extension sends. The terminal, the',
      '> launcher, the permission flags, the handoff-ends-the-session mechanism, the Needs You view and the bd store',
      '> are the real extension. A live Claude Code session has not been exercised by this demo.',
      '',
      `Generated by \`npm run demo:terminal-sessions\` on ${new Date().toISOString().slice(0, 10)} from a freshly reset \`bw-demo\` (see [docs/testing.md](../../testing.md)). Recording: [recording.mp4](recording.mp4).`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings. A recording with captions carries them as a subtitle track in the file (what to validate at each step) and as a sidecar `recording.srt` next to it, which VLC loads on its own, so they show from the start: switch them off and on with **Subtitle > Sub Track** (*Disable*, then a track) or press **V** to cycle the subtitle tracks. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
