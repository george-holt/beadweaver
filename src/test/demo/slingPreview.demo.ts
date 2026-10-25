/**
 * The "Sling preview" demo (bw-jmqz.1), driven inside the extension host by scripts/demo/run-sling-preview-demo.js.
 * Seeds an epic with three children -- one blocked by another, one carrying a [review] criterion -- plus two
 * already-merged beads elsewhere, so the estimate has real numbers to show. Captures the epic's own graph first
 * (the blocker edge a human can check the preview's order against), then runs the real Sling Epic... command and
 * captures the real preview tab it opens, confirming nothing was launched. Confirm/Cancel themselves are already
 * covered by src/test/suite/views/slingPreview.test.ts; this demo is the one thing only a human can judge -- does
 * the preview read right on a real workspace. Writes docs/demos/sling-preview/ (screenshots, walkthrough.md).
 */

import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const EPIC = 'demo-cmts';
const BLOCKED = 'demo-cmt-b';
const PREVIEW_TAB_LABEL = `Sling preview: ${EPIC}`;

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];
const readbacks: { heading: string; command: string; output: string }[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node. */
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
}
async function show(id: string): Promise<Shown> {
  const v = JSON.parse(await bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
function readback(heading: string, command: string, output: string): void {
  readbacks.push({ heading, command, output });
}

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 60_000): Promise<void> {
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
async function capture(name: string): Promise<string> {
  await vscode.commands.executeCommand('notifications.clearAll');
  await sleep(1200);
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), await png());
  return file;
}
async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body });
}
function tabLabels(): string[] {
  return vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label);
}

suite('Sling preview demo', function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-sling-preview-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(2000);
  });

  test('1. the epic, with a blocker edge and a [review] criterion among its children', async () => {
    await vscode.commands.executeCommand('beadweaver.spotlightEpic', EPIC);
    await sleep(1000);
    await step(
      'An epic with three children: one blocked, one with a [review] criterion',
      '01-epic-graph',
      `\`${EPIC}\` has three open children. \`${BLOCKED}\` (Comment thread UI) depends on \`demo-cmt-a\` (Comment data model); \`demo-cmt-c\` (Resolve and reopen a thread) carries a \`[review]\` criterion. This is the graph the preview's start order should match.`,
    );
  });

  test('2. Sling Epic... opens the preview; nothing launches', async () => {
    await vscode.commands.executeCommand('beadweaver.slingEpic', EPIC);
    await until(`the "${PREVIEW_TAB_LABEL}" tab`, () => tabLabels().includes(PREVIEW_TAB_LABEL));
    await step(
      "Sling Epic...'s preview: start order, [review] count, cap and the estimate",
      '02-preview',
      `Clicking Sling Epic… no longer launches anything: it opens this preview first. \`demo-cmt-a\` and \`demo-cmt-c\` are Tier 0 (nothing blocks them); \`${BLOCKED}\` is Tier 1, waiting on \`demo-cmt-a\` -- the same edge from the graph above. One \`[review]\` criterion is counted. The estimate states its basis ("based on 2 merged beads") rather than a bare number.`,
    );
    const before = await show(BLOCKED);
    assert.strictEqual(before.status, 'open');
    assert.ok(!(before.labels ?? []).includes('dispatch-running'), `${BLOCKED} must still be untouched: the preview is not a launch`);
    readback(`${BLOCKED}: untouched by opening the preview`, `bd show ${BLOCKED} --json  (status, labels)`, JSON.stringify({ status: before.status, labels: before.labels ?? [] }));
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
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
      '# Demo: Sling preview',
      '',
      '> **Nothing here is scripted but the bead data.** The epic, its children and the two merged-bead',
      '> fixtures are seeded with plain `bd create`; Sling Epic…, the preview panel and its estimate are',
      '> the real extension acting on a real bd store in the disposable `bw-demo` ([docs/testing.md](../../testing.md)).',
      '',
      `Generated by \`npm run demo:sling-preview\` on ${new Date().toISOString().slice(0, 10)} from a freshly reset \`bw-demo\`.`,
      '',
      '## What a user can now do',
      '',
      'Sling Epic… used to launch every open child at once, sight unseen. It now opens a preview first: the children',
      'in the order they will actually start (blockers before what they block), how many of them have a `[review]`',
      "criterion a human will still have to approve at Merge, the concurrent-session cap, and an estimate of what the",
      'whole stack will cost -- wall-clock, retries, tokens and dollars -- drawn from this project\'s own merged beads,',
      'always naming how many beads that estimate is based on. Confirm calls the same Sling Epic it always did;',
      'Cancel closes the tab and launches nothing.',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    lines.push('## Read-back from bd', '');
    for (const r of readbacks) {
      lines.push(`**${r.heading}**`, '', `\`${r.command}\``, '', '```', r.output, '```', '');
    }
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
