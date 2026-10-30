/**
 * The "expensive failures caught early" demo (bw-jbnb.12, epic bw-jbnb's user-point-of-view demo), driven inside the
 * extension host by scripts/demo/run-expensive-failures-demo.js. Four scenes, each one of the epic's failure classes
 * shown solved:
 *   1. demo-ask's scripted session hands off needs-input with only a structured decision (no free-text question, as
 *      handoff contract 6 allows): it is a question in Needs You, not Failed (bw-jbnb.1). Its options are quoted from the
 *      bead store: no screen in the window displays a needs-input decision's options yet;
 *   2. Sling on demo-human, labelled human-only, is refused with the reason (bw-jbnb.9);
 *   3. demo-runaway's scripted session keeps running, its transcript cost climbing past beadweaver.lite.spendAlertUsd:
 *      Needs You shows it as Over spend limit with the amount, and its menu offers Stop, which the demo then uses (bw-jbnb.8);
 *   4. the failure-cost and efficiency report, run by the runner read-only against this repo's own history, opened in
 *      the editor (bw-jbnb.10).
 * The only things done to a bead are what a user does in the window (Sling, Stop). The window is captured
 * over the DevTools protocol the runner opened; the Needs You rows, the notifications and the context menu are read
 * from the DOM, and every bead state is read back with `bd show`. Writes docs/demos/expensive-failures/ (screenshots,
 * walkthrough.md, and the frames the runner turns into recording.mp4).
 */

