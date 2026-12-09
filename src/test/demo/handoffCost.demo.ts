/**
 * What a film revision handoff costs now (bw-qhkb.7), seen in a real extension host: driven by
 * scripts/demo/run-handoff-cost-demo.js. A bead that only changes film/docs prose is handed off. The demo runs the real
 * test selector (scripts/select-tests.js) and the real plan (src/dispatch/testSelection.ts) over that change and asserts
 * that no integration command is planned, so no VS Code test window can open for it. It then writes the run-log lines
 * the check would leave (the file the real runners write) and reads Background Runs back from the live DOM before each
 * screenshot: first the shape a handoff check had before bw-qhkb.5 (host and tooling runs), then the unit-only row.
 * Writes docs/demos/bw-qhkb.7/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { runLogFile } from '../../dispatch/testRuns';
import { planSelection, type TestSelection } from '../../dispatch/testSelection';
import { sidebarPaneText } from './promoUi';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const SLOT_DIR = process.env.BW_TEST_SLOT_DIR ?? '';
const ROOT = path.resolve(__dirname, '..', '..', '..');
const TITLE = 'Checks';
const BEAD = 'demo-film';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function shot(name: string): Promise<void> {
  const t = (await (await fetch(`http://127.0.0.1:${process.env.BW_DEMO_DEBUG_PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const page = t.find((x) => x.type === 'page' && /workbench/.test(x.url));
  assert.ok(page, 'no workbench page');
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

async function until(what: string, text: () => Promise<string>, re: RegExp): Promise<string> {
  let last = '';
  for (let i = 0; i < 40; i++) {
    last = await text();
    if (re.test(last)) {
      return last;
    }
    await sleep(1000);
  }
  assert.fail(`${what}: pane never matched ${re}; last text:\n${last}`);
}

const verifyLine = (endedAgoMs: number, tier: string, command: string, durationMs: number): string =>
  JSON.stringify({ at: new Date(Date.now() - endedAgoMs).toISOString(), tier, command, source: 'verify', scope: 'full', beads: [BEAD], passed: 40, failed: 0, skipped: 0, failingTests: [], durationMs });

const steps: { title: string; shot: string; note: string }[] = [];

suite('bw-qhkb.7: a film revision handoff', function () {
  suiteSetup(async function () {
    this.timeout(60000);
    assert.ok(SLOT_DIR && OUT, 'BW_TEST_SLOT_DIR and BW_DEMO_OUT must be set by the runner');
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    fs.mkdirSync(SLOT_DIR, { recursive: true });
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(4000);
  });

  test('the selector plans no integration run for a film-only change', function () {
    this.timeout(120000);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { select } = require(path.join(ROOT, 'scripts', 'select-tests.js')) as { select: (a: { changed: string[]; root: string }) => TestSelection };
    const sel = select({ changed: ['video/film-revision-notes.md', 'docs/demos/bw-qhkb.7/README.md'], root: ROOT });
    const plan = planSelection(sel);
    assert.deepStrictEqual(plan.commands, [], `a film-only change must plan no integration command; plan: ${plan.detail}`);
    assert.match(plan.detail, /no integration tests selected/);
    steps.push({ title: 'What the check plans for a film-only change', shot: '', note: `Selector over \`video/film-revision-notes.md\` and a docs page: **${plan.detail}**. Nothing but the unit tests (\`npm test\`, which runs under plain node) is left to run, so no VS Code test window opens.` });
  });

  test('before: the same handoff showed host and tooling runs', async function () {
    this.timeout(120000);
    const log = runLogFile(DEMO);
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(
      log,
      [verifyLine(60_000, 'unit', 'npm test', 49_000), verifyLine(10_000, 'unit', 'npm run test:integration-host', 50_000), verifyLine(5_000, 'script', 'npm run test:scripts', 130_000)].join('\n') + '\n',
    );
    const text = await until('before rows', () => sidebarPaneText(TITLE), /integration \(tooling\) · passed in 2m[\s\S]*integration \(host\) · passed in 50s[\s\S]*unit · passed in 49s/);
    await shot('01-before');
    steps.push({ title: 'Before: three Verify rows, one of them a VS Code test run', shot: '01-before', note: 'Reconstructed from the shape of a real 2026-11-29 handoff check in the run log (durations from it): unit, then `integration (host)` (a downloaded VS Code starts for it), then `integration (tooling)`.' });
    assert.ok(text.length > 0);
  });

  test('after: one Verify row, unit, finished in seconds', async function () {
    this.timeout(120000);
    fs.writeFileSync(runLogFile(DEMO), `${verifyLine(5_000, 'unit', 'npm test', 49_000)}\n`);
    const text = await until('after row', () => sidebarPaneText(TITLE), /^(?![\s\S]*integration \()[\s\S]*Build and tests · demo-film[\s\S]*unit · passed in 49s/);
    assert.doesNotMatch(text, /integration \(/, 'no integration run may appear for the film-only handoff');
    await shot('02-after');
    steps.push({ title: 'After: a single unit Verify row', shot: '02-after', note: 'The film-only handoff leaves one row, `Build and tests · demo-film`, labelled `unit` and finished in 49s. No `integration (host)` row, so no VS Code test window opened.' });
  });

  suiteTeardown(() => {
    const md = ['# bw-qhkb.7: a film revision handoff', '', 'Captured by `npm run demo:capture-bw-qhkb-7` in a downloaded VS Code against a fresh bw-demo.', '', ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.note, '', ...(s.shot ? [`![${s.title}](screenshots/${s.shot}.png)`, ''] : [])])].join('\n');
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), md);
  });
});
