/**
 * The Stealth demo (bw-dfsv.8), driven inside the extension host by scripts/demo/run-stealth-demo.js: a developer on a
 * team that has not adopted Beads installs Beadweaver, chooses Stealth with the store in their home folder, slings a bead,
 * and Merge opens an ordinary pull request that the "team" (this script, through the gh shim and the bare origin) merges.
 *
 * Everything the extension does is real (the setup page, bd init, the dispatcher, verify, the merge queue, the PR landing and
 * the follow-up to Merged). Stand-ins: `claude` (scripts/demo/fake-claude.js), `gh` and the ssh transport to a local bare
 * origin that looks like github.com (scripts/demo/stealth-remote-shim.js). The window is captured over the DevTools protocol;
 * the teammate's views (git status, git ls-remote origin, git log origin/main, the PR) are written to teammate/ and to
 * views.json, which the runner checks for any trace of Beads (scripts/demo/stealth-leaks.js).
 */

import * as assert from 'assert';
import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { outsideStoreDir, storeEnv } from '../../backend/stealth';
import { projectName, projectSettingsPath } from '../../settings/projectSettings';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const HOME = process.env.BEADWEAVER_HOME ?? '';
const ORIGIN = process.env.BW_STEALTH_ORIGIN ?? '';
const PRS = process.env.BW_STEALTH_PRS ?? '';
const BEAD = process.env.BW_STEALTH_BEAD ?? '';
const TEAMMATE = process.env.BW_STEALTH_TEAMMATE ?? '';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];

/** bd against the outside store: BEADS_DIR names it (the same variable the extension, worktrees and sessions use). */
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
    execFile(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8', timeout: 60_000, maxBuffer: 16 << 20, env: { ...process.env, ...storeEnv(HOME, DEMO) } }, (err, stdout, stderr) =>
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
const hasLabel = async (id: string, label: string) => ((await show(id)).labels ?? []).includes(label);

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 240_000): Promise<void> {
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
async function step(title: string, name: string, body: string, settleMs = 1500): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll');
  await sleep(settleMs);
  const shot = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, shot), await png());
  steps.push({ title, shot, body });
}

/** Runs `expression` in the webview whose document has an element matching `marker` (same mechanism as reviewAtMerge.demo.ts). */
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
  throw new Error(`no webview matches ${marker}`);
}
const inSetupPage = <T>(expr: string) => inWebview<T>(`document_.getElementById('save')`, expr);

/** The one-time "Before Beadweaver starts its first AI session" disclosure is a modal VS Code refuses in a test run: answered Continue. */
const notices: string[] = [];
function acknowledgeFirstSessionPolicy(): void {
  const win = vscode.window as unknown as Record<string, (...a: any[]) => Thenable<string | undefined>>;
  for (const key of ['showInformationMessage', 'showWarningMessage', 'showErrorMessage']) {
    const original = win[key].bind(vscode.window);
    win[key] = (message: string, ...rest: any[]) => {
      notices.push(`${key}: ${message}`);
      return key === 'showWarningMessage' && /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
    };
  }
}

interface Pr {
  number: number;
  url: string;
  head: string;
  base: string;
  title: string;
  body: string;
  state: string;
  mergeCommit: string | null;
}
const readPrs = (): Pr[] => (fs.existsSync(PRS) ? (JSON.parse(fs.readFileSync(PRS, 'utf8')) as Pr[]) : []);

const projectFile = (): string => projectSettingsPath(HOME, projectName(DEMO));

