/**
 * The checks epic's closing demo (bw-tucp, epic bw-xtbk), driven by scripts/demo/run-checks-demo.js: from a red check to its
 * cause without leaving VS Code. One bead's Build and tests run fails; the demo then follows what a user would click, each stage
 * read back from the live DOM (or the editor) before its screenshot is taken:
 *
 *   1. the Checks view: a Re-check still running (which step it is on) and a Build and tests run that failed (which step);
 *   2. the failed run's row: opens its full log in a read-only editor;
 *   3. the failed step: opens the log at that step's first line;
 *   4. the failed test: opens in VS Code's Test Results, with its message;
 *   5. the bead's panel: its Runs list, with what the agent ran in its own session under "Run by the agent, not evidence".
 *
 * The runs are recorded by the extension's own `RunHandle` around real commands (`npm test` in two scratch checkouts), the way
 * `verifyWorkspace` records them; the agent's runs are written the way the kit's wrapper writes them (check "session", agent
 * true). Writes docs/demos/bw-tucp/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { parseJunitResults } from '../../dispatch/stepTests';
import { CommandResult, RunHandle } from '../../dispatch/runRecord';
import { runsDir } from '../../dispatch/verifyWorkspace';
import { RUN_LOG_SCHEME } from '../../views/runLogDocument';
import { inPage, inWebview, targets, until } from './promoUi';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const SCRATCH = process.env.BW_DEMO_SCRATCH ?? '';
const [BEAD, OTHER] = (process.env.BW_DEMO_BEADS ?? ',').split(',');
const PANE = 'Checks';
const FAILING_TEST = 'says there for an empty name';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs `command` through the shell in `cwd`, streaming its output to the run's log as it arrives. */
const sh = (command: string, cwd: string) => (onOutput: (chunk: string) => void): Promise<CommandResult> =>
  new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
    let output = '';
    const take = (b: Buffer) => {
      const s = b.toString();
      output += s;
      onOutput(s);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('close', (code) => resolve({ exitCode: code ?? 1, output }));
  });

/** A scratch checkout: greeting.js (with the bug), its tests, and the scripts `npm run build` and `npm test` run. */
function checkout(dir: string, withEmptyNameTest: boolean): string {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'greeting',
      version: '1.0.0',
      scripts: {
        build: 'node --check greeting.js',
        test: 'node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=junit --test-reporter-destination=junit.xml',
      },
    }),
  );
  fs.writeFileSync(path.join(dir, 'greeting.js'), 'exports.greet = (name) => `Hello, ${name}`;\n');
  fs.writeFileSync(
    path.join(dir, 'greeting.test.js'),
    [
      "const test = require('node:test');",
      "const assert = require('node:assert');",
      "const { greet } = require('./greeting');",
      "test('greets the user by name', () => assert.strictEqual(greet('Ada'), 'Hello, Ada'));",
      ...(withEmptyNameTest ? [`test('${FAILING_TEST}', () => assert.strictEqual(greet(''), 'Hello, there', 'an empty name should be greeted as "there", not "Hello, "'));`] : []),
      '',
    ].join('\n'),
  );
  return dir;
}

async function shot(name: string): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll'); // the demo repo has no origin: its push warnings are noise here
  await sleep(600);
  const page = (await targets()).find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(page.webSocketDebuggerUrl);
  const data = await new Promise<string>((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools socket failed'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } }));
    ws.onmessage = (e: { data: string }) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        m.error ? reject(new Error(m.error.message)) : resolve(m.result.data);
      }
    };
  });
  ws.close();
  fs.writeFileSync(path.join(OUT, 'screenshots', `${name}.png`), Buffer.from(data, 'base64'));
}

const paneList = `[...document.querySelectorAll('.pane')].find((x) => { const h = x.querySelector('.pane-header'); return h && h.textContent.includes(${JSON.stringify(PANE)}); })?.querySelector('.monaco-list')`;

/** The Checks pane's rows as drawn now, top to bottom (the pane is made tall enough to hold them all). */
const rowsNow = () =>
  inPage<string[]>(`(() => { const l = ${paneList}; return l ? [...l.querySelectorAll('.monaco-list-row')].sort((a, b) => a.offsetTop - b.offsetTop).map((r) => r.innerText.replace(/\\s*\\n\\s*/g, ' ').trim()) : []; })()`);

