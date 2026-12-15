/**
 * The out-of-the-box demo (bw-xggx, epic bw-qazu), driven inside the extension host by scripts/demo/run-oobe-demo.js: a first-time
 * user opens Beadweaver in an EMPTY folder and, from the sidebar and Beadweaver's own pages, reaches a first bead that is ready to
 * sling. The user never opens a terminal of their own and never types `git init`, `bd init` or a mode name.
 *
 * Everything the extension does is real: the sidebar's setup welcome, the setup page, Save's approval list, `git init` with an
 * empty initial commit, `bd init` with the chosen prefix, the empty-store welcome, the "Set up verification" session (its terminal
 * is real; `claude` is scripts/demo/fake-claude.js, which writes the agreed commands through the real scripts/set-gate-commands.js),
 * the Create Issue form and the dispatch model that says the bead is queued. The window is captured over the DevTools protocol.
 */

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { projectName, projectSettingsPath, readProjectSettings } from '../../settings/projectSettings';
import type { BeadweaverApi } from '../../extension';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const HOME = process.env.BEADWEAVER_HOME ?? '';
const GATE = (process.env.BW_OOBE_GATE_COMMANDS ?? '').split(',').map((c) => c.trim()).filter(Boolean);
const PREFIX = 'demo';
const GIT_NAME = 'Pat Example';
const GIT_EMAIL = 'pat@example.com';
const BEAD_TITLE = 'Add a greeting';
const BEAD_DESCRIPTION = 'Add greeting.py with greet(name) returning "Hello, <name>!".';
const BEAD_CRITERIA = 'greet("Ada") returns "Hello, Ada!"\ngreet("") returns "Hello!"';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node. Runs in the demo folder; the store is `.beads` there. */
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
  return execFileSync(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
}
const git = (...args: string[]): string => execFileSync('git', args, { cwd: DEMO, encoding: 'utf8', windowsHide: true }).trim();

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
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}
const targets = async (): Promise<Target[]> => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as Target[];
const WebSocketCtor = () => (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;

/** One DevTools-protocol call against `target`. */
async function send(target: Target, method: string, params: Record<string, unknown>): Promise<any> {
  const ws = new (WebSocketCtor())(target.webSocketDebuggerUrl);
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
  try {
    ws.close();
  } catch {
    // already closed
  }
  return result;
}
async function cdp(method: string, params: Record<string, unknown> = {}): Promise<any> {
  const page = (await targets()).find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  return send(page, method, params);
}
async function png(): Promise<Buffer> {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  return Buffer.from(data, 'base64');
}
/** Runs `expression` in the workbench page itself (the sidebar's tree rows, pane headers, the terminal). */
async function inPage<T>(expression: string): Promise<T> {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
  return r.result.value as T;
}
async function step(title: string, name: string, body: string): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll');
  await sleep(1500);
  const shot = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, shot), await png());
  steps.push({ title, shot, body });
}

