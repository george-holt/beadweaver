/**
 * The unattended-verification demo (bw-phxb.5), driven inside the extension host by scripts/demo/run-unattended-demo.js.
 * It slings three beads of bw-demo at once with REAL Claude Code sessions (no scripted stand-in): `demo-shout` and
 * `demo-bye` (ordinary criteria) and `demo-ui`, whose criterion needs a UI test the session must run itself. The
 * user's only part is the first ask: this script clicks "Allow for this session" on the notification, as a user
 * would, and on any later ask (counted, so a second ask for a command shape shows up in the numbers). It then waits
 * for all three to reach dispatch-needs-merge, records the window as frames (the runner builds recording.mp4 from
 * them with ffmpeg, falling back to a GIF when ffmpeg is unavailable), and writes
 * docs/demos/unattended-verification/walkthrough.md with counts taken from bd and the notifications seen.
 */

import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const UI_COMMAND = process.env.BW_DEMO_UI_COMMAND ?? 'npm run test:ui';
const BEADS = ['demo-shout', 'demo-bye', 'demo-ui'];
const FRAME_EVERY_MS = 1000;
const MAX_FRAMES = 150;

interface Step {
  title: string;
  shot: string;
  body: string;
}
interface Notice {
  text: string;
  buttons: string[];
}
interface AskSeen {
  bead: string;
  kind: 'permission' | 'question';
  tool: string;
  subject: string;
  shape: string;
  clicked: string;
  at: string;
}
const steps: Step[] = [];
const frames: Buffer[] = [];
const asks: AskSeen[] = [];
const failures: string[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Progress lines, appended as they happen so a hung or failed run can be read afterwards (run.log is deleted by the runner on success). */
function log(line: string): void {
  try {
    fs.appendFileSync(path.join(OUT, 'run.log'), `${new Date().toISOString()} ${line}
`);
  } catch {
    // the output directory is not there yet
  }
}

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node. Async with a timeout: a blocked bd must not freeze the extension host that the sessions' asks go through. */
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
  status: string;
  labels?: string[];
  metadata?: Record<string, unknown>;
}
async function show(id: string): Promise<Shown> {
  const v = JSON.parse(await bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
const labels = async (id: string) => (await show(id)).labels ?? [];
const meta = async (id: string, key: string): Promise<string> => {
  const v = (await show(id)).metadata?.[key];
  return v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
};
const everyBead = async (pred: (l: string[]) => boolean): Promise<boolean> => {
  for (const id of BEADS) {
    if (!pred(await labels(id))) {
      return false;
    }
  }
  return true;
};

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
async function capture(name: string): Promise<string> {
  await sleep(1500);
  const file = `screenshots/${name}.png`;
  const shot = await png();
  fs.writeFileSync(path.join(OUT, file), shot);
  frames.push(shot);
  return file;
}
async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body });
}

async function inPage<T>(expression: string): Promise<T> {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
  return r.result.value as T;
}
/** Every dispatched-session notification that still offers buttons. */
const NOTIFICATIONS = `[...document.querySelectorAll('.notification-list-item')].map(i => { const m = i.querySelector('.notification-list-item-message'); return { text: m ? m.textContent.trim() : '', buttons: [...i.querySelectorAll('.monaco-button')].map(b => b.textContent.trim()) }; }).filter(n => n.text.startsWith('Dispatched session') && n.buttons.length > 0)`;
const clickExpr = (text: string, label: string) =>
  `(() => { for (const i of document.querySelectorAll('.notification-list-item')) { const m = i.querySelector('.notification-list-item-message'); if (m && m.textContent.trim() === ${JSON.stringify(text)}) { const b = [...i.querySelectorAll('.monaco-button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (b) { b.click(); return true; } } } return false; })()`;
const quickInputShown = (selector: string) => inPage<boolean>(`!!document.querySelector('.quick-input-widget:not([style*="display: none"]) ${selector}')`);

