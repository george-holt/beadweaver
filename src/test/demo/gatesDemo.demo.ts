/**
 * The epic bw-uvke demo (bw-uvke.16), driven inside the extension host by scripts/demo/run-gates-demo.js.
 *
 * Customer problem shown solved: a user who delegates to agents could not see where work is checked, or change how strictly.
 * The window opens the Gates page (the lifecycle and the team's policy: bugs in docs/** merge automatically, kit/hooks/**
 * needs the user before launch, decisions are reviewed after merge), then three scripted beads run:
 *   - demo-docs (a bug in docs/**): the Merge gate is automatic, so it lands and closes with no human;
 *   - demo-kit (kit/hooks/**): held at the Launch gate until Approve launch, then it starts;
 *   - demo-decision (adds a decision entry): lands with no human, then waits in Needs You under Review.
 * Every outcome is read back from the bead store. Writes README.md and screenshots/ (and the frames the runner encodes).
 */

import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const FRAME_EVERY_MS = 500;
const DOCS = 'demo-docs';
const KIT = 'demo-kit';
const DECISION = 'demo-decision';

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];
const readbacks: { heading: string; command: string; output: string }[] = [];
let frameNo = 0;
let recording = false;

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
  close_reason?: string;
  metadata?: Record<string, unknown>;
}
async function show(id: string): Promise<Shown> {
  const v = JSON.parse(await bd('show', id, '--json'));
  return Array.isArray(v) ? v[0] : v;
}
const hasLabel = async (id: string, label: string) => ((await show(id)).labels ?? []).includes(label);
const dispatchLabels = async (id: string) => ((await show(id)).labels ?? []).filter((l) => l.startsWith('dispatch-'));
const metaText = async (id: string, key: string): Promise<string> => {
  const v = (await show(id)).metadata?.[key];
  return v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
};
function readback(heading: string, command: string, output: string): void {
  readbacks.push({ heading, command, output });
}

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 100_000): Promise<void> {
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
  await sleep(1500);
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), await png());
  return file;
}
async function step(title: string, name: string, body: string): Promise<void> {
  steps.push({ title, shot: await capture(name), body });
}

/** The one-time first-session disclosure is a modal VS Code refuses while hosting a test run: answered Continue. */
function acknowledgeFirstSessionPolicy(): void {
  const win = vscode.window as unknown as { showWarningMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: string, ...rest: any[]) =>
    /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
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
  throw new Error(`no webview among ${list.map((x) => `${x.type}:${x.url.slice(0, 40)}`).join(', ')} matches ${marker}`);
}

