/**
 * The "Beads issues managed from VS Code" demo (bw-1vx.7), driven inside the extension host by
 * scripts/demo/run-beads-ui-demo.js. Nothing is scripted but the keystrokes: a user browses the Issues view, looks at the
 * ready work, opens an issue's details, then creates, re-prioritises, starts and closes an issue through the real
 * commands, the bead panel's form (create, status, priority: bw-yzwf.11 folded those into one form, bw-gfdx) and
 * Close Issue's prompt, with no `bd` on the command line. The window is captured over the DevTools protocol the
 * runner opened; the form is driven through its own `vscode-webview` DevTools target; every write is read back with
 * `bd show`. Writes docs/demos/beads-ui/ (screenshots, walkthrough.md, and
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

/** Types into the focused quick input (Close Issue…'s reason prompt; the bead form is driven through `editForm`) the way a keyboard would, a few characters at a time. */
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

/**
 * Runs `expression` against the bead form (`beadForm.ts`) for `id`, or the create form when `id` is undefined:
 * the form lives in a webview, an out-of-process iframe with its own `vscode-webview` DevTools target, its page
 * in a nested `#active-frame`. Same mechanism as `beadCrud.demo.ts`'s `inForm`.
 */
async function inForm<T>(id: string | undefined, expression: string): Promise<T> {
  const marker = id ? `document_.querySelector('#bead-form[data-bead-id="${id}"]')` : `document_.querySelector('#bead-form[data-mode="create"]')`;
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const wrapped = `(async () => { const f = document.querySelector('iframe#active-frame'); const document_ = f ? f.contentDocument : document; if (!document_ || !(${marker})) return { none: true }; return { value: await (async function (document) { return ${expression}; })(document_) }; })()`;
  for (const t of list.filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
    const ws = new WS(t.webSocketDebuggerUrl);
    const r = await new Promise<any>((resolve) => {
      ws.onerror = () => resolve(undefined);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: wrapped, returnByValue: true, awaitPromise: true } }));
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
  throw new Error(`no bead form (${id ?? 'create'}) among the webviews`);
}
const formReady = (id: string | undefined) => until(`the bead form (${id ?? 'create'})`, () => inForm<boolean>(id, 'true'));

/**
 * Sets each field's value and fires `input`/`change` (what the form's editing tracker listens for), then, only if
 * every value survived a beat, optionally clicks Save -- all in one evaluation, retried, because the store's file
 * watcher can re-render the form between an edit and the host registering it (`beadCrud.demo.ts`'s `atomicEdit`).
 */