/** Runs `expression` in the webview whose document has an element matching `marker` (a nested `#active-frame`, as in stealth.demo.ts). */
async function inWebview<T>(marker: string, expression: string): Promise<T> {
  const wrapped = `(async () => { const f = document.querySelector('iframe#active-frame'); const document_ = f ? f.contentDocument : document; if (!document_ || !(${marker})) return { none: true }; return { value: await (async function (document) { return ${expression}; })(document_) }; })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    let r: any;
    try {
      r = await send(t, 'Runtime.evaluate', { expression: wrapped, returnByValue: true, awaitPromise: true });
    } catch {
      continue;
    }
    const v = r?.result?.value;
    if (v && !v.none) {
      return v.value as T;
    }
  }
  throw new Error(`no webview matches ${marker}`);
}
const inSetupPage = <T>(expr: string) => inWebview<T>(`document_.getElementById('save')`, expr);
const inStrip = <T>(expr: string) => inWebview<T>(`document_.querySelector('.strip-page')`, expr);
const inForm = <T>(expr: string) => inWebview<T>(`document_.querySelector('#bead-form[data-mode="create"]')`, expr);

/** Expands the sidebar section called `name` and collapses the others, so the shot shows it with room to read. */
async function showOnly(name: string): Promise<void> {
  for (let pass = 0; pass < 2; pass++) {
    await inPage<number>(`(() => { let n = 0; for (const h of document.querySelectorAll('.pane-header')) { const t = h.textContent.trim(); const open = h.getAttribute('aria-expanded') === 'true'; if ((t === ${JSON.stringify(name)}) !== open) { h.click(); n++; } } return n; })()`);
    await sleep(600);
  }
}

/** Sets each of `fields` (id → value) and fires input/change, retried until every value stuck, as the other demos do for a re-rendering page. */
async function fill(run: <T>(expr: string) => Promise<T>, fields: ReadonlyArray<readonly [string, string]>): Promise<void> {
  const mutate = fields.map(([f, v]) => `{ const el = document.getElementById(${JSON.stringify(f)}); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }`).join(' ');
  const verify = fields.map(([f, v]) => `document.getElementById(${JSON.stringify(f)}).value === ${JSON.stringify(v)}`).join(' && ');
  await until(`fields ${fields.map(([f]) => f).join(', ')} to take their values`, async () => run<boolean>(`(async () => { ${mutate} await new Promise((r) => setTimeout(r, 300)); return ${verify}; })()`), 30_000);
}

const projectFile = (): string => projectSettingsPath(HOME, projectName(DEMO));
const listBeads = (): Array<{ id: string; title: string; acceptance_criteria?: string }> => JSON.parse(bd('list', '--json', '--limit', '0'));

suite('Out-of-the-box demo: an empty folder to a first bead ready to sling', function () {
  this.bail(true);
  this.timeout(10 * 60 * 1000);
  let api: BeadweaverApi;
  let beadId = '';

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT && HOME && GATE.length > 0, 'run through scripts/demo/run-oobe-demo.js');
    const ext = vscode.extensions.getExtension<BeadweaverApi>('Beadweaver.beadweaver');
    assert.ok(ext);
    api = await ext.activate();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(2000);
  });

  test('1. an empty folder: the sidebar invites setup', async () => {
    assert.deepStrictEqual(fs.readdirSync(DEMO), [], 'the folder starts completely empty');
    await vscode.commands.executeCommand('beadweaver.dispatchStrip.focus');
    await until('the setup welcome in the sidebar', async () => (await inStrip<boolean>(`!!document.querySelector('.setup-welcome button')`)) === true, 60_000);
    await step('The sidebar invites setup', '01-sidebar-welcome', 'VS Code was opened on an empty folder, `my-new-project`: no git, no bead store, no files. The Beadweaver sidebar says "This folder isn\'t set up for Beadweaver yet" and offers one button. Nothing opened by itself.');
  });

  test('2. Set up this folder opens the setup page', async () => {
    await inStrip(`(() => { document.querySelector('.setup-welcome button').click(); return true; })()`);
    await until('the setup page', async () => (await inSetupPage<boolean>('true')) === true, 60_000);
    await until('the git fields for a folder with no git', async () => (await inSetupPage<boolean>(`!!document.getElementById('init-branch')`)) === true, 60_000);
    await sleep(1000);
    await step('The setup page, with a field for each thing git and Beads need', '02-setup-page', 'The button opened the one setup page. Because the folder has no git, it asks for the first branch name; because this machine has no git identity, it asks for a name and an email (commits need one); and it proposes a bead id prefix. No mode is suggested: the folder gives nothing to suggest from.');
  });

  test('3. fill in the branch, identity, prefix and mode', async () => {
    const needsIdentity = await inSetupPage<boolean>(`!!document.getElementById('git-name') && !!document.getElementById('git-email')`);
    assert.ok(needsIdentity, 'the page asks for a git identity because none is configured');
    await fill(inSetupPage, [
      ['init-branch', 'main'],
      ['git-name', GIT_NAME],
      ['git-email', GIT_EMAIL],
      ['id-prefix', PREFIX],
    ]);
    await inSetupPage(`(() => { document.getElementById('mode-stealthOff').click(); return true; })()`);
    await sleep(1000);
    await step('Branch, identity, prefix and mode chosen', '03-setup-filled', `Branch \`main\`, the user's git name and email, the bead id prefix \`${PREFIX}\` and the store kept with the project. Nothing has changed on disk yet: the folder is still empty.`);
    assert.deepStrictEqual(fs.readdirSync(DEMO), [], 'filling in the page changes nothing on disk');
  });

  test('4. Save shows what it will do, and nothing happens until the user approves', async () => {
    await inSetupPage(`(() => { document.getElementById('save').click(); return true; })()`);
    // Two approvals, in order: the git repository (the folder has none), then the bead store.
    const planShows = (text: string) => until(`the plan about "${text}" to approve`, async () => (await inSetupPage<boolean>(`!document.getElementById('plan').hidden && !document.getElementById('plan-buttons').hidden && document.getElementById('plan').textContent.includes(${JSON.stringify(text)})`)) === true, 90_000);
    await planShows('git init');
    await sleep(800);
    await step('Save lists the git repository it will create, and waits for approval', '04-save-approval-git', 'Save does not act at once. The folder has no git, so it says what it will do (`git init` on `main`, the identity given for this repository only, one empty first commit) and waits for "Approve and apply these changes". Nothing has been changed yet.');
    assert.deepStrictEqual(fs.readdirSync(DEMO), [], 'nothing was created before the user approved');
    await inSetupPage(`(() => { document.getElementById('approve').click(); return true; })()`);
    // The page may repaint the plan it showed before the repository existed; approve whatever plan is up until the store exists,
    // capturing the store's own plan once, before its approval is clicked.
    let storeShot = false;
    const end = Date.now() + 120_000;
    while (!fs.existsSync(path.join(DEMO, '.beads', 'metadata.json')) && Date.now() < end) {
      const text = await inSetupPage<string>(`(() => { const p = document.getElementById('plan'); return p.hidden || document.getElementById('plan-buttons').hidden ? '' : p.textContent; })()`).catch(() => '');
      if (text.includes('bd init') && !storeShot) {
        storeShot = true;
        await sleep(500);
        await step('Then the bead store, with its own approval', '05-save-approval-store', 'The repository now exists. Beadweaver lists the next change, `bd init` with the chosen prefix (and hiding `.beads/` from git for this clone), and again waits for approval.');
        assert.ok(!fs.existsSync(path.join(DEMO, '.beads')), 'the bead store is not created before the user approves it');
      }
      if (text !== '') {
        await inSetupPage(`(() => { document.getElementById('approve').click(); return true; })()`).catch(() => undefined);
      }
      await sleep(1500);
    }
    await until('the folder set up', () => fs.existsSync(path.join(DEMO, '.git')) && fs.existsSync(path.join(DEMO, '.beads', 'metadata.json')) && fs.existsSync(projectFile()), 180_000);
    await sleep(2500);
    await step('Saved: git repository and bead store created', '05b-setup-saved', 'The page confirms the choice. Behind it Beadweaver ran `git init` on `main`, set the identity in this repository only, made an empty initial commit and ran `bd init` with the chosen prefix.');
    assert.strictEqual(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    assert.strictEqual(git('rev-list', '--count', 'HEAD'), '1', 'one empty initial commit');
    assert.strictEqual(git('config', '--local', 'user.name'), GIT_NAME);
    assert.strictEqual(git('config', '--local', 'user.email'), GIT_EMAIL);
    assert.strictEqual(git('status', '--porcelain'), '', 'git status is clean: nothing of the store is tracked');
  });

  test('5. the empty store welcomes the user with one thing to do', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('beadweaver.refreshDispatch');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await until('the strip welcome', async () => (await inStrip<boolean>(`!!document.querySelector('.welcome-action')`)) === true, 60_000);
    assert.deepStrictEqual(listBeads(), [], 'the new store is empty');
    await step('An empty store says what to do first', '06-empty-store-welcome', 'The sidebar no longer offers setup. With no beads yet it says what Beadweaver is for in one sentence, why acceptance criteria matter, and offers "Create the first work item".');
  });

  test('6. Set up verification: an agent session agrees the build and test commands', async () => {
    assert.strictEqual(readProjectSettings(HOME, projectName(DEMO)).gateCommands.length, 0, 'no verification commands are set yet');
    await vscode.commands.executeCommand('beadweaver.setUpVerification');
    await until(`the verification commands ${JSON.stringify(GATE)} written`, () => JSON.stringify(readProjectSettings(HOME, projectName(DEMO)).gateCommands) === JSON.stringify(GATE), 120_000);
    await sleep(3000);
    await step('Set up verification: a session in a terminal, written for the user', '07-set-up-verification', 'Without verification commands a bead started now would fail after its work was done, so Beadweaver refuses to start one. "Set up verification" opens an agent session in the project that reads the repository, agrees the commands and writes them through the one script it is allowed to write with. The user opened no terminal of their own: Beadweaver did, and the user only answers the agent.');
    assert.deepStrictEqual(readProjectSettings(HOME, projectName(DEMO)).gateCommands, GATE);
  });

  test('7. create the first work item, with acceptance criteria, from the sidebar', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.dispatchStrip.focus');
    await inStrip(`(() => { document.querySelector('.welcome-action').click(); return true; })()`);
    await until('the create form', async () => (await inForm<boolean>('true')) === true, 60_000);
    await sleep(1000);
    await fill(inForm, [
      ['bf-title', BEAD_TITLE],
      ['bf-type', 'task'],
      ['bf-priority', '2'],
      ['bf-description', BEAD_DESCRIPTION],
      ['bf-acceptanceCriteria', BEAD_CRITERIA],
    ]);
    await sleep(800);
    await step('The Create form, with its criteria field', '08-create-form', 'The welcome\'s button opened the Create form. The acceptance criteria field says "The checks that say this is done, one per line. Without them the work item cannot be started." The user typed a title, a description and two criteria; nothing is written until Create is pressed.');
    await inForm(`(() => { document.getElementById('bf-save').click(); return true; })()`);
    await until('the bead in bd', () => listBeads().some((b) => b.title === BEAD_TITLE), 60_000);
    const created = listBeads().find((b) => b.title === BEAD_TITLE)!;
    beadId = created.id;
    assert.ok(beadId.startsWith(`${PREFIX}-`), `the bead uses the prefix chosen on the setup page: ${beadId}`);
    assert.ok((created.acceptance_criteria ?? '').includes('Hello, Ada!'), 'the criteria were written');
  });

  test('8. the first bead is ready to sling', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('beadweaver.refreshDispatch');
    await vscode.commands.executeCommand('beadweaver.epics.focus');
    await showOnly('All Beads');
    // A new bead is Ready (not Queued: that is only once it is enqueued by Start Bead...), and Start Bead... is offered on a ready bead.
    await until(`${beadId} ready in the dispatch model`, () => !!api.dispatchStore.model && api.dispatchStore.model.items.some((i) => i.id.endsWith(beadId) && i.state === 'ready'), 60_000);
    const ready = JSON.parse(bd('ready', '--json')) as Array<{ id: string }>;
    assert.ok(ready.some((b) => b.id === beadId), 'bd lists the bead as ready');
    assert.ok(readProjectSettings(HOME, projectName(DEMO)).gateCommands.length > 0, 'verification commands are set, so a launch is not refused');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    // Open the "No epic" group so the bead's own row is on screen.
    await inPage<number>(`(() => { let n = 0; for (const r of document.querySelectorAll('.monaco-list-row[aria-expanded="false"]')) { if (r.textContent.includes('No epic')) { r.querySelector('.monaco-tl-twistie')?.click(); n++; } } return n; })()`);
    await sleep(2500);
    await step('The first bead is ready to sling', '09-ready-to-sling', `\`${beadId}\` is listed in All Beads as Ready, where "Start Bead..." is offered on it: it has acceptance criteria, nothing blocks it and the project has verification commands, so starting it is no longer refused. From an empty folder to here the user used only the sidebar, Beadweaver's own pages and one agent session.`);
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
        const page = await inSetupPage<string>(`document.getElementById('status').textContent + ' | ' + document.getElementById('plan').textContent`).catch((e: Error) => `no setup page: ${e.message}`);
        fs.writeFileSync(path.join(OUT, 'failure.json'), JSON.stringify({ page, folder: fs.readdirSync(DEMO), beads: fs.existsSync(path.join(DEMO, '.beads')) ? fs.readdirSync(path.join(DEMO, '.beads')) : null }, null, 2));
      } catch {
        // best effort
      }
    }
  });

  suiteTeardown(() => {
    if (!OUT || steps.length === 0) {
      return;
    }
    const lines = [
      '# Demo: from an empty folder to a first bead ready to sling',
      '',
      '> **The customer problem.** A first-time user who opens Beadweaver in an empty folder used to get no path: they had to know `git init`, `bd init` and the',
      '> mode choice before anything worked. This walkthrough shows the whole way from the sidebar, with no terminal of the user\'s own.',
      '>',
      '> **What is real and what stands in.** The extension, the sidebar welcome, the setup page, `git init`, `bd init`, the empty-store welcome, the Create form',
      '> and the dispatch model are the real ones, acting on a real git repository and bd store in a temp folder (never `bw-demo`, a real repo or the live bead',
      '> store). The "Set up verification" terminal is real; the `claude` it runs is a script (`scripts/demo/fake-claude.js`, `fake-setup-session.js`) that writes the',
      '> agreed commands through the real `scripts/set-gate-commands.js`. Git identity is the one typed on the setup page (this machine\'s global config is empty for the run).',
      '',
      `Generated by \`npm run demo:oobe\` on ${new Date().toISOString().slice(0, 10)}.`,
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    fs.writeFileSync(path.join(OUT, 'README.md'), lines.join('\n'));
  });
});
