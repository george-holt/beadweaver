/**
 * The "Beads issues managed from VS Code" demo (bw-1vx.7), driven inside the extension host by
 * scripts/demo/run-beads-ui-demo.js. Nothing is scripted but the keystrokes: a user browses the Issues view, looks at the
 * ready work, opens an issue's details, then creates, re-prioritises, starts and closes an issue through the real
 * commands and QuickPicks, with no `bd` on the command line. The window is captured over the DevTools protocol the
 * runner opened; every write is read back with `bd show`. Writes docs/demos/beads-ui/ (screenshots, walkthrough.md, and
 * the frames the runner turns into recording.mp4).
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const FRAME_EVERY_MS = 500;
const NEW_TITLE = 'Add a --quiet flag to greet';
const NEW_DESCRIPTION = 'Suppress the greeting when --quiet is given.';
const CLOSE_REASON = 'Shipped in the demo; verified by hand.';
const EPIC_ID = 'demo-greet';
const EPIC_TITLE = 'Better greetings';

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];
const checks: string[] = [];
let frameNo = 0;
let recording = false;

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
  id: string;
  title: string;
  status: string;
  priority: number;
  issue_type?: string;
  description?: string;
  close_reason?: string;
}
function show(id: string): Shown {
  const v = JSON.parse(bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
function findByTitle(title: string): Shown | undefined {
  const all = JSON.parse(bd('list', '--all', '--json', '--limit', '0')) as Shown[];
  return all.find((i) => i.title === title);
}

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // bd briefly locked, or the window busy: try again
    }
    await sleep(300);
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
  await sleep(1200);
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
const WIDGET = `.quick-input-widget:not([style*="display: none"])`;
const quickInputShown = (selector: string) => inPage<boolean>(`!!document.querySelector('${WIDGET} ${selector}')`);
const quickInputText = (selector: string, attr?: string) =>
  inPage<string>(`(() => { const e = document.querySelector('${WIDGET} ${selector}'); return e ? ${attr ? `e.getAttribute('${attr}')` : 'e.textContent'} ?? '' : ''; })()`);

/** Types into the focused quick input the way a keyboard would, a few characters at a time. */
async function type(text: string): Promise<void> {
  for (let i = 0; i < text.length; i += 3) {
    await cdp('Input.insertText', { text: text.slice(i, i + 3) });
    await sleep(60);
  }
}
/** Expands the sidebar section called `name` and collapses the others, so the shot shows it with room to read. */
async function showOnly(name: string): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll');
  for (let pass = 0; pass < 2; pass++) {
    await inPage<number>(`(() => { let n = 0; for (const h of document.querySelectorAll('.pane-header')) { const t = h.textContent.trim(); const open = h.getAttribute('aria-expanded') === 'true'; if ((t === ${JSON.stringify(name)}) !== open) { h.click(); n++; } } return n; })()`);
    await sleep(600);
  }
}
const accept = () => vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');