async function editForm(id: string | undefined, fields: readonly (readonly [string, string])[], save: boolean): Promise<void> {
  const mutate = fields
    .map(([f, v]) => `{ const el = document.getElementById(${JSON.stringify(f)}); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }`)
    .join(' ');
  const verify = fields.map(([f, v]) => `document.getElementById(${JSON.stringify(f)}).value === ${JSON.stringify(v)}`).join(' && ');
  let lastErr: unknown;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const ok = await inForm<boolean>(
        id,
        `(async () => { ${mutate} await new Promise((r) => setTimeout(r, 300)); if (!(${verify})) { return false; } ${save ? "document.getElementById('bf-save').click();" : ''} return true; })()`,
      );
      if (ok) {
        return;
      }
    } catch (err) {
      lastErr = err; // the webview's iframe still loading: retry
    }
    await sleep(300);
  }
  throw new Error(`the form edit did not stick (${lastErr}): ${fields.map(([f, v]) => `${f}=${v}`).join(', ')}`);
}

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
    await vscode.commands.executeCommand('beadweaver.epics.focus');
    await showOnly('All Beads');
    await sleep(2000);
    await step('Browse the issues', '01-issues-tree', "The All Issues view in the Beadweaver sidebar lists every issue in the workspace's Beads store, read with `bd ... --json`. Nothing was typed in a terminal.");
  });

  test('2. see what is ready to work on', async () => {
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await showOnly('Active Beads');
    await sleep(2000);
    await step(
      'See the ready work',
      '02-ready-queue',
      'Active Beads groups the work by where it stands: what needs you, what is queued and ready (eligible, nothing blocking it, in rank order), and what is running.',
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
    await step('Open an issue', '04-issue-details', '"Beadweaver: Open Bead" (or clicking an issue in the tree) opens its bead panel: one form holding every field (title, type, priority, status, description, acceptance criteria, labels, parent, dependencies), edited in place and written with Save.');
  });

  test('5. create an issue', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.epics.focus');
    await showOnly('All Beads');
    await vscode.commands.executeCommand('beadweaver.createIssue');
    await formReady(undefined);
    await sleep(1000);
    await step('Create an issue: the form', '05a-create-form', '"Beadweaver: Create Issue…" opens the bead panel in create mode: every field at once, in one form.');
    const createFields = [
      ['bf-title', NEW_TITLE],
      ['bf-type', 'task'],
      ['bf-priority', '2'],
      ['bf-description', NEW_DESCRIPTION],
    ] as const;
    await editForm(undefined, createFields, false);
    await sleep(800);
    await step('Create an issue: filled in', '05b-create-filled', 'Title and description typed in, type `task`, priority P2; nothing is written until Create is clicked.');
    await editForm(undefined, createFields, true);
    await until('the new issue in bd', () => findByTitle(NEW_TITLE) !== undefined);
    created = findByTitle(NEW_TITLE)!;
    await formReady(created.id);
    await sleep(2500);
    await step('The new issue appears', '05c-created', `Create wrote the issue as \`${created.id}\`; the form switched to editing it in place, and the Issues tree redrew without a manual refresh.`);
    const s = show(created.id);
    assert.strictEqual(s.status, 'open');
    assert.strictEqual(s.priority, 2);
    checks.push(`created: \`bd show ${s.id}\` → title "${s.title}", status ${s.status}, priority P${s.priority}, type ${s.issue_type}`);
  });

  test('6. start it and raise its priority', async () => {
    await vscode.commands.executeCommand('beadweaver.editBead', created.id);
    await formReady(created.id);
    const updateFields = [
      ['bf-status', 'in_progress'],
      ['bf-priority', '1'],
    ] as const;
    await editForm(created.id, updateFields, false);
    await sleep(800);
    await step('Update status and priority', '06a-set-status', `"Edit Bead…" on \`${created.id}\` (right-click it in the tree, or run it from the palette) opens the same form; Status is set to in_progress and Priority to P1, unsaved.`);
    await editForm(created.id, updateFields, true);
    await until('status in_progress at P1', () => {
      const s = show(created.id);
      return s.status === 'in_progress' && s.priority === 1;
    });
    await sleep(2500);
    await step('Saved', '06b-updated', `Save wrote both fields at once: \`${created.id}\` is now in progress at P1, read back from bd.`);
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
    await step('Closed', '07b-closed', `\`${created.id}\` is closed, read back from bd; the sidebar and the open bead panel redraw without a manual refresh.`);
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
      `The Dispatch sidebar's search button ("Show Bead…") now offers open epics beside the work beads. \`${EPIC_ID}\` reads "Epic · P1 · …" in words, with a layers icon as a second cue; picking it reveals it in the Epics tree.`,
    );
    const listed = await quickInputText('.quick-input-list');
    assert.ok(listed.includes(EPIC_ID) && listed.includes('Epic'), `the epic is listed and labelled: ${listed}`);
    checks.push(`Show Bead… listed \`${EPIC_ID}\` labelled "Epic" alongside the work beads`);
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    await Promise.all(running);
  });

  test('9. an empty store shows the welcome (bw-thax.2)', async () => {
    // Last, because it empties the disposable demo store: close every open bead (the epic after its children).
    const open = (JSON.parse(bd('list', '--json', '--limit', '0')) as Shown[]).sort((a, b) => Number(a.issue_type === 'epic') - Number(b.issue_type === 'epic'));
    for (const b of open) {
      bd('close', b.id, '--reason', 'demo: emptying the store');
    }
    assert.strictEqual((JSON.parse(bd('list', '--json', '--limit', '0')) as Shown[]).length, 0, 'no open beads left');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.refreshDispatch');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await showOnly('Active Beads');
    await sleep(3000);
    await step(
      'An empty store says what to do first',
      '09-empty-store-welcome',
      'With no open beads Active Beads shows a "Create the first work item" row that opens the Create Issue form, the one-sentence loop and why acceptance criteria matter, in place of four empty groups. The Dispatch strip carries the same welcome.',
    );
    checks.push('welcome: `bd list --json` → 0 open beads; the Dispatch sidebar showed the welcome');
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
      '> through the same commands, bead form and prompts a user would use. No Claude session is involved. The workspace is the',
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