suite('Stealth demo: a team that has not adopted Beads sees an ordinary pull request', function () {
  this.bail(true);
  this.timeout(10 * 60 * 1000);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT && HOME && ORIGIN && PRS && BEAD && TEAMMATE, 'run through scripts/demo/run-stealth-demo.js');
    const ext = vscode.extensions.getExtension('Beadweaver.beadweaver');
    assert.ok(ext);
    await ext.activate();
    acknowledgeFirstSessionPolicy();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.mkdirSync(path.join(OUT, 'teammate'), { recursive: true });
    await sleep(2000);
  });

  test('1. a fresh install on a team repo that has no Beads: the walkthrough', async () => {
    assert.ok(!fs.existsSync(path.join(DEMO, '.beads')), 'the team repo starts without a .beads folder');
    assert.strictEqual(git(DEMO, 'status', '--porcelain'), '');
    const ids = { category: 'Beadweaver.beadweaver#beadweaver.firstRun' };
    await vscode.commands.executeCommand('workbench.action.openWalkthrough', { ...ids, step: `${ids.category}.setup` });
    await sleep(2500);
    await step(
      'Get started has three steps, and the first is the one setup page',
      '01-walkthrough-three-steps',
      'A fresh VS Code profile and an empty `~/.beadweaver`, opened on `team-app`: a repository that has never heard of Beads (no `.beads/`, no `.claude/`, a clean `git status`). Get started lists three steps: Set up this repository, Open the Dispatch cockpit, Start a bead. Step 1 opens one setup page with **Open Setup**; it asks nothing itself, so the mode and the target branch are asked once, on that page.',
    );
  });

  test('2. Open Setup: the one page appears at once, then Stealth, store in the home folder', async () => {
    // What the Open Setup link runs. The page is timed from the command to its Save button being in the document.
    const opened = Date.now();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const command = vscode.commands.executeCommand('beadweaver.chooseSetup');
    // Poll tightly so the first paint is caught before git's details arrive.
    let firstWhy = '';
    const seenBy = Date.now() + 60_000;
    while (Date.now() < seenBy) {
      try {
        firstWhy = await inSetupPage<string>(`document.getElementById('why').textContent`);
        break;
      } catch {
        await sleep(25);
      }
    }
    assert.ok(firstWhy, 'the setup page appeared');
    const appearedMs = Date.now() - opened;
    const beforeGit = /^Reading /.test(firstWhy);
    await step(
      beforeGit ? 'Open Setup: the page is drawn before git has been read' : 'Open Setup: the page is on screen',
      '02-setup-page-first-paint',
      `The page was in the document ${appearedMs} ms after Open Setup was pressed, with its choices, the target branch and Save in view. ` +
        (beforeGit
          ? `The sentence under the question reads "${firstWhy}": the page is drawn first and git's details follow.`
          : `By the time of this capture git's details had already arrived (the sentence under the question reads "${firstWhy}"), so no blank wait was visible.`),
      0,
    );
    await command;
    await until('the git details', async () => !/^Reading /.test(await inSetupPage<string>(`document.getElementById('why').textContent`)), 60_000);
    await sleep(1000);
    await step('The page fills in its git details', '03-setup-page', 'The git details have arrived on the same page: Stealth is suggested because this repository does not track `.beads/`, and the target branch is filled in. No second window opened and nothing was asked twice.');
    await inSetupPage(`(() => { document.getElementById('mode-stealthOn').click(); document.querySelector('input[name=store][value=home]').click(); return true; })()`);
    await sleep(800);
    await step('Stealth, with the store in the home folder', '04-setup-stealth-home', 'Stealth chosen, and the bead store set to live in `~/.beadweaver/stores/team-app`: outside the checkout, so `git clean -fdx` cannot delete it and nothing is added to the tree. The target branch is the one field on this page that names where beads land.');
    await inSetupPage(`(() => { document.getElementById('save').click(); return true; })()`);
    // Save shows the changes to approve first (bw-mmxu); nothing is recorded until the user approves them.
    await until('the plan to approve', async () => (await inSetupPage<boolean>(`!document.getElementById('plan').hidden && !document.getElementById('plan-buttons').hidden`)) === true, 60_000);
    await inSetupPage(`(() => { document.getElementById('approve').click(); return true; })()`);
    await until('the choice recorded under the home folder', () => fs.existsSync(projectFile()) && /"stealthOn"/.test(fs.readFileSync(projectFile(), 'utf8')), 60_000);
    await sleep(1000);
    await step('Saved in the home folder, not in the repo', '05-setup-saved', `The page confirms the choice. It is recorded in \`${path.basename(HOME)}/projects/\` (a folder named for the repo) under the home folder; the repository is untouched.`);
    assert.strictEqual(git(DEMO, 'status', '--porcelain'), '', 'choosing Stealth changed nothing in the repo');
    // Back to Get started: saving the choice ticks step 1.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.openWalkthrough', { category: 'Beadweaver.beadweaver#beadweaver.firstRun', step: 'Beadweaver.beadweaver#beadweaver.firstRun.dispatch' });
    await sleep(2500);
    await step('Back in Get started, the first step is ticked', '05b-walkthrough-step-ticked', 'Saving the choice completed step 1, Set up this repository. Steps 2 and 3, Open the Dispatch cockpit and Start a bead, are next.');
    // In Stealth the project's checks live in the same home-folder project file (read fresh on each use), not in the repo or workspace
    // settings. A trivially passing check stands in for the team's test command: this demo is about what the team sees.
    const project = JSON.parse(fs.readFileSync(projectFile(), 'utf8'));
    project.gateCommands = [process.platform === 'win32' ? 'node -e "process.exit(0)"' : 'true'];
    fs.writeFileSync(projectFile(), JSON.stringify(project, null, 2));
  });

  test('3. Initialize Beads: the store is created outside, git status stays clean', async () => {
    await vscode.commands.executeCommand('beadweaver.initializeBeads');
    const store = outsideStoreDir(HOME, DEMO);
    assert.ok(store, 'the recorded choice puts the store outside the checkout');
    await until('the outside store', () => fs.existsSync(path.join(store!, 'metadata.json')), 120_000);
    assert.ok(!fs.existsSync(path.join(DEMO, '.beads', 'metadata.json')), 'no store inside the checkout');
    assert.strictEqual(git(DEMO, 'status', '--porcelain'), '', 'git status is clean after bd init');
    assert.strictEqual(git(DEMO, 'log', '--format=%s', 'main').split('\n').length, 1, 'bd init committed nothing');
    await bd(
      'create', '--id', BEAD, '--title', 'Add a greeting', '--description', 'Add greeting.py with greet(name) returning "Hello, <name>!".',
      '--acceptance', '1. greet("Ada") returns "Hello, Ada!"', '-t', 'task', '-p', '1', '--silent',
    );
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('Beads is on, and the project does not know', '06-active-beads', `The bead \`${BEAD}\` is in the cockpit. The store is under \`${path.basename(HOME)}/stores/team-app\`; in the checkout \`git status\` is clean and \`bd init\` made no commit.`);
  });

  test('4. sling the bead: the session works on a branch that stays local', async () => {
    const shown: string[] = [];
    const win = vscode.window as unknown as { showWarningMessage: (...a: unknown[]) => Thenable<unknown>; showErrorMessage: (...a: unknown[]) => Thenable<unknown> };
    const [warn, error] = [win.showWarningMessage, win.showErrorMessage];
    win.showWarningMessage = (m: unknown, ...rest: unknown[]) => (shown.push(String(m)), warn.call(vscode.window, m, ...rest));
    win.showErrorMessage = (m: unknown, ...rest: unknown[]) => (shown.push(String(m)), error.call(vscode.window, m, ...rest));
    await vscode.commands.executeCommand('beadweaver.startBatch', [BEAD]);
    await until(`${BEAD} ready to merge`, async () => hasLabel(BEAD, 'dispatch-needs-merge')).catch(async (e: Error) => {
      const raw = await bd('show', BEAD, '--json').catch((err: Error) => `bd show failed: ${err.message}`);
      throw new Error(`${e.message}; Beadweaver said ${JSON.stringify(shown)}; bd show says ${raw.replace(/\s+/g, ' ').slice(0, 600)}`);
    });
    assert.ok(!(await hasLabel(BEAD, 'dispatch-failed')), 'the scripted session should hand off done and pass verify, leak check included');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('The session is done; verify passed, leak check included', '07-ready-to-merge', 'The session committed its work on a local bead branch and handed off. Verify re-ran the checks and the Stealth leak check: nothing under `.beads/`, no Beadweaver file, no bead id in a commit message. The bead branch has not left this machine.');
    assert.ok(!git(ORIGIN, 'branch', '--list').includes('bead/'), 'no bead branch reached the remote');
  });

  test('5. Merge opens a pull request; the team merges it; the bead follows', async () => {
    await vscode.commands.executeCommand('beadweaver.mergeBead', BEAD);
    await until('a pull request to be opened', () => readPrs().length > 0);
    await until(`${BEAD} showing its open pull request`, async () => hasLabel(BEAD, 'dispatch-pr-open'));
    const pr = readPrs()[0];
    assert.strictEqual(pr.state, 'OPEN');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('Merge opened a pull request instead of pushing main', '08-pr-open', `Merge squashed the work onto fresh \`origin/main\`, pushed one neutrally named branch (\`${pr.head}\`) and opened ${pr.url} with \`gh\`. \`main\` was not pushed. The bead shows PR open and waits for the team.`);

    // The teammate reviews and merges: the branch lands on the remote's main, the PR flips to MERGED, the branch is deleted.
    const sha = git(ORIGIN, 'rev-parse', `refs/heads/${pr.head}`);
    git(ORIGIN, 'update-ref', 'refs/heads/main', sha);
    git(ORIGIN, 'update-ref', '-d', `refs/heads/${pr.head}`);
    fs.writeFileSync(PRS, JSON.stringify(readPrs().map((p) => ({ ...p, state: 'MERGED', mergeCommit: sha })), null, 2));
    await until(`${BEAD} merged and closed`, async () => (await show(BEAD)).status === 'closed', 300_000);
    await sleep(2000);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('The team merged the PR; the bead is Merged and closed', '09-merged', 'The teammate merged the pull request on the remote. Beadweaver saw it and closed the bead; no one on the team was asked to do anything Beadweaver-specific.');
  });

  test('6. what a teammate sees', async () => {
    const pr = readPrs()[0];
    // The developer syncs with the team's main, as they would after a PR lands; then looks at their own tree.
    git(DEMO, 'fetch', '--quiet', 'origin');
    git(DEMO, 'merge', '--quiet', '--ff-only', 'origin/main');
    const status = git(DEMO, 'status');
    const lsRemote = git(DEMO, 'ls-remote', 'origin');
    git(TEAMMATE, 'fetch', '--quiet', 'origin');
    git(TEAMMATE, 'reset', '--quiet', '--hard', 'origin/main');
    const log = git(TEAMMATE, 'log', 'origin/main', '--format=medium');
    const tree = git(TEAMMATE, 'ls-tree', '-r', '--name-only', 'origin/main');
    const prText = `title: ${pr.title}\nbranch: ${pr.head} -> ${pr.base}\nurl: ${pr.url}\nstate: ${pr.state}\n\n${pr.body}\n`;
    const files: Record<string, string> = {
      'git-status.txt': status,
      'git-ls-remote-origin.txt': lsRemote,
      'git-log-origin-main.txt': log,
      'git-tree-origin-main.txt': tree,
      'pull-request.txt': prText,
    };
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(OUT, 'teammate', name), `${text}\n`);
    }
    fs.writeFileSync(path.join(OUT, 'views.json'), JSON.stringify({ status, lsRemote, log, tree, pr: { title: pr.title, body: pr.body, branch: pr.head } }, null, 2));
    assert.ok(/nothing to commit, working tree clean/.test(status), `the developer's tree is clean:\n${status}`);
    assert.ok(tree.includes('greeting.py'), 'the work landed on the remote main');
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
        fs.writeFileSync(path.join(OUT, 'failure.json'), JSON.stringify({ notices, prs: readPrs(), bead: await show(BEAD).catch(() => undefined) }, null, 2));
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
      '# Demo: Beadweaver in Stealth, and the team sees an ordinary pull request',
      '',
      '> **What is real and what stands in.** The extension, the setup page, `bd init`, the dispatcher, verify (with the Stealth leak check), the merge queue',
      '> and the pull-request follow-up are the real ones, acting on a real bd store and a real git repository. Stand-ins: `claude` is a scripted session',
      '> (`scripts/demo/fake-claude.js`); `gh` and the transport to the "remote" are `scripts/demo/stealth-remote-shim.js`, so the origin looks like',
      '> `git@github.com:acme/team-app.git` but is a local bare repository; and "the team merges the PR" is this script moving the branch onto the',
      '> bare origin\'s `main` and marking the PR merged. The one-time "first AI session" disclosure is answered Continue (VS Code refuses modals in a test run).',
      '',
      `Generated by \`npm run demo:stealth\` on ${new Date().toISOString().slice(0, 10)}.`,
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    lines.push(
      '## What the teammate sees',
      '',
      'Captured at the end of the run, in `teammate/`: `git status` in the developer\'s checkout, `git ls-remote origin`, `git log origin/main` and the tree of `origin/main` in a fresh clone, and the pull request\'s title, body and branch.',
      '',
    );
    for (const [file, what] of [['git-status.txt', 'git status'], ['git-ls-remote-origin.txt', 'git ls-remote origin'], ['git-log-origin-main.txt', 'git log origin/main'], ['pull-request.txt', 'the pull request']]) {
      lines.push(`### ${what}`, '', '```', fs.readFileSync(path.join(OUT, 'teammate', file), 'utf8').trimEnd(), '```', '');
    }
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