async function until(what: string, pred: () => boolean | Promise<boolean>, ms: number): Promise<void> {
  log(`waiting for ${what}`);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch (err) {
      log(`  (retrying ${what}: ${err})`);
    }
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Answers one ask the way the user would: Allow for this session where offered (accepting the prefilled prefix), else Allow once; a question is denied and counted. */
async function answer(n: Notice): Promise<void> {
  const m = /^Dispatched session \(([^)]+)\) (?:wants to run (\S+): ([\s\S]*?)(?: "Allow for this session" lets it run[\s\S]*)?|asks: ([\s\S]*))$/.exec(n.text);
  const bead = m?.[1] ?? '?';
  const isQuestion = m?.[4] !== undefined;
  const tool = m?.[2] ?? 'AskUserQuestion';
  const subject = (m?.[3] ?? m?.[4] ?? n.text).trim();
  const entry: AskSeen = { bead, kind: isQuestion ? 'question' : 'permission', tool, subject, shape: tool, clicked: '', at: new Date().toISOString() };
  if (isQuestion) {
    // a session that asks the human a question has not validated by itself: record it and refuse, so the bead fails the check visibly
    entry.clicked = 'Deny';
    asks.push(entry);
    await step(`A question reaches the user (${bead}) — this should not happen`, `ask-question-${asks.length}`, `The session asked: _${subject}_. Denied; the bead will hand off needs-input and this demo fails.`);
    await inPage<boolean>(clickExpr(n.text, 'Deny'));
    return;
  }
  const label = n.buttons.includes('Allow for this session') ? 'Allow for this session' : 'Allow once';
  entry.clicked = label;
  if (label === 'Allow for this session') {
    assert.ok(await inPage<boolean>(clickExpr(n.text, label)), `no notification button "${label}"`);
    await until('the prefix box', () => quickInputShown('input'), 15_000);
    const prefix = await inPage<string>(`document.querySelector('.quick-input-widget input').value`);
    entry.shape = `${tool} ${prefix}`;
    asks.push(entry);
    if (asks.length === 1) {
      await step(
        `The first ask (${bead}): Allow for this session`,
        '02-allow-for-session-prefix',
        `A dispatched session wants to run \`${subject}\`, which its launch rules neither allow nor deny. The user chose **Allow for this session**; the box asks which commands the rule should cover and the prefilled prefix is \`${prefix}\`. Accepting it is the user's whole part in this demo.`,
      );
    }
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
  } else {
    asks.push(entry);
    assert.ok(await inPage<boolean>(clickExpr(n.text, label)), `no notification button "${label}"`);
  }
}

