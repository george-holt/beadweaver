/**
 * The epic bw-tfwx demo (bw-tfwx.17), driven inside the extension host by scripts/demo/run-validation-loop-demo.js.
 *
 * Customer problem shown solved: a user who delegates work has checks that only run on GitHub CI, and today pushes the bead branch
 * by hand, prompts the agent to read CI after each run, and cannot tell a failure the bead caused from one already red on main.
 * Three scripted beads run against a stand-in for GitHub (scripts/demo/fake-gh.js), and the user presses Start and nothing else:
 *   - vl-windows: breaks only on Windows. The agent asks for the Windows run, sees one job red, fixes it, asks again, green.
 *   - vl-inherited: its only red test is already red on main. Beadweaver says "no new failures"; the session is never resumed.
 *   - vl-stuck: the fix fails with the same cause. The loop stops and the bead waits in Needs You, with the reason.
 * Every outcome is read back from the bead store and its journal. Writes README.md and screenshots/ (and the frames the runner encodes).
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
const WINDOWS = 'demo-vl-windows';
const INHERITED = 'demo-vl-inherited';
const STUCK = 'demo-vl-stuck';
const ALL = [WINDOWS, INHERITED, STUCK];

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

/** The `validation` events of a bead's journal (`bw-event {json}` comments, src/dispatch/events.ts), oldest first. */
interface ValidationEvent {
  kind: string;
  edge?: string;
  validation?: string;
  state?: string;
  stop?: string;
  failing?: string[];
  detail?: string;
  reason?: string;
  cause?: string;
  commit?: string;
}
async function journal(id: string): Promise<ValidationEvent[]> {
  // Validation events are kept locally, one file per bead (src/backend/localEvents.ts); any that reached the store are comments.
  const file = path.join(DEMO, '.beads', 'bw-events', `${id}.jsonl`);
  const local = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const stored = (JSON.parse(await bd('comments', id, '--json')) as { text?: string }[]).map((r) => r.text ?? '');
  const out: ValidationEvent[] = [];
  for (const line of [...stored, ...local]) {
    try {
      const e = JSON.parse(line.startsWith('bw-event ') ? line.slice('bw-event '.length) : line) as ValidationEvent;
      if (e.kind === 'validation') {
        out.push(e);
      }
    } catch {
      // not an event
    }
  }
  return out;
}
const results = async (id: string) => (await journal(id)).filter((e) => e.edge === 'result');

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

/** Scripted sessions that were *launched* (one line each, from fake-claude.js's shared log); a resume prints fake-session's quoted line instead. */
function sessionLog(): string {
  const dir = path.join(OUT, 'sessions'); // one log file per session (two sessions appending to one file collide on Windows)
  return fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n') : '';
}
const resumes = (id: string): number => sessionLog().split(/\r?\n/).filter((l) => l.includes(`${id}: standing in for claude "/bw-dispatch`)).length;

const verifyChecks = async (id: string): Promise<{ name: string; ok: boolean; detail?: string }[]> => {
  const raw = await metaText(id, 'verify');
  return raw === '' ? [] : (JSON.parse(raw).checks ?? []);
};