async function untilRows(what: string, re: RegExp, ms = 60_000): Promise<string> {
  let last = '';
  const end = Date.now() + ms;
  while (Date.now() < end) {
    last = (await rowsNow()).join('\n');
    if (re.test(last)) {
      return last;
    }
    await sleep(700);
  }
  assert.fail(`${what}: the Checks view never matched ${re}; it read:\n${last}`);
}

/** Clicks the first Checks row whose text matches `re`: a click opens the row's command (a log, a failed test) and toggles it open. */
async function clickRow(re: RegExp): Promise<void> {
  const ok = await inPage<boolean>(
    `(() => { const l = ${paneList}; const r = l && [...l.querySelectorAll('.monaco-list-row')].find((x) => ${re}.test(x.innerText.replace(/\\s*\\n\\s*/g, ' '))); if (!r) return false; r.scrollIntoView({ block: 'nearest' }); r.click(); return true; })()`,
  );
  assert.ok(ok, `no Checks row matches ${re}; rows: ${JSON.stringify(await rowsNow())}`);
}

/** Opens the first Checks row matching `re` the way a click on its arrow does (a click on the row itself runs its command, not the toggle). */
async function expandRow(re: RegExp): Promise<void> {
  const ok = await inPage<boolean>(
    `(() => { const l = ${paneList}; const r = l && [...l.querySelectorAll('.monaco-list-row')].find((x) => ${re}.test(x.innerText.replace(/\\s*\\n\\s*/g, ' '))); if (!r) return false; if (r.getAttribute('aria-expanded') === 'false') { const t = r.querySelector('.monaco-tl-twistie'); const b = t.getBoundingClientRect(); for (const type of ['mousedown', 'mouseup', 'click']) t.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: b.x + 4, clientY: b.y + 4, button: 0 })); } return true; })()`,
  );
  assert.ok(ok, `no Checks row matches ${re}; rows: ${JSON.stringify(await rowsNow())}`);
}

/** Gives the Checks pane the whole side bar: every other pane collapsed, the bar widened so row descriptions are not cut off. */
async function prepareSidebar(): Promise<void> {
  await vscode.commands.executeCommand('beadweaver.backgroundRuns.focus');
  await sleep(1200);
  await inPage<number>(
    `(() => { let n = 0; for (const p of document.querySelectorAll('.pane')) { const h = p.querySelector('.pane-header'); if (h && !h.textContent.includes(${JSON.stringify(PANE)}) && h.classList.contains('expanded')) { h.click(); n++; } } return n; })()`,
  );
  await sleep(500);
  await vscode.commands.executeCommand('beadweaver.backgroundRuns.focus');
  for (let i = 0; i < 12; i++) {
    await vscode.commands.executeCommand('workbench.action.increaseViewSize');
  }
  await sleep(800);
}

const steps: { title: string; shot: string; body: string; seen: string[] }[] = [];
const record = (title: string, name: string, body: string, seen: string[]) => steps.push({ title, shot: name, body, seen });

/** The text of the active editor, when it is a Beadweaver run log (what Open Log opens). */
function activeLog(): { text: string; line: number } | undefined {
  const ed = vscode.window.activeTextEditor;
  return ed && ed.document.uri.scheme === RUN_LOG_SCHEME ? { text: ed.document.getText(), line: ed.visibleRanges[0]?.start.line ?? 0 } : undefined;
}

let live: { handle: RunHandle; release: () => void; done: Promise<unknown> } | undefined;
const logsOf: Record<string, string> = {};