suite('Gates demo (bw-uvke.16)', function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-gates-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    acknowledgeFirstSessionPolicy();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    recording = true;
    void recordFrames();
    await sleep(2000);
  });

  test('1. the Gates page: today\'s lifecycle and the policy the team set', async () => {
    await vscode.commands.executeCommand('beadweaver.showGates');
    await until('the Gates page', () => inWebview<boolean>('document_.querySelector("select")', 'true'), 60_000);
    for (let i = 0; i < 3; i++) {
      await vscode.commands.executeCommand('workbench.action.zoomOut');
    }
    await sleep(2000);
    const text = await inWebview<string>('document_.querySelector("select")', 'document.body.innerText');
    assert.ok(/project/i.test(text), `the Gates page shows no project-layer value:\n${text.slice(0, 600)}`);
    await step(
      'Open Gates: where work is checked, and the policy the team set',
      '01-gates-page',
      "`Beadweaver: Show Gates` draws the path a bead takes, stage by stage, and under Plan, Launch, Merge and Landed the *effective policy*: who checks, how strictly, and which layer each value came from (*team* is the policy committed to `main`). Here the team set three rules: a bug in `docs/**` merges automatically; anything in `kit/hooks/**` needs a person before it starts and before it merges; decisions are reviewed after they merge.",
    );
    const picked = await inWebview<boolean>(
      'document_.querySelector(\'option[value="area:kit-hooks"]\')',
      "(() => { const s = document.querySelector('select'); s.value = 'area:kit-hooks'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()",
    );
    assert.ok(picked);
    await sleep(3000);
    await step('The same page for one area: kit/hooks', '02-area-kit-hooks', 'Choosing the `kit-hooks` area shows that area alone: its rules apply (a person before launch, a person before merge), so a user sees what a change there will meet before delegating it.');
    for (let i = 0; i < 3; i++) {
      await vscode.commands.executeCommand('workbench.action.zoomIn');
    }
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('2. three beads: a docs bug and a decision start, the kit bead is held at launch', async () => {
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step('Three beads, ready', '03-before', `\`${DOCS}\` (a bug in \`docs/**\`), \`${KIT}\` (a change under \`kit/hooks/\`) and \`${DECISION}\` (adds a decision entry) are ready. All three are started the same way.`);
    await vscode.commands.executeCommand('beadweaver.startBatch', [DOCS, DECISION]);
    await vscode.commands.executeCommand('beadweaver.startBatch', [KIT]);
    await sleep(4000);
    assert.deepStrictEqual(await dispatchLabels(KIT), [], `${KIT} must not start before its launch is approved`);
    assert.strictEqual(await metaText(KIT, 'git_branch'), '', `${KIT} has a branch: it started`);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step(
      `${KIT} waits for you before it starts`,
      '04-launch-held',
      `Start was pressed on all three. \`${KIT}\` is in the \`kit-hooks\` area, whose Launch gate is *approval before*, so it did not start: it is in Needs You as **Waiting on you · Launch approval**, with no branch and no session. The other two started.`,
    );
    readback(`${KIT}: held, not started`, `bd show ${KIT} --json  (labels, metadata.git_branch)`, JSON.stringify({ dispatch_labels: await dispatchLabels(KIT), git_branch: null }));
  });

  test('3. the docs bug merges with no human', async () => {
    await until(`${DOCS} closed`, async () => (await show(DOCS)).status === 'closed', 420_000);
    const decision = JSON.parse(await metaText(DOCS, 'gate_decision'));
    assert.strictEqual(decision.mode, 'automatic', `${DOCS}: gate_decision ${JSON.stringify(decision)}`);
    assert.strictEqual(await metaText(DOCS, 'review_approval'), '', `${DOCS} was approved by a person`);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step(
      `${DOCS} merged and closed with no human`,
      '05-docs-merged',
      `\`${DOCS}\` passed verify, the Merge gate for a bug in \`docs/**\` is *automatic*, so it went straight to the merge queue: no Ready to merge, no Merge button. \`gate_decision\` on the bead records the mode and the rule, so why it merged unattended can be traced.`,
    );
    readback(`${DOCS}: the Merge gate's decision`, `bd show ${DOCS} --json  (metadata.gate_decision)`, JSON.stringify(decision));
    const s = await show(DOCS);
    readback(`${DOCS}: closed, no review_approval`, `bd show ${DOCS} --json  (status, close_reason)`, JSON.stringify({ status: s.status, close_reason: s.close_reason }));
  });

  test('4. the decision lands, then waits in Needs You under Review', async () => {
    await until(`${DECISION} in Review`, () => hasLabel(DECISION, 'dispatch-review'), 420_000);
    const s = await show(DECISION);
    assert.notStrictEqual(s.status, 'closed', `${DECISION} must stay open for review`);
    const decision = JSON.parse(await metaText(DECISION, 'gate_decision'));
    assert.ok(Array.isArray(decision.decisions) && decision.decisions.length === 1, `${DECISION}: no decision entry recorded: ${JSON.stringify(decision)}`);
    assert.ok(await metaText(DECISION, 'merged_commit'), `${DECISION} has no merged_commit: it did not land`);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step(
      `${DECISION} landed and waits in Review`,
      '06-decision-review',
      `\`${DECISION}\` added a decision entry. The team set decisions to *review after merge*, so the bead merged with no human and now waits in Needs You under **Review**: a person reads the decision and says Done or Didn't work. Its commit is already on \`main\`.`,
    );
    readback(`${DECISION}: the decision entry the gate found`, `bd show ${DECISION} --json  (metadata.gate_decision)`, JSON.stringify(decision));
    readback(`${DECISION}: landed, not closed`, `bd show ${DECISION} --json  (status, labels, metadata.merged_commit)`, JSON.stringify({ status: s.status, labels: await dispatchLabels(DECISION), merged_commit: await metaText(DECISION, 'merged_commit') }));
  });

  test('5. Approve launch lets the kit bead start', async () => {
    await vscode.commands.executeCommand('beadweaver.approveLaunchBead', KIT);
    await until('the launch approval', async () => (await metaText(KIT, 'gate_approval')) !== '', 60_000);
    const approval = JSON.parse(await metaText(KIT, 'gate_approval'));
    const one = Array.isArray(approval) ? approval[0] : approval;
    assert.strictEqual(one.gate, 'launch');
    assert.ok(one.by && one.at);
    await vscode.commands.executeCommand('beadweaver.startBatch', [KIT]);
    await until(`${KIT} Ready to merge`, () => hasLabel(KIT, 'dispatch-needs-merge'), 420_000);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step(
      `Approve launch, and ${KIT} runs`,
      '07-kit-approved',
      `**Approve launch** on the held row records who approved and when (\`gate_approval\`), then Start launches the bead. Its Merge gate is also *approval before*, so it ends at **Ready to merge** for a person, where the other two did not need one.`,
    );
    readback(`${KIT}: the launch approval`, `bd show ${KIT} --json  (metadata.gate_approval)`, JSON.stringify(approval));
    readback(`${KIT}: Ready to merge`, `bd show ${KIT}  (labels)`, (await dispatchLabels(KIT)).join(', '));
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
        const state: Record<string, unknown> = {};
        for (const id of [DOCS, KIT, DECISION]) {
          const sh = await show(id);
          state[id] = { status: sh.status, labels: sh.labels, metadata: sh.metadata };
        }
        fs.writeFileSync(path.join(OUT, 'failure.json'), JSON.stringify(state, null, 2));
      } catch {
        // best effort
      }
    }
  });

  suiteTeardown(() => {
    recording = false;
    if (!OUT || steps.length === 0) {
      return;
    }
    const lines = [
      '# Demo: see where your work is checked, and choose how strictly',
      '',
      '**The customer problem.** A user who delegates work to agents could not see where that work is checked on its way to `main`, and could not change how strictly. Every bead met the same checkpoints; "this part merges on its own" and "this part needs me before it starts" could not be said.',
      '',
      '**What changed.** The Gates page shows each checkpoint and the policy in force, with the layer each value came from. The team sets a policy per area and bead type, and the product follows it: a gate can be *approval before*, *review after*, *sampled* or *automatic*. This demo sets "bugs in `docs/**` merge automatically; `kit/hooks/**` needs me before launch; decisions are reviewed after merge", runs three beads, and shows each meeting a different outcome.',
      '',
      '> **The sessions are scripted; everything around them is real.** `claude` is a stand-in first on `PATH` (`scripts/demo/fake-claude.js`), each bead commits one file and hands off `done`. The policy is committed to the demo repository as `.beadweaver/settings.json` (the team layer, read from the landed tree) rather than typed into the Gates editor, which [bw-uvke.6](../bw-uvke.6/) shows; `BEADWEAVER_HOME` is a scratch directory. Verify, the Merge gate, the merge queue, Launch approval and Review are the real extension acting on a real bead store in a disposable workspace ([docs/testing.md](../../testing.md)).',
      '',
      `Generated by \`npm run demo:capture -- gates-demo\` on ${new Date().toISOString().slice(0, 10)}. Recording: [recording.mp4](recording.mp4) (open it in VLC; captions are a subtitle track).`,
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', `Screenshot: [${s.shot}](${s.shot})`, '', s.body, ''));
    lines.push('## Read-back from bd', '');
    for (const r of readbacks) {
      lines.push(`**${r.heading}**`, '', `\`${r.command}\``, '', '```', r.output, '```', '');
    }
    fs.writeFileSync(path.join(OUT, 'README.md'), lines.join('\n'));
  });
});