suite('Validation loop demo (bw-tfwx.17)', function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-validation-loop-demo.js');
    const ext = vscode.extensions.getExtension('Beadweaver.beadweaver');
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

  test('1. three beads, ready; the user presses Start and nothing else', async () => {
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step(
      'Three beads, ready',
      '01-before',
      `\`${WINDOWS}\` (a path-reading bug that only breaks on Windows), \`${INHERITED}\` (a rename) and \`${STUCK}\` (an index that rebuilds wrongly) are ready. The project's Merge gate **requires** the \`windows-ci\` validation, which only runs on GitHub CI, and lets an agent ask for it earlier. Nothing is pushed by the user from here on, and nobody types a prompt.`,
    );
    await vscode.commands.executeCommand('beadweaver.startBatch', ALL);
  });

  test('2. the agent asks for the Windows run, sees a red job on another operating system, and Beadweaver tells it what failed', async () => {
    await until(`${WINDOWS}: the first request fails`, async () => (await results(WINDOWS)).some((r) => r.state === 'failed'), 240_000);
    const first = (await results(WINDOWS)).find((r) => r.state === 'failed')!;
    assert.ok((first.failing ?? []).some((t) => /drive-letter/.test(t)), `the red test is not named: ${JSON.stringify(first)}`);
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step(
      `${WINDOWS}: the Windows job is red`,
      '02-windows-red',
      `\`${WINDOWS}\` asked Beadweaver for \`windows-ci\` itself. Beadweaver pushed the bead's branch (the session cannot push), watched the run and told the agent: Linux passed, **the Windows job failed**, and the failing test is \`${first.failing?.[0]}\`. The user did nothing: no push, no "check CI" prompt.`,
    );
    readback(`${WINDOWS}: the first request's result`, `bd comments ${WINDOWS} --json  (the validation events)`, JSON.stringify(first));
  });

  test('3. it fixes it and asks again, and the Windows run is green', async () => {
    await until(`${WINDOWS}: the second request passes`, async () => (await results(WINDOWS)).some((r) => r.state === 'passed'), 240_000);
    const all = await journal(WINDOWS);
    const asked = all.filter((e) => e.edge === 'requested');
    assert.strictEqual(asked.length, 2, `two requests expected: ${JSON.stringify(asked)}`);
    assert.ok(asked[1].cause, 'the second request says what the cause was');
    readback(`${WINDOWS}: the second request says what broke`, `bd comments ${WINDOWS} --json  (the second requested event)`, JSON.stringify(asked[1]));
  });

  test('4. the Windows bead reaches Ready to merge with the user doing nothing', async () => {
    await until(`${WINDOWS} Ready to merge`, () => hasLabel(WINDOWS, 'dispatch-needs-merge'), 360_000);
    assert.strictEqual(resumes(WINDOWS), 0, `${WINDOWS}'s session was resumed`);
    // verify names the reuse in whichever check carries it (the rerun check, or ci when it ran nothing local)
    const ci = (await verifyChecks(WINDOWS)).find((c) => /reused.*windows-ci/.test(c.detail ?? ''));
    assert.ok(ci?.ok, `no verify check reused the agent's run: ${JSON.stringify(await verifyChecks(WINDOWS))}`);
    await vscode.commands.executeCommand('beadweaver.openDispatch');
    await sleep(3000);
    await step(
      `${WINDOWS}: Ready to merge`,
      '03-windows-ready',
      `The fix is green on both operating systems, so verify did not push or wait again: it **reused** the run the agent already got for this exact code (${ci?.detail}). \`${WINDOWS}\` is **Ready to merge**: the user pressed Start and now presses Merge.`,
    );
    readback(`${WINDOWS}: verify's GitHub CI check`, `bd show ${WINDOWS} --json  (metadata.verify.checks ci)`, JSON.stringify(ci));
  });

  test('5. a failure already red on main is handled without waking the agent', async () => {
    await until(`${INHERITED} Ready to merge`, () => hasLabel(INHERITED, 'dispatch-needs-merge'), 360_000);
    const ci = (await verifyChecks(INHERITED)).find((c) => /windows-ci/.test(c.detail ?? ''));
    assert.ok(ci?.ok, `no verify check names windows-ci: ${JSON.stringify(await verifyChecks(INHERITED))}`);
    assert.match(ci?.detail ?? '', /no new failures/, `the check does not read "no new failures": ${ci?.detail}`);
    assert.match(ci?.detail ?? '', /clock: formats midnight/, 'the check names the failure that is already red');
    assert.strictEqual(resumes(INHERITED), 0, `${INHERITED}'s session was resumed`);
    assert.ok(!(await dispatchLabels(INHERITED)).includes('dispatch-failed'), `${INHERITED} reads failed`);
    assert.strictEqual((await journal(INHERITED)).length, 0, 'the agent never asked: nothing in its validation journal');
    await vscode.commands.executeCommand('beadweaver.openDispatch');
    await sleep(3000);
    await step(
      `${INHERITED}: red on Windows, but no new failures`,
      '04-inherited-ready',
      `\`${INHERITED}\`'s Windows job was red, on \`clock: formats midnight on a 12-hour locale\` , the same test that is already failing on \`main\`'s latest run. Beadweaver compared the two and read **no new failures**; the bead is Ready to merge and its session was never woken (verify's check: ${ci?.detail}).`,
    );
    readback(`${INHERITED}: verify's GitHub CI check`, `bd show ${INHERITED} --json  (metadata.verify.checks ci)`, JSON.stringify(ci));
  });

  test('6. a fix that fails with the same cause stops the loop and the user is asked, with the reason', async () => {
    await until(`${STUCK} waiting on the user`, () => hasLabel(STUCK, 'dispatch-waiting'), 480_000);
    assert.strictEqual(await metaText(STUCK, 'waiting_reason'), 'loop-stopped');
    const reason = await metaText(STUCK, 'failure_reason');
    assert.match(reason, /same cause/, `no reason on ${STUCK}: ${reason}`);
    const all = await journal(STUCK);
    const stop = all.find((e) => e.edge === 'stop');
    assert.strictEqual(stop?.stop, 'repeated-cause', JSON.stringify(all));
    assert.strictEqual((await results(STUCK)).filter((r) => r.state === 'failed').length, 2, 'two real failed rounds, then the loop stopped (no third run)');
    assert.ok(!(await dispatchLabels(STUCK)).includes('dispatch-failed'));
    await vscode.commands.executeCommand('beadweaver.openDispatch');
    await sleep(3000);
    await step(
      `${STUCK}: stopped, waiting on the user, with the reason`,
      '05-stuck-waiting',
      `\`${STUCK}\`'s first try failed, the agent fixed it and asked again, and the fix **failed with the same cause**. The loop stopped instead of spending a third run: the bead shows in Needs You as **Waiting on you · Validation loop stopped** with the reason, "${reason}". It did not keep retrying and it is not marked failed.`,
    );
    await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
    await step(`${STUCK} in the sidebar`, '06-stuck-sidebar', 'The same bead in the Active Beads sidebar: waiting on the user.');
    readback(`${STUCK}: why it stopped`, `bd show ${STUCK} --json  (labels, metadata.waiting_reason, metadata.failure_reason)`, JSON.stringify({ labels: await dispatchLabels(STUCK), waiting_reason: 'loop-stopped', failure_reason: reason }));
    readback(`${STUCK}: the stop in its journal`, `bd comments ${STUCK} --json  (the stop event)`, JSON.stringify(stop));
  });

  teardown(async function () {
    if (this.currentTest?.state === 'failed') {
      try {
        fs.writeFileSync(path.join(OUT, 'failure.png'), await png());
        const state: Record<string, unknown> = {};
        for (const id of ALL) {
          const sh = await show(id);
          state[id] = { status: sh.status, labels: sh.labels, metadata: sh.metadata, journal: await journal(id) };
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
      '# Demo: a bead validates itself on GitHub CI',
      '',
      '**The customer problem.** A user who delegates work has checks that only run on GitHub CI. Today they push the bead branch by hand, prompt the agent to read CI after each run, and cannot tell a failure the bead caused from one already red on the target.',
      '',
      '**What changed.** The agent asks Beadweaver for the validation it needs (`bw validate`); Beadweaver pushes the bead\'s own branch, watches the run, and tells the agent which job and test failed. The agent fixes and asks again. A failure already red on `main` is not the bead\'s, so it does not wake the agent. When a fix fails with the same cause, the loop stops and the user is asked, with the reason. This demo runs three beads through that, and the user presses Start and nothing else.',
      '',
      '> **GitHub and the sessions are stand-ins; everything around them is real.** `gh` is `scripts/demo/fake-gh.js` (a run starts when a bead-branch commit reaches a bare repository that stands for origin, and its jobs finish on the clock), and `claude` is `scripts/demo/fake-claude.js`, whose sessions call the real `bw validate`. The push, the polling, the comparison with `main`, the loop\'s limits, verify and the cockpit are the real product on a real bead store in a disposable workspace ([docs/testing.md](../../testing.md)); `BEADWEAVER_HOME` is a scratch directory.',
      '',
      `Generated by \`npm run demo:capture -- validation-loop\` on ${new Date().toISOString().slice(0, 10)}. Recording: recording.mp4 (open it in VLC).`,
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