suite('Unattended-verification demo', function () {
  this.bail(true); // a failed sling or wait leaves nothing for the later tests to check
  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-unattended-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    const sessionCommand = vscode.workspace.getConfiguration('beadweaver.lite').get<string>('sessionCommand', '');
    assert.strictEqual(sessionCommand, '', `beadweaver.lite.sessionCommand is set (${sessionCommand}): these must be real Claude sessions`);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('0. three ready beads, then sling all three at once', async () => {
    await step('Three ready beads in bw-demo', '01-before-sling', `bw-demo was reset to its seed and given a third bead, \`demo-ui\`, whose second criterion is \`${UI_COMMAND}\` (a UI test the session has to run itself). Nothing is running.`);
    log('launching three beads');
    await Promise.all(BEADS.map((id) => vscode.commands.executeCommand('beadweaver.launchBead', id)));
    log('launch commands returned');
    await sleep(2000);
    log(`notifications after the launch: ${JSON.stringify(await inPage<string[]>(`[...document.querySelectorAll('.notification-list-item')].map(i => i.textContent.trim().slice(0, 400))`))}`);
    await until('three running beads', () => everyBead((l) => l.includes('dispatch-running')), 60_000);
    await vscode.commands.executeCommand('beadweaver.sessions.focus');
    await step('All three slung at once', '03-three-running', 'Three hidden Claude Code sessions, one worktree and branch each, started together from three launch commands.');
  });

  test('1. the user answers asks until all three are Ready to merge', async function () {
    this.timeout(40 * 60_000);
    let lastFrame = 0;
    const reported = new Set<string>();
    const deadline = Date.now() + 35 * 60_000;
    while (Date.now() < deadline) {
      if (Date.now() - lastFrame >= FRAME_EVERY_MS) {
        lastFrame = Date.now();
        frames.push(await png());
        if (frames.length > MAX_FRAMES) {
          for (let i = frames.length - 1; i > 0; i -= 2) {
            frames.splice(i, 1);
          }
        }
      }
      let ns: Notice[] = [];
      try {
        ns = await inPage<Notice[]>(NOTIFICATIONS);
      } catch {
        // window busy
      }
      for (const n of ns) {
        await answer(n);
      }
      for (const id of BEADS) {
        if (!reported.has(id) && (await labels(id)).includes('dispatch-needs-merge')) {
          reported.add(id);
          await vscode.commands.executeCommand('beadweaver.needsYou.focus');
          await step(`${id} is Ready to merge`, `04-${id}-ready-to-merge`, `${id} reached \`dispatch-needs-merge\`: the session handed off and verify passed. Ready to merge: ${reported.size} of 3.`);
        }
      }
      const settled = await everyBead((l) => l.includes('dispatch-needs-merge') || l.includes('dispatch-needs-input') || l.includes('dispatch-failed'));
      if (settled) {
        break;
      }
      await sleep(1000);
    }
    await vscode.commands.executeCommand('beadweaver.needsYou.focus');
    await step('End state', '05-end-state', 'Where the three beads ended.');
  });

  test('2. the criteria hold', async () => {
    for (const id of BEADS) {
      const l = await labels(id);
      if (!l.includes('dispatch-needs-merge')) {
        failures.push(`${id} is not dispatch-needs-merge (labels: ${l.join(', ') || 'none'})`);
      }
      const outcome = await meta(id, 'outcome');
      const question = await meta(id, 'question');
      if (/needs-input|blocked/.test(outcome)) {
        failures.push(`${id} handed off ${outcome}${question ? `: ${question.slice(0, 200)}` : ''}`);
      }
    }
    const evidence = await meta('demo-ui', 'ac_evidence');
    if (!(evidence.includes(UI_COMMAND) && /exit(?:ed|\s*code)?[^0-9\n]{0,15}0\b/i.test(evidence))) {
      failures.push(`demo-ui ac_evidence carries no \`${UI_COMMAND}\` with exit code 0: ${evidence.slice(0, 300)}`);
    }
    const perSession = new Map<string, number>();
    for (const a of asks) {
      const k = `${a.bead} | ${a.shape}`;
      perSession.set(k, (perSession.get(k) ?? 0) + 1);
    }
    for (const [k, n] of perSession) {
      if (n > 1) {
        failures.push(`asked ${n} times for one command shape in one session: ${k}`);
      }
    }
    if (asks.some((a) => a.kind === 'question')) {
      failures.push('a session asked the user a question');
    }
    assert.deepStrictEqual(failures, [], failures.join('\n'));
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
        log(`notifications at failure: ${JSON.stringify(await inPage<string[]>(`[...document.querySelectorAll('.notification-list-item')].map(i => i.textContent.trim().slice(0, 300))`))}`);
      } catch (err) {
        log(`could not capture the failure state: ${err}`);
      }
      const message = `${this.currentTest.title}: ${String(this.currentTest.err?.message ?? '').slice(0, 600)}`;
      log(`FAILED ${message}`);
      if (!failures.some((f) => message.includes(f))) {
        failures.push(message);
      }
    }
  });

  suiteTeardown(async () => {
    if (!OUT) {
      return;
    }
    const final = new Map<string, { shown?: Shown; outcome: string; evidence: string }>();
    for (const id of BEADS) {
      try {
        final.set(id, { shown: await show(id), outcome: await meta(id, 'outcome'), evidence: await meta(id, 'ac_evidence') });
      } catch (err) {
        log(`could not read ${id} at the end: ${err}`);
        final.set(id, { outcome: '', evidence: '' });
      }
    }
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    frames.forEach((f, i) => fs.writeFileSync(path.join(OUT, 'frames', `${String(i).padStart(4, '0')}.png`), f));
    const shapes = new Map<string, Map<string, number>>();
    for (const a of asks) {
      const byBead = shapes.get(a.shape) ?? new Map<string, number>();
      byBead.set(a.bead, (byBead.get(a.bead) ?? 0) + 1);
      shapes.set(a.shape, byBead);
    }
    const rows = BEADS.map((id) => {
      const f = final.get(id);
      return `| \`${id}\` | ${(f?.shown?.labels ?? []).filter((l) => l.startsWith('dispatch-')).join(', ') || '—'} | ${f?.outcome || '—'} | ${asks.filter((a) => a.bead === id).length} |`;
    });
    const lines = [
      '# Demo: three beads slung at once, none needs the human to validate',
      '',
      '> **Real Claude Code sessions.** Nothing is scripted but the user: `sessionCommand` is unset, so each bead ran',
      "> `claude \"/bw-dispatch <id>\"` with the launcher's real flags, in the extension built from this checkout. The",
      '> numbers below are generated by the demo script from bd and from the notifications it saw; the clicks are made',
      '> over the DevTools protocol on the real notification buttons, as the user would make them.',
      '',
      `Generated by \`npm run demo:unattended\` on ${new Date().toISOString().slice(0, 10)} from a freshly reset \`bw-demo\`. Recording: __RECORDING_LINK__ (one frame per ${FRAME_EVERY_MS / 1000} s of real time, thinned if the run was long, played faster).`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings. A recording with captions carries them as a subtitle track in the file (what to validate at each step) and as a sidecar `recording.srt` next to it, which VLC loads on its own, so they show from the start: switch them off and on with **Subtitle > Sub Track** (*Disable*, then a track) or press **V** to cycle the subtitle tracks. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '',
      '## Result',
      '',
      failures.length === 0 ? '**PASS** — all checks held.' : `**FAIL**\n\n${failures.map((f) => `- ${f}`).join('\n')}`,
      '',
      '| Bead | dispatch labels | handoff outcome | asks that reached the user |',
      '|---|---|---|---|',
      ...rows,
      '',
      `**Human actions:** ${asks.length}, each a click on a notification button (listed below). Questions put to the user: ${asks.filter((a) => a.kind === 'question').length}.`,
      '',
      '**Asking entries per command shape** (the part a session grant covers; counted per bead, since a grant belongs to one session):',
      '',
      shapes.size === 0
        ? '_No ask reached the user._'
        : ['| Command shape | asks per bead | total |', '|---|---|---|', ...[...shapes].map(([s, byBead]) => `| \`${s}\` | ${[...byBead].map(([b, n]) => `${b}: ${n}`).join(', ')} | ${[...byBead.values()].reduce((a, b) => a + b, 0)} |`)].join('\n'),
      '',
      '**Every ask, in order:**',
      '',
      ...(asks.length === 0 ? ['_none_'] : asks.map((a, i) => `${i + 1}. ${a.at} — \`${a.bead}\` ${a.tool}: \`${a.subject.replace(/`/g, "'").slice(0, 120)}\` → **${a.clicked}**`)),
      '',
      `**\`demo-ui\` \`ac_evidence\`** (the criterion needing \`${UI_COMMAND}\`):`,
      '',
      '```json',
      final.get('demo-ui')?.evidence ?? '',
      '```',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