suite('Beads issues from VS Code demo', function () {
  let created: Shown;
  const running: Thenable<unknown>[] = [];

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-beads-ui-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    recording = true;
    void recordFrames();
    await sleep(2000);
  });

  test('1. browse the issues', async () => {
    await vscode.commands.executeCommand('beadweaver.issues.focus');
    await showOnly('Issues');
    await sleep(2000);
    await step('Browse the issues', '01-issues-tree', "The Beadweaver sidebar lists every issue in the workspace's Beads store, read with `bd ... --json`. Nothing was typed in a terminal.");
  });

  test('2. see what is ready to work on', async () => {
    await vscode.commands.executeCommand('beadweaver.queue.focus');
    await showOnly('Queue');
    await sleep(2000);
    await step(
      'See the ready work',
      '02-ready-queue',
      'The Queue view is the ready work: eligible issues with nothing blocking them, in rank order (priority first). `demo-readme` has no acceptance criteria, so it is not queued; Needs You flags it instead.',
    );
  });

  test('3. the issues list in an editor tab', async () => {
    await vscode.commands.executeCommand('beadweaver.openIssuesList');
    await sleep(3000);
    await step('The issues list', '03-issues-list', '"Beadweaver: Open Issues List" opens the issues as a table in an editor tab: status dot, priority, type, age, a search box and an Active filter (closed issues are hidden until their status is ticked).');
  });

  test("4. open an issue's details", async () => {
    await vscode.commands.executeCommand('beadweaver.openBead', 'demo-shout');
    await sleep(3000);
    await step('Open an issue', '04-issue-details', '"Beadweaver: Open Bead" (or clicking an issue in the tree) opens its detail panel: status, priority, type, description, acceptance criteria, and the handoff and verify results once a session has produced them.');
  });

  test('5. create an issue', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.issues.focus');
    await showOnly('Issues');
    running.push(vscode.commands.executeCommand('beadweaver.createIssue'));
    await until('the title prompt', () => quickInputShown('input'));
    await type(NEW_TITLE);
    await step('Create an issue: the title', '05a-create-title', '"Beadweaver: Create Issue…" asks for a title, a type, a priority and an optional description, one prompt at a time.');
    await accept();
    await until('the type picker', async () => (await quickInputText('input', 'placeholder')) === 'Issue type');
    await sleep(800);
    await accept(); // task, the first type
    await until('the priority picker', async () => (await quickInputText('input', 'placeholder')) === 'Priority');
    await sleep(800);
    await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');
    await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext'); // P2
    await step('Create an issue: the priority', '05b-create-priority', 'Type is `task` (the first choice); the user is choosing P2.');
    await accept();
    await until('the description prompt', async () => (await quickInputText('.quick-input-message')).startsWith('Description'));
    await type(NEW_DESCRIPTION);
    await accept();
    await until('the new issue in bd', () => findByTitle(NEW_TITLE) !== undefined);
    created = findByTitle(NEW_TITLE)!;
    await sleep(2500);
    await step('The new issue appears', '05c-created', `The issue was created as \`${created.id}\` and the Issues tree redrew without a manual refresh.`);
    const s = show(created.id);
    assert.strictEqual(s.status, 'open');
    assert.strictEqual(s.priority, 2);
    checks.push(`created: \`bd show ${s.id}\` → title "${s.title}", status ${s.status}, priority P${s.priority}, type ${s.issue_type}`);
  });

  test('6. start it and raise its priority', async () => {
    running.push(vscode.commands.executeCommand('beadweaver.setIssueStatus', created.id));
    await until('the status picker', () => quickInputShown('.monaco-list-row'));
    await type('in_progress');
    await sleep(800);
    await step('Update the status', '06a-set-status', `"Set Issue Status…" on \`${created.id}\` (right-click it in the tree, or run it from the palette).`);
    await accept();
    await until('status in_progress', () => show(created.id).status === 'in_progress');

    running.push(vscode.commands.executeCommand('beadweaver.setIssuePriority', created.id));
    await until('the priority picker', () => quickInputShown('.monaco-list-row'));
    await type('P1');
    await sleep(800);
    await accept();
    await until('priority P1', () => show(created.id).priority === 1);
    await sleep(2500);
    await step('Updated', '06b-updated', `\`${created.id}\` is now in progress at P1, read back from bd.`);
    const s = show(created.id);
    assert.strictEqual(s.status, 'in_progress');
    assert.strictEqual(s.priority, 1);
    checks.push(`updated: \`bd show ${s.id}\` → status ${s.status}, priority P${s.priority}`);
  });

  test('7. close it with a reason', async () => {
    running.push(vscode.commands.executeCommand('beadweaver.closeIssue', created.id));
    await until('the close-reason prompt', () => quickInputShown('input'));
    await type(CLOSE_REASON);
    await step('Close the issue', '07a-close', '"Close Issue…" takes an optional reason. It travels on stdin, never the command line, so quotes and `&` survive.');
    await accept();
    await until('status closed', () => show(created.id).status === 'closed');
    await sleep(2500);
    await step('Closed', '07b-closed', `\`${created.id}\` moves out of the open group into a collapsed "closed" group.`);
    const s = show(created.id);
    assert.strictEqual(s.status, 'closed');
    assert.strictEqual(s.close_reason, CLOSE_REASON);
    checks.push(`closed: \`bd show ${s.id}\` → status ${s.status}, close_reason "${s.close_reason}"`);
    await Promise.all(running);
  });

  test('8. find an epic with Show Bead… (bw-etzv)', async () => {
    // The basic seed has no epic: add one with a child, so the picker has an epic to offer beside the work beads.
    bd('create', '--id', EPIC_ID, '--title', EPIC_TITLE, '--description', 'Everything greet.py says.', '-t', 'epic', '-p', '1', '--acceptance', 'Every greeting is covered', '--silent');
    bd('update', 'demo-shout', '--parent', EPIC_ID);
    await vscode.commands.executeCommand('beadweaver.refreshDispatch');
    await vscode.commands.executeCommand('beadweaver.dispatchStrip.focus');
    await sleep(2500);
    running.push(vscode.commands.executeCommand('beadweaver.showBead'));
    await until('the picker lists the epic', async () => (await quickInputText('.quick-input-list')).includes(EPIC_ID));
    await sleep(800);
    await step(
      'Find an epic',
      '08-show-bead-epic',
      `The Dispatch sidebar's search button ("Show Bead…") now offers open epics beside the work beads. \`${EPIC_ID}\` reads "Epic · P1 · …" in words, with a layers icon as a second cue; picking it focuses the graph on it and reveals it in the Epics tree, like Focus Epic.`,
    );
    const listed = await quickInputText('.quick-input-list');
    assert.ok(listed.includes(EPIC_ID) && listed.includes('Epic'), `the epic is listed and labelled: ${listed}`);
    checks.push(`Show Bead… listed \`${EPIC_ID}\` labelled "Epic" alongside the work beads`);
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    await Promise.all(running);
  });

  suiteTeardown(() => {
    recording = false;
    if (!OUT || steps.length === 0) {
      return;
    }
    const lines = [
      '# Demo: Beads issues managed from VS Code',
      '',
      '> **Nothing is scripted but the keystrokes.** The real extension, the real `bd` and a real VS Code window, driven',
      '> through the same commands and QuickPicks a user would use. No Claude session is involved. The workspace is the',
      '> disposable `bw-demo` ([docs/testing.md](../../testing.md)).',
      '',
      `Generated by \`npm run demo:beads-ui\` on ${new Date().toISOString().slice(0, 10)} from a freshly reset \`bw-demo\`. Recording: [recording.mp4](recording.mp4).`,
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings. A recording with captions carries them as a subtitle track in the file (what to validate at each step) and as a sidecar `recording.srt` next to it, which VLC loads on its own, so they show from the start: switch them off and on with **Subtitle > Sub Track** (*Disable*, then a track) or press **V** to cycle the subtitle tracks. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    lines.push('## Read-back from bd', '', ...checks.map((c) => `- ${c}`), '');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