import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const SPEND_ALERT_USD = Number(process.env.BW_DEMO_SPEND_ALERT_USD ?? '5');
const SPEND_STEP_USD = Number(process.env.BW_DEMO_SPEND_STEP_USD ?? '0.1');
const usd = (n: number) => `$${n.toFixed(2)}`;
const FRAME_EVERY_MS = 500;
const ASK = 'demo-ask';
const HUMAN = 'demo-human';
const RUNAWAY = 'demo-runaway';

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
  // Async with a timeout: a synchronous bd would freeze the extension host that the sessions and the sling run in.
  return new Promise((resolve, reject) => {
    execFile(cmd, [...pre, ...args], { cwd: DEMO, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 << 20 }, (err, stdout, stderr) =>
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
const dispatchLabels = async (id: string) => ((await show(id)).labels ?? []).filter((l) => l.startsWith('dispatch-'));
const metaText = async (id: string, key: string): Promise<string> => {
  const v = (await show(id)).metadata?.[key];
  return v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
};
function readback(heading: string, command: string, output: string): void {
  readbacks.push({ heading, command, output });
}

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 180_000, diagnose?: () => Promise<string>): Promise<void> {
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
  throw new Error(`timed out waiting for ${what}${diagnose ? `\n${await diagnose().catch((e) => String(e))}` : ''}`);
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
async function inPage<T>(expression: string): Promise<T> {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
  return r.result.value as T;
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
/** A screenshot; notifications are cleared first unless the shot is of one (bw-demo has no remote: branch-push warnings are noise). */
async function step(title: string, name: string, body: string, opts: { keepNotifications?: boolean } = {}): Promise<void> {
  if (!opts.keepNotifications) {
    await vscode.commands.executeCommand('notifications.clearAll');
  }
  await sleep(1500);
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), await png());
  steps.push({ title, shot: file, body });
}

/**
 * VS Code refuses modal dialogs while an extension-test run is hosting it, so the one-time "Before Beadweaver starts its
 * first AI session" disclosure (dispatchCommands.ts's `confirmDispatchPolicy`, bw-cgns) is answered Continue here.
 */
function acknowledgeFirstSessionPolicy(): void {
  const win = vscode.window as unknown as { showWarningMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: string, ...rest: any[]) =>
    /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
}

/** Expands the sidebar section called `name` and collapses the others, so the shot shows it with room to read. */
async function showOnly(name: string): Promise<void> {
  for (let pass = 0; pass < 2; pass++) {
    await inPage<number>(
      `(() => { let n = 0; for (const h of document.querySelectorAll('.pane-header')) { const t = h.textContent.trim(); const open = h.getAttribute('aria-expanded') === 'true'; if ((t === ${JSON.stringify(name)}) !== open) { h.click(); n++; } } return n; })()`,
    );
    await sleep(600);
  }
}
/** Opens Active Beads and expands every collapsed group in it (Waiting on you > Answer, Check on it, ...), the way a user clicks each one open. */
async function showNeedsYou(): Promise<void> {
  await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
  await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
  await showOnly('Active Beads');
  await expandGroups();
}
/** A refresh can redraw a group collapsed: clicks every collapsed row's twistie open until none is left. */
async function expandGroups(): Promise<void> {
  for (let pass = 0; pass < 4; pass++) {
    const opened = await inPage<number>(
      `(() => { let n = 0; for (const r of document.querySelectorAll('.sidebar .monaco-list-row[aria-expanded="false"]')) { const t = r.querySelector('.monaco-tl-twistie'); if (t) { t.click(); n++; } } return n; })()`,
    );
    await sleep(400);
    if (opened === 0) {
      break;
    }
  }
}

/** Every visible tree row in the sidebar: its text and its accessible label (which carries the row's tooltip-free description). */
const treeRows = () =>
  inPage<string[]>(`[...document.querySelectorAll('.sidebar .monaco-list-row')].map((r) => (r.innerText + ' | ' + (r.getAttribute('aria-label') || '')).replace(/\\s+/g, ' ').trim())`);
/** The Needs You row of bead `id` whose text matches `kind`, or undefined. */
async function rowOf(id: string, kind: RegExp): Promise<string | undefined> {
  await expandGroups();
  return (await treeRows()).find((r) => r.includes(id) && kind.test(r));
}
const notifications = () => inPage<string[]>(`[...document.querySelectorAll('.notification-list-item-message')].map((m) => m.textContent.trim())`);

/** Right-clicks the sidebar row matching `id` and `kind` the way a mouse does, and returns the context menu's item labels. */
async function contextMenuOf(id: string, kind: RegExp): Promise<string[]> {
  const box = await inPage<{ x: number; y: number } | null>(
    `(() => { const r = [...document.querySelectorAll('.sidebar .monaco-list-row')].find((e) => { const t = e.innerText + ' ' + (e.getAttribute('aria-label') || ''); return t.includes(${JSON.stringify(id)}) && ${kind.toString()}.test(t); }); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`,
  );
  assert.ok(box, `no sidebar row for ${id} matching ${kind}`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: type === 'mouseMoved' ? 'none' : 'right', clickCount: 1 });
  }
  const items = () => inPage<string[]>(`[...document.querySelectorAll('.context-view .monaco-menu .action-label')].map((a) => a.textContent.trim()).filter(Boolean)`);
  await until('the row context menu', async () => (await items()).length > 0, 10_000);
  return items();
}
/** Left-clicks the open context menu's item matching `label` with real mouse events: the menu ignores synthetic DOM clicks. */
async function clickMenuItem(label: RegExp): Promise<void> {
  const box = await inPage<{ x: number; y: number } | null>(
    `(() => { const a = [...document.querySelectorAll('.context-view .monaco-menu .action-menu-item')].find((e) => ${label.toString()}.test(e.textContent.trim())); if (!a) return null; const b = a.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`,
  );
  assert.ok(box, `no context menu item matching ${label}`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
    await sleep(80);
  }
}
/** The bead's bw-event comments of verb `name` (actions.ts `stamp`): what a user's Stop, Dismiss, ... records. */
const verbEvents = async (id: string, name: string): Promise<string[]> =>
  (JSON.parse(await bd('comments', id, '--json')) as { text: string }[]).map((c) => c.text).filter((t) => t.includes('"kind":"verb"') && t.includes(`"name":"${name}"`));