suite('bw-tucp: from a red check to its cause without leaving VS Code', function () {
  this.timeout(10 * 60_000);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && SCRATCH && BEAD && OTHER, 'run through scripts/demo/run-checks-demo.js');
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await sleep(3000);
  });

  test('a red check, followed to its failed step, its failed test and the agent\'s own runs', async () => {
    const dir = await runsDir(DEMO);
    const session = checkout(path.join(SCRATCH, 'session'), false); // what the agent's worktree held when it ran its tests: no empty-name test yet
    const verify = checkout(path.join(SCRATCH, 'verify'), true); // what Beadweaver checked

    // The agent's own runs, as the kit's wrapper records them (bw-mzwa): shown to the user, never evidence.
    for (let i = 0; i < 2; i++) {
      const agent = new RunHandle(dir, { check: 'session', source: 'agent', beads: [BEAD] });
      Object.assign(agent.record, { agent: true, recognisedAs: 'configured', session: 'demo-session' });
      await agent.command('npm test', sh('npm test', session));
      agent.finishFromCommands();
      logsOf.agent = fs.readFileSync(agent.logPath, 'utf8');
      await sleep(1100);
    }

    // Beadweaver's Build and tests for the bead: two steps, the second red.
    const gate = new RunHandle(dir, { check: 'verify', source: 'verify', beads: [BEAD] });
    gate.plan(['npm run build', 'npm test']);
    await gate.command('npm run build', sh('npm run build', verify));
    const tests = await gate.command('npm test', sh('npm test', verify));
    assert.notStrictEqual(tests.exitCode, 0, 'the scratch checkout\'s tests must fail');
    const results = parseJunitResults(fs.readFileSync(path.join(verify, 'junit.xml'), 'utf8'));
    gate.setTestResults('npm test', results);
    gate.setFailedTests('npm test', results.filter((r) => r.outcome === 'failed').map((r) => ({ name: r.id, ...(r.message ? { message: r.message } : {}) })));
    gate.finishFromCommands();
    assert.strictEqual(gate.record.state, 'failed');
    assert.ok(results.some((r) => r.outcome === 'failed' && r.id === FAILING_TEST && r.message), `the JUnit file names the failed test and its message: ${JSON.stringify(results)}`);
    logsOf.gate = fs.readFileSync(gate.logPath, 'utf8');
    assert.match(logsOf.gate, /not ok|✖/, 'the failed run keeps its log, red output included');

    // A Re-check for another bead, still going: it is on step 2 of 3 and holds there until the demo ends.
    const recheck = new RunHandle(dir, { check: 'queue', source: 'queue', beads: [OTHER] });
    recheck.plan(['npm run build', 'npm test', 'npm run lint']);
    await recheck.command('npm run build', sh('npm run build', session));
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    live = { handle: recheck, release, done: recheck.command('npm test', async (onOutput) => { onOutput('running 2 tests\n'); await held; return { exitCode: 0, output: '' }; }) };

    await prepareSidebar();

    // 1. The Checks view: what is running and on which step, what failed and at which step.
    const overview = await untilRows('the running Re-check and the failed Build and tests', /(?=[\s\S]*Re-check · demo-statusbar)(?=[\s\S]*Build and tests · demo-greeting)/);
    assert.match(overview, /Re-check · demo-statusbar.*step 2 of 3: npm test/, 'the running row says which step it is on');
    assert.match(overview, /Build and tests · demo-greeting.*failed in .*failed at step 2 of 2: npm test/, 'the failed row names the step that failed');
    await shot('01-checks-view');
    record(
      'The Checks view: what is running, and what failed',
      '01-checks-view',
      "A Re-check for one bead is still going and says which step it is on. A Build and tests run for another bead is red, in the Failed group, and its row names the step that failed. Nothing here needed a terminal.",
      (await rowsNow()),
    );

    // 2. The failed run's row opens its whole log.
    await clickRow(/Build and tests · demo-greeting/);
    await until('the run log editor', () => activeLog() !== undefined, 30_000);
    assert.ok(activeLog()!.text.includes(FAILING_TEST), 'the log holds the failed test');
    await expandRow(/Build and tests · demo-greeting/);
    await untilRows('the failed run to expand', /1\. npm run build[\s\S]*2\. npm test/);
    await shot('02-run-log');
    record(
      'Open the failed run: its full log',
      '02-run-log',
      'Clicking the run row opens its complete output in a read-only editor tab, green steps and red. The row expands to its steps, each with its state and how long it took.',
      await rowsNow(),
    );

    // 3. The failed step opens the log at its first line.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await clickRow(/2\. npm test/);
    await until('the log at the step', () => activeLog() !== undefined, 30_000);
    await sleep(500);
    await shot('03-log-at-step');
    record('Open the failed step: the log at its first line', '03-log-at-step', 'Clicking the failed step opens the same log scrolled to where that step starts, with its command, its output and its exit code below.', await rowsNow());

    // 4. The failed test opens in Test Results with its message.
    await untilRows('the failed test under its step', new RegExp(FAILING_TEST));
    await clickRow(new RegExp(FAILING_TEST));
    await until('Test Results', async () => /finished earlier|Test Results/i.test(await inPage<string>(`(document.querySelector('.part.panel') || { innerText: '' }).innerText`)), 30_000);
    const panel = await inPage<string>(`(document.querySelector('.part.panel') || { innerText: '' }).innerText`);
    assert.match(panel, new RegExp(`${FAILING_TEST}|finished earlier`), `Test Results names the failed test; the panel read: ${panel.slice(0, 300)}`);
    await sleep(800);
    await shot('04-test-results');
    record(
      'Open the failed test: its message in Test Results',
      '04-test-results',
      "Clicking the failed test under its step brings VS Code's Test Results forward with the test and the runner's message: an empty name should be greeted as \"there\". Nothing Beadweaver adds to Test Explorer can start a test run.",
      [panel.replace(/\s+/g, ' ').slice(0, 400)],
    );

    // 5. The bead's panel: its Runs list, with what the agent ran in its session.
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.openBead', BEAD);
    const runs = await until('the bead panel Runs list', async () => (await inWebview<string>(`document_.getElementById('runs-tree')`, `(document.getElementById('runs-tree') || { innerText: '' }).innerText`)).includes('Run by the agent'), 30_000).then(() =>
      inWebview<string>(`document_.getElementById('runs-tree')`, `document.getElementById('runs-tree').innerText.replace(/\\n+/g, '\\n')`),
    );
    assert.match(runs, /Merge gate/);
    assert.match(runs, /Build and tests[\s\S]*failed/i, 'the Merge gate group lists the failed run');
    assert.match(runs, /Run by the agent, not evidence/);
    assert.match(runs, /npm test/, 'the agent\'s command is listed');
    await inWebview(`document_.getElementById('runs-tree')`, `(() => { document.getElementById('runs-tree').scrollIntoView(); return true; })()`);
    await sleep(800);
    await shot('05-bead-runs');
    record(
      "The bead's Runs list: Beadweaver's checks, and what the agent ran",
      '05-bead-runs',
      "The bead panel lists every run for this bead in time order: the Build and tests that failed under Merge gate with its failed step, and under their own heading, \"Run by the agent, not evidence\", the `npm test` the agent ran in its session, repeats folded into one row. The agent's passing runs ran a worktree that did not yet have the empty-name test; they never decide a check.",
      runs.split('\n'),
    );
  });

  suiteTeardown(async () => {
    live?.release();
    await live?.done.catch(() => undefined);
    live?.handle.finishFromCommands();
    if (steps.length === 0) {
      return;
    }
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), walkthrough());
  });
});

