/**
 * The Lite v0 demo, driven inside the extension host (run by scripts/demo/run-lite-v0.js, which
 * resets bw-demo and points beadweaver.lite.sessionCommand at scripts/demo/fake-session.js).
 * Each step runs the real Beadweaver command, waits for bd to show the result, and captures the
 * window through its own DevTools protocol (Page.captureScreenshot). The last step writes
 * docs/demos/lite-v0/walkthrough.md from what was observed.
 */

import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import type { BeadweaverApi } from '../../extension';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node (as scripts/dispatch/handoff.js does). */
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
  notes?: string;
  metadata?: Record<string, unknown>;
  close_reason?: string;
}

function show(id: string): Shown {
  const v = JSON.parse(bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}

async function until(what: string, pred: () => boolean, ms = 180_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (pred()) {
        return;
      }
    } catch {
      // bd briefly locked by a concurrent write: try again
    }
    await sleep(1500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const hasLabel = (id: string, label: string) => (show(id).labels ?? []).includes(label);

/** The workbench window's own capture, over the DevTools protocol the runner opened. */
async function capture(name: string): Promise<string> {
  await sleep(2500); // let views re-render after the last write
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const page = list.find((t) => t.type === 'page' && /workbench/.test(t.url));
  assert.ok(page, 'no workbench page on the debugging port');
  const WS = (globalThis as unknown as { WebSocket: new (url: string) => any }).WebSocket;
  const ws = new WS(page.webSocketDebuggerUrl);
  const data: string = await new Promise((resolve, reject) => {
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
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, 'base64'));
  return file;
}

async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body });
}

suite('Lite v0 demo', function () {
  let api: BeadweaverApi;

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-lite-v0.js');
    const ext = vscode.extensions.getExtension<BeadweaverApi>('george-holt.beadweaver');
    assert.ok(ext);
    api = await ext.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
  });

  test('1. the queue, before anything runs', async () => {
    api.openDispatch();
    await step(
      'The ready queue',
      '01-queue',
      'bw-demo freshly seeded: four ready beads, ranked. `demo-readme` has no acceptance criteria, so it is listed but flagged rather than dispatchable.',
    );
  });

  test('2. sling two beads', async () => {
    await vscode.commands.executeCommand('beadweaver.slingBatch', ['demo-shout', 'demo-lang']);
    assert.ok(hasLabel('demo-shout', 'dispatch-running') || hasLabel('demo-shout', 'dispatch-needs-merge'));
    await step(
      'Sling two beads at once',
      '02-slung',
      'Beadweaver: Sling (batch) on `demo-shout` and `demo-lang`. Each gets `dispatch-running` and its own session terminal. Here the terminal runs the scripted session, not Claude.',
    );
  });

  test('3. verify sorts the finished sessions: one needs a merge, one asks a question', async () => {
    await until('demo-shout dispatch-needs-merge', () => hasLabel('demo-shout', 'dispatch-needs-merge'));
    await until('demo-lang dispatch-needs-input', () => hasLabel('demo-lang', 'dispatch-needs-input'));
    api.openInbox();
    await step(
      'Verify runs when a session ends',
      '03-inbox',
      'When each session ended, verify read its handoff, checked evidence for every acceptance criterion and reran `python -m pytest -q` in the worktree. `demo-shout` passed and waits for a human merge (`dispatch-needs-merge`); `demo-lang` asked a question (`dispatch-needs-input`) and appears in the attention inbox.',
    );
  });

  test('4. answer the question in the inbox and relaunch', async () => {
    const inbox = api.openInbox();
    await inbox.handleMessage({ type: 'answer', id: 'demo-lang', text: 'English, Spanish and French; use a --lang flag.' });
    await until('the answer in demo-lang notes', () => /--lang flag/.test(show('demo-lang').notes ?? ''));
    await step('Answer from the inbox', '04-answered', 'The answer typed into the inbox is appended to the notes of `demo-lang`, where the next session reads it.');
    await vscode.commands.executeCommand('beadweaver.relaunchBead', 'demo-lang');
    await until('demo-lang dispatch-needs-merge after the answer', () => hasLabel('demo-lang', 'dispatch-needs-merge'));
    await step('Relaunch with the answer', '05-relaunched', 'Relaunch starts a new session for `demo-lang`; it finds the answer, finishes, and verify moves it to `dispatch-needs-merge`.');
  });

  test('5. a human merges; the merge watcher closes the bead', async () => {
    const r = spawnSync('git', ['merge', '--ff-only', 'bead/demo-shout'], { cwd: DEMO, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    // The merge watcher runs only when the bead snapshot changes (src/extension.ts, source.onDidChange), and a
    // bare git merge changes no bead. Until it also watches git, the human's note on the bead is what wakes it.
    bd('update', 'demo-shout', '--append-notes', 'Merged into main.');
    await until('demo-shout closed by the merge watcher', () => show('demo-shout').status === 'closed');
    await step(
      'Merge, and the bead closes itself',
      '06-merged',
      `The human merges \`bead/demo-shout\` into \`main\` (here: \`git merge --ff-only\`) and notes it on the bead. The merge watcher sees the branch reach \`main\` and closes the bead: "${show('demo-shout').close_reason ?? ''}". Known gap: the watcher runs on a bead change, so a merge with no bead write is not noticed until the next one; the demo's note is that write.`,
    );
  });

  test('6. a bead without acceptance criteria is refused', async () => {
    await vscode.commands.executeCommand('beadweaver.launchBead', 'demo-readme');
    const labels = show('demo-readme').labels ?? [];
    assert.ok(!labels.some((l) => l.startsWith('dispatch-')), `demo-readme was dispatched: ${labels.join(', ')}`);
    await step(
      'No acceptance criteria, no launch',
      '07-refused',
      'Slinging `demo-readme` is refused before any label or terminal: a bead with no acceptance criteria cannot be verified, so it goes to the human instead.',
    );
  });

  suiteTeardown(() => {
    if (!OUT || steps.length === 0) {
      return;
    }
    const lines = [
      '# Demo: Lite v0 — dispatch beads to sessions from VS Code',
      '',
      '> **Real Claude sessions are replaced by a scripted one.** Every session in this walkthrough is',
      '> `scripts/demo/fake-session.js`, set through `beadweaver.lite.sessionCommand`: it makes the',
      '> worktree, commits a placeholder file and writes a handoff (one `done`, one `needs-input`), but',
      '> does no real work. Everything else — sling, verify, the inbox, relaunch, the merge watcher,',
      '> eligibility — is the real extension acting on a real bd store. One manual run with live Claude',
      '> sessions remains the Lite v0 gate.',
      '',
      `Generated by \`npm run demo:lite-v0\` on ${new Date().toISOString().slice(0, 10)} from a freshly reset \`bw-demo\` (see [docs/testing.md](../../testing.md)), with no human input.`,
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