suite('Expensive failures caught early demo', function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT, 'run through scripts/demo/run-expensive-failures-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    acknowledgeFirstSessionPolicy();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    recording = true;
    void recordFrames();
    await showNeedsYou();
    // Wide enough that a Needs You row's description (the "$7.40 spent" note) is on screen, not cut off: drag the
    // sidebar's edge, as a user resizes it.
    // The resize handle is its own element on the sidebar's right border: the vertical sash nearest that edge.
    const edge = await inPage<{ x: number; y: number }>(
      `(() => { const b = document.querySelector('.part.sidebar').getBoundingClientRect(); const s = [...document.querySelectorAll('.monaco-sash.vertical')].map((e) => e.getBoundingClientRect()).filter((r) => r.height > b.height / 2).sort((p, q) => Math.abs(p.left + p.width / 2 - b.right) - Math.abs(q.left + q.width / 2 - b.right))[0]; return { x: s.left + s.width / 2, y: b.top + b.height / 2 }; })()`,
    );
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge.x, y: edge.y, button: 'none' });
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: edge.x, y: edge.y, button: 'left', clickCount: 1 });
    for (let dx = 50; dx <= 450; dx += 50) {
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge.x + dx, y: edge.y, button: 'left' });
      await sleep(30);
    }
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: edge.x + 450, y: edge.y, button: 'left', clickCount: 1 });
    const width = await inPage<number>(`document.querySelector('.part.sidebar').getBoundingClientRect().width`);
    assert.ok(width > 500, `the sidebar did not widen (width ${width}px)`);
    await sleep(2000);
  });

  test('1. a needs-input handoff with only a decision is a question in Needs You, not Failed', async () => {
    await vscode.commands.executeCommand('beadweaver.launchBead', ASK);
    await until(`${ASK}'s handoff verified`, async () => {
      const labels = await dispatchLabels(ASK);
      return labels.length > 0 && !labels.includes('dispatch-running') && !labels.includes('dispatch-verifying');
    });
    const labels = await dispatchLabels(ASK);
    assert.ok(!labels.includes('dispatch-failed'), `${ASK} is Failed: ${labels.join(', ')}`);
    assert.strictEqual(await metaText(ASK, 'outcome'), 'needs-input');
    assert.strictEqual(await metaText(ASK, 'question'), '', 'the scripted session was to hand off a decision with no free-text question');
    const decision = JSON.parse(await metaText(ASK, 'decision')) as { ask: string; options: { label: string }[] };
    readback(`${ASK}: the handoff -- needs-input, a decision, no question`, `bd show ${ASK} --json  (metadata.outcome, .question, .decision)`, JSON.stringify({ outcome: 'needs-input', question: '', decision }));
    readback(`${ASK}: dispatch labels after verify`, `bd show ${ASK}  (labels)`, labels.join(', '));

    await showNeedsYou();
    await until(`${ASK}'s Needs You row`, async () => (await rowOf(ASK, /./)) !== undefined, 60_000, async () => (await treeRows()).join('\n'));
    const row = (await rowOf(ASK, /./))!;
    assert.ok(!/Failed/i.test(row), `${ASK}'s row says Failed: ${row}`);
    readback(`${ASK}: its Needs You row, read from the sidebar`, 'Active Beads view, row text', row);
    const options = decision.options.map((o) => `"${o.label}"`).join(' or ');
    await step(
      'Needs input, not Failed',
      '01-needs-input-not-failed',
      `\`${ASK}\`'s session stopped to ask which languages to support. Its handoff carries the ask as a structured **decision** with two options and **no free-text question**, which is what handoff contract 6 asks for. Before bw-jbnb.1, verify still required the old \`question\` field, so this handoff was labelled **Failed** ("outcome needs-input but no question was given") and finished work sat in the failure pile. Now it waits in Needs You under **Waiting on you > Answer**, with the question icon, for the human. Labels: \`${labels.join(', ')}\`.\n\n` +
        `**Its options**, as stored on the bead (\`bd show ${ASK} --json\`, \`metadata.decision\`): "${decision.ask}", ${options}. ` +
        '**Known gap:** no screen in the window displays a needs-input decision\'s options yet (the decision screen covers Ready to merge and Failed only), so they are quoted from the bead store here, not screenshotted.',
    );
  });

  test('2. Sling refuses a human-only bead and says why', async () => {
    await showNeedsYou();
    await vscode.commands.executeCommand('notifications.clearAll');
    await vscode.commands.executeCommand('beadweaver.launchBead', HUMAN);
    await until('the refusal', async () => (await notifications()).some((n) => /human-only/.test(n)), 30_000, async () => (await notifications()).join('\n'));
    const refusal = (await notifications()).find((n) => /human-only/.test(n))!;
    const labels = await dispatchLabels(HUMAN);
    assert.deepStrictEqual(labels, [], `${HUMAN} was dispatched: ${labels.join(', ')}`);
    assert.strictEqual(await metaText(HUMAN, 'dispatch_session'), '', `${HUMAN} has a session recorded`);
    readback(`${HUMAN}: the refusal Sling showed`, 'notification text', refusal);
    readback(`${HUMAN}: no dispatch label, no session`, `bd show ${HUMAN}  (labels, metadata.dispatch_session)`, `labels: ${((await show(HUMAN)).labels ?? []).join(', ')}; dispatch_session: (none)`);
    // A notification shows one line; the list's expand chevron shows the whole reason, as a user clicks it.
    await vscode.commands.executeCommand('notifications.showList');
    await sleep(500);
    await inPage<boolean>(
      `(() => { const item = [...document.querySelectorAll('.notification-list-item')].find((e) => /human-only/.test(e.textContent)); const b = item && item.querySelector('.codicon-notifications-expand'); if (!b) return false; b.click(); return true; })()`,
    );
    await step(
      'Sling refuses human-only work, and says why',
      '03-human-only-refused',
      `\`${HUMAN}\` ("Choose the release name") carries the \`human-only\` label: a decision only a person can make. Sling on it starts nothing and says so: "${refusal}". Before bw-jbnb.9 such a bead got a session that could only ask and wait, at the cost of a launch and a human round trip. Sling Epic skips these children the same way and names them.`,
      { keepNotifications: true },
    );
    await vscode.commands.executeCommand('notifications.hideList');
  });

  test('3. a runaway session is in Needs You while its spend is small, with Stop offered', async () => {
    await vscode.commands.executeCommand('notifications.clearAll');
    await vscode.commands.executeCommand('beadweaver.launchBead', RUNAWAY);
    await until(`${RUNAWAY} running`, async () => (await dispatchLabels(RUNAWAY)).includes('dispatch-running'), 60_000);
    await showNeedsYou();
    // The spend alert is read on the stall timer's tick (every 60 s): the row appears on the first tick after the cost passes the limit.
    await until(`${RUNAWAY}'s Over spend limit row`, async () => (await rowOf(RUNAWAY, /spend/i)) !== undefined, 300_000, async () => (await treeRows()).join('\n'));
    const row = (await rowOf(RUNAWAY, /spend/i))!;
    const spent = Number(/\$([0-9.]+)/.exec(row)?.[1] ?? NaN);
    assert.ok(spent >= SPEND_ALERT_USD, `the row shows no amount at or past $${SPEND_ALERT_USD}: ${row}`);
    readback(`${RUNAWAY}: its Needs You row, read from the sidebar`, 'Active Beads view, row text', row);
    await step(
      'A runaway session, caught while it is small',
      '04-over-spend-needs-you',
      `\`${RUNAWAY}\`'s session is still running and its transcript cost keeps climbing (${usd(SPEND_STEP_USD)} every 2 s, scripted). The limit here is ${usd(SPEND_ALERT_USD)} (\`beadweaver.lite.spendAlertUsd\`, default $15). Spend is read on the stall timer's one-minute tick; on the first tick past the limit, Needs You lists the bead under **Check on it** with the amount: **${usd(spent)} spent**. Nothing is stopped automatically. Before bw-jbnb.8 nothing watched live spend, and one session reached $232 before anyone noticed.`,
    );

    const menu = await contextMenuOf(RUNAWAY, /spend/i);
    assert.ok(menu.some((m) => /Stop$/.test(m)), `the row's menu offers no Stop: ${menu.join(' / ')}`);
    readback(`${RUNAWAY}: the row's context menu`, 'right-click on the Needs You row', menu.join(' / '));
    await step('Stop is offered right there', '05-over-spend-stop-offered', `Right-clicking the row offers **Stop** (and Dismiss, which warns again at twice the amount). The human decides; here they stop it.`);
    await clickMenuItem(/Stop$/);
    // Stop closes the session's terminal and records the verb; the label moves on later, when the reconciler sees the session gone.
    await until(`${RUNAWAY}'s Stop recorded`, async () => (await verbEvents(RUNAWAY, 'stop')).length > 0, 60_000);
    readback(`${RUNAWAY}: the Stop it recorded`, `bd comments ${RUNAWAY} --json  (bw-event verb)`, (await verbEvents(RUNAWAY, 'stop'))[0]);
    await until(`${RUNAWAY}'s Over spend limit row gone`, async () => (await rowOf(RUNAWAY, /spend/i)) === undefined, 120_000, async () => (await treeRows()).join('\n'));
    const now = (await rowOf(RUNAWAY, /./)) ?? '(no Needs You row)';
    readback(`${RUNAWAY}: its Needs You row after Stop`, 'Active Beads view, row text', now);
    await showNeedsYou();
    const hint = now.split(' | ')[1]?.replace(`${RUNAWAY}: Tidy the greeting module`, '').replace(/, has actions$/, '').trim() ?? '';
    await step(
      'Stopped',
      '06-over-spend-stopped',
      `Stop closed the session's terminal; the Over spend limit row is gone, and the bead now says "${hint}". The session was stopped at about ${usd(spent)}, a few minutes in, not hundreds of dollars later; what happens to the bead next is the human's call.`,
    );
  });

  test('4. the failure-cost and efficiency report names the costliest failure class', async () => {
    const failures = fs.readFileSync(path.join(OUT, 'failure-report.txt'), 'utf8');
    const efficiency = fs.readFileSync(path.join(OUT, 'efficiency-report.txt'), 'utf8');
    assert.ok(/failure classes:/.test(failures), `the failure report has no classes:\n${failures}`);
    assert.ok(/waste/.test(efficiency), `the efficiency report has no waste share:\n${efficiency}`);
    // The report ranks classes by spend; "unclassified" is history recorded before events named a reason (bw-vwgq.2).
    const classes = [...failures.matchAll(/^\s+([a-z-]+)\s+n=(\d+) on \d+ beads\s+spend \$([0-9.]+)/gm)].map((m) => ({ name: m[1], n: Number(m[2]), spend: Number(m[3]) }));
    const top = classes.find((c) => c.name !== 'unclassified');
    assert.ok(top, `no classified failure class in the report:\n${failures}`);
    const unclassified = classes.find((c) => c.name === 'unclassified');
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(OUT, 'failure-report.txt')), { preview: false });
    await step(
      'Which failure class cost most, without a hand audit',
      '07-failure-report',
      'One command, `node scripts/metrics/report.js --failures`, run here read-only against this repo\'s own history: every failure episode classed from the bead data, spend summed per class from the session transcripts, ranked by spend, with a median and a bootstrap interval (costs are heavy-tailed, so never a mean). ' +
        `The answer on this run: the costliest named class is **${top.name}**, ${top.n} episodes costing $${top.spend.toFixed(2)}. ` +
        (unclassified ? `The larger "unclassified" bucket ($${unclassified.spend.toFixed(2)}) is older history whose events recorded no reason, so its class cannot be read back; it shrinks as new events carry reasons. ` : '') +
        'Before bw-jbnb.10 this answer took a hand audit of transcripts. The full output is below.',
    );
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(OUT, 'efficiency-report.txt')), { preview: false });
    await step(
      'Is it getting better? Spend per landed bead, week by week',
      '08-efficiency-report',
      '`node scripts/metrics/report.js --efficiency`: per ISO week, the waste share (spend on work that never landed), unit cost per landed bead (median and p90, with intervals), and the dates this epic\'s fixes landed (`<- bw-jbnb.N`), so each round of the reliability loop can see whether it helped.',
    );
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  suiteTeardown(() => {
    recording = false;
    if (!OUT || steps.length === 0) {
      return;
    }
    const report = (file: string) => (fs.existsSync(path.join(OUT, file)) ? fs.readFileSync(path.join(OUT, file), 'utf8').trimEnd() : '(not produced)');
    const lines = [
      '# Demo: expensive failures, caught early',
      '',
      'Epic bw-jbnb set out to stop the failure classes that cost the most. Before it, **finished work showed as Failed** because of a handoff-format mismatch, **a runaway session could spend $232** before anyone noticed, **human-only work got dispatched** to a session that could only ask and wait, and **only a hand audit** could say which failure class cost most. Each scene below shows one of those, solved, in a real VS Code window.',
      '',
      `Generated by \`npm run demo:expensive-failures\` on ${new Date().toISOString().slice(0, 10)}. Recording: [recording.mp4](recording.mp4).`,
      '',
      '> **What is real and what is scripted.** Scenes 1 to 3 run in a throwaway `bw-demo` workspace ([docs/testing.md](../../testing.md)) with the real extension, the real `bd`, git and the dispatcher\'s verify. The sessions are a scripted stand-in for `claude` (`scripts/demo/fake-claude.js`), so no quota is spent: what is scripted is the session\'s behaviour (it hands off a decision, or keeps running while its transcript cost climbs). The transcript goes to a throwaway `CLAUDE_CONFIG_DIR`, never the real `~/.claude`. Scene 4 is this repo\'s **real** history, read-only.',
      '',
      '> **Watch it in VLC.** Open `recording.mp4` in [VLC](https://www.videolan.org/), the recommended player for demo recordings. See [docs/testing.md](../../testing.md#demo-recordings-and-their-captions).',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    lines.push('## The reports in full', '', '`node scripts/metrics/report.js --failures` ([failure-report.txt](failure-report.txt)):', '', '```', report('failure-report.txt'), '```', '');
    lines.push('`node scripts/metrics/report.js --efficiency` ([efficiency-report.txt](efficiency-report.txt)):', '', '```', report('efficiency-report.txt'), '```', '');
    lines.push('## Read-back', '');
    for (const r of readbacks) {
      lines.push(`**${r.heading}** (\`${r.command}\`):`, '', '```', r.output, '```', '');
    }
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), lines.join('\n'));
  });
});