function walkthrough(): string {
  return [
    '# bw-tucp: from a red check to its cause without leaving VS Code',
    '',
    "**The problem this epic solves:** a user who sees a check running or failed cannot find out what ran, how far it has got, or why it failed without reading a terminal tail or a transcript.",
    '',
    `Generated by \`npm run demo:checks\` on ${new Date().toISOString().slice(0, 10)}, in a fresh isolated demo workspace and VS Code profile (never \`bw-demo\` or the live store; [docs/testing.md](../../testing.md)). \`checks.gif\` plays the five screenshots in order. Every stage below was read back from the live view (or the editor) before its screenshot was taken.`,
    '',
    "> **Substitutions.** No Claude capacity is spent. The runs are recorded by the extension's own `RunHandle` (what `verifyWorkspace` uses for Build and tests) around real `npm run build` and `npm test` commands in two scratch checkouts; the agent's two session runs are written the way the kit's wrapper writes them (check `session`, `agent: true`) instead of by a hook in a live session. The bead is not worked here, only checked. The Checks view, the log editor, Test Results and the bead panel are the extension's own.",
    '',
    ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.body, '', ...s.seen.slice(0, 14).map((l) => `- Read back: \`${l.replace(/`/g, "'")}\``), '', `![${s.title}](screenshots/${s.shot}.png)`, '']),
    'The scratch checkouts the commands ran in are removed with the run.',
    '',
  ].join('\n');
}
