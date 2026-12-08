/**
 * The Active Beads freshness demo (bw-qkja, epic bw-uevc), driven inside the extension host by
 * scripts/demo/run-active-beads-fresh-demo.js. One bead is taken through In session, Verifying, Ready to merge and merged
 * with cleanup pending by changing its labels with `bd` (the store, as the dispatcher would). After each change the test
 * reads the Active Beads rows from the window's own DOM over its DevTools port -- no reload, no Refresh command -- and
 * asserts the row shows the new state within FRESH_MS and that the bead is listed once. Frames are captured throughout
 * for the recording the runner turns into recording.mp4. Writes docs/demos/active-beads-fresh/ (screenshots + walkthrough.md).
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const BEAD = process.env.BW_DEMO_BEAD ?? '';
const SESSION = process.env.BW_DEMO_SESSION ?? '';
/** The most a row may lag the store change (the criterion: within 5 seconds). */
const FRESH_MS = 5000;

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];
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

/** The text of every sidebar tree row that is about the bead, as the window shows it right now (read from the page's DOM). */
async function beadRows(): Promise<string[]> {
  const { result } = await cdp('Runtime.evaluate', {
    expression: `(() => {
      // Only the Active Beads pane: other panes list the same bead (a second row there is not a duplicate in this pane).
      const pane = Array.from(document.querySelectorAll('.part.sidebar .pane')).find((p) => /Active Beads/i.test((p.querySelector('.pane-header') || {}).textContent || ''));
      if (!pane) return [];
      // Open every collapsed group (Done starts collapsed) so each bead's row is on screen.
      pane.querySelectorAll('.monaco-list-row[aria-expanded="false"] .monaco-tl-twistie').forEach((t) => t.click());
      return Array.from(pane.querySelectorAll('.monaco-list-row')).map((r) => (r.getAttribute('aria-label') || '') + ' | ' + (r.textContent || '')).filter((t) => t.includes(${JSON.stringify(BEAD)}) || t.includes('Freshness check')); })()`,
    returnByValue: true,
  });
  return result.value as string[];
}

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

async function hold(ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await maybeFrame();
    await sleep(250);
  }
}

/** Polls the rows until one matches `want`; returns the ms it took, and the rows. Throws on timeout. */
async function waitForRow(want: RegExp, ms: number): Promise<{ took: number; rows: string[] }> {
  const t0 = Date.now();
  let rows: string[] = [];
  while (Date.now() - t0 < ms) {
    try {
      rows = await beadRows();
      if (rows.some((r) => want.test(r))) {
        return { took: Date.now() - t0, rows };
      }
    } catch {
      // the window is busy: try again
    }
    await maybeFrame();
    await sleep(250);
  }
  const { result } = await cdp('Runtime.evaluate', {
    expression: `JSON.stringify({ sidebar: !!document.querySelector('.part.sidebar'), rows: Array.from(document.querySelectorAll('.monaco-list-row')).map((r) => (r.getAttribute('aria-label') || '') + ' | ' + (r.textContent || '')).slice(0, 40) })`,
    returnByValue: true,
  });
  const stored = JSON.parse(bd('show', BEAD, '--json'));
  const b = Array.isArray(stored) ? stored[0] : stored;
  throw new Error(`the row did not match ${want} within ${ms} ms; rows: ${JSON.stringify(rows)}; store: ${b.status} ${JSON.stringify(b.labels)} ${JSON.stringify(b.metadata)}; page: ${result.value}`);
}

async function step(title: string, name: string, want: RegExp, body: string, change: () => void): Promise<void> {
  change();
  const { took, rows } = await waitForRow(want, 60_000);
  assert.ok(took <= FRESH_MS, `${title}: the row took ${took} ms to follow the store change (limit ${FRESH_MS} ms)`);
  await hold(2500); // let the state sit on screen in the recording
  rows.splice(0, rows.length, ...(await beadRows()));
  assert.strictEqual(rows.length, 1, `${BEAD} must be listed once, found ${rows.length}: ${JSON.stringify(rows)}`);
  assert.ok(want.test(rows[0]), `the row still shows ${want} after settling: ${rows[0]}`);
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), await screenshotPng());
  steps.push({ title, shot: file, body: `${body}\n\n- Row appeared ${took} ms after the store change (limit ${FRESH_MS} ms), no reload, no Refresh.\n- Rows for \`${BEAD}\` in the pane: ${rows.length}\n- Row text read from the window: \`${rows[0].replace(/\s+/g, ' ').trim()}\``, });
}

suite('Active Beads follows a bead with no reload (bw-qkja)', function () {
  this.timeout(240_000);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT && BEAD, 'run through scripts/demo/run-active-beads-fresh-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await hold(4000);
  });

  test('the row follows each store change and the bead is listed once', async () => {
    await step('In session', '01-in-session', /Running|Working/, 'The bead is claimed and its session is running (`dispatch-running`).', () => {
      bd('update', BEAD, '--status', 'in_progress', '--add-label', 'dispatch-running', '--set-metadata', `claude_session_id=${SESSION}`, '--set-metadata', `dispatch_session=${SESSION}`, '--set-metadata', `git_worktree_path=${DEMO}`);
    });
    await step('Verifying', '02-verifying', /Verifying/, 'The session handed off; the check is running (`dispatch-verifying`).', () => {
      bd('update', BEAD, '--remove-label', 'dispatch-running', '--add-label', 'dispatch-verifying');
    });
    await step('Ready to merge', '03-ready-to-merge', /Ready to merge/, 'The check passed (`dispatch-needs-merge`).', () => {
      bd('update', BEAD, '--remove-label', 'dispatch-verifying', '--add-label', 'dispatch-needs-merge');
    });
    await step('Merged, cleanup pending', '04-merged-cleanup-pending', /Cleanup|Retry cleanup|cleanup/i, 'The bead merged (closed, `merged_commit` set) and its worktree cleanup is pending (`dispatch-cleanup-pending`): one Done row, not a warning row and a landed row.', () => {
      // The merge queue's own order (mergeBatch.ts finish): merged_commit, close, then the label swap on the closed bead.
      bd('update', BEAD, '--set-metadata', 'merged_commit=abc1234');
      bd('close', BEAD, '--reason', 'merged');
      bd('update', BEAD, '--remove-label', 'dispatch-needs-merge', '--add-label', 'dispatch-cleanup-pending');
    });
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
      '# Demo: Active Beads follows a bead to Ready to merge and Done with no reload (bw-qkja)',
      '',
      '> **What is scripted:** the store changes (`bd update` of the `dispatch-*` labels, as the dispatcher writes them) and no session runs.',
      '> The extension, its Active Beads tree and the window are real; the rows are read from the window\'s own DOM, not from the extension API.',
      '',
      `Generated by \`npm run demo:active-beads-fresh\` on ${new Date().toISOString().slice(0, 10)} in an isolated demo workspace. Recording: [recording.mp4](recording.mp4).`,
      '',
      '**For the reviewer ([review] criterion 2):** judge that each row changes shortly after the store does, and that no bead appears twice.',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
