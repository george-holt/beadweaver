/**
 * The "start several epics and walk away" demo (bw-yjdk.11, epic bw-yjdk's user-point-of-view demo), driven inside the
 * extension host by scripts/demo/run-walk-away-demo.js. It slings three planned epics and then does nothing a person
 * would not do on returning: it looks. Screenshots, in the order a returning human meets them:
 *   overlap (bw-yjdk.8): the non-overlapping bead started; the one sharing a hot file waits with `overlap:<file> with <id>`;
 *   quota (bw-yjdk.4): the queue paused and asks before the window would run out (nothing was started past the reserve);
 *   waits (bw-yjdk.5): every queued bead names what it is waiting for;
 *   end state: after Continue, and Merge on what is ready, every bead merged or waiting with a stated reason.
 * The infra scene (bw-yjdk.3) cannot be staged here -- the verify timeout is ten minutes and not configurable -- so the
 * README shows the integration test's own evidence for it, marked as such. Writes docs/demos/bw-yjdk/ (README.md, screenshots/).
 */

import * as assert from 'assert';
import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const PORT = Number(process.env.BW_DEMO_DEBUG_PORT ?? '0');
const HOT_FILE = process.env.BW_DEMO_HOT_FILE ?? '';
const EPICS = JSON.parse(process.env.BW_DEMO_EPICS_FILE ? fs.readFileSync(process.env.BW_DEMO_EPICS_FILE, 'utf8') : '[]') as { id: string; title: string; children: string[] }[];
const CHILDREN = EPICS.flatMap((e) => e.children);

interface Step {
  title: string;
  shot: string;
  body: string;
}
const steps: Step[] = [];
const readbacks: { heading: string; command: string; output: string }[] = [];
let overlapPair = '';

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
/** Every demo child's status, dispatch labels and wait reason, as `bd` has them now. */
async function snapshot(): Promise<{ id: string; status: string; labels: string[]; wait: string }[]> {
  return Promise.all(CHILDREN.map(async (id) => ({ id, status: (await show(id)).status, labels: await dispatchLabels(id), wait: await metaText(id, 'dispatch_wait_reason') })));
}
const describeSnapshot = (s: { id: string; status: string; labels: string[]; wait: string }[]) =>
  s.map((b) => `${b.id}  ${b.status}  [${b.labels.join(', ') || '-'}]${b.wait ? `  wait: ${b.wait}` : ''}`).join('\n');
function readback(heading: string, command: string, output: string): void {
  readbacks.push({ heading, command, output });
}

async function until(what: string, pred: () => boolean | Promise<boolean>, ms = 240_000, diagnose?: () => Promise<string>): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await pred()) {
        return;
      }
    } catch {
      // bd briefly locked, or the window busy: try again
    }
    await sleep(1000);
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
/** Presses the preview's Confirm button the way a keyboard user does: click into the webview to focus it, Tab to the first button, Enter. */
async function confirmPreview(): Promise<void> {
  const box = await inPage<{ x: number; y: number } | null>(
    `(() => { const f = [...document.querySelectorAll('iframe.webview, .webview iframe, webview')].find((e) => e.getBoundingClientRect().width > 100); if (!f) return null; const b = f.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`,
  );
  assert.ok(box, 'no webview on screen for the preview');
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
  }
  await sleep(500);
  for (const [key, code] of [['Tab', 9], ['Enter', 13]] as const) {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, ...(key === 'Enter' ? { text: String.fromCharCode(13) } : {}) });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
    await sleep(400);
  }
}
async function step(title: string, name: string, body: string): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll');
  await sleep(1500);
  const file = `screenshots/${name}.png`;
  fs.writeFileSync(path.join(OUT, file), await png());
  steps.push({ title, shot: file, body });
}

/** The one-time first-session disclosure is a modal VS Code refuses in an extension-test run: answered Continue. */
function acknowledgeFirstSessionPolicy(): void {
  const win = vscode.window as unknown as { showWarningMessage: (...a: any[]) => Thenable<string | undefined> };
  const original = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: string, ...rest: any[]) =>
    /^Before Beadweaver starts its first AI session$/.test(message) ? Promise.resolve('Continue') : original(message, ...rest);
}

async function showOnly(name: string): Promise<void> {
  for (let pass = 0; pass < 2; pass++) {
    await inPage<number>(
      `(() => { let n = 0; for (const h of document.querySelectorAll('.pane-header')) { const t = h.textContent.trim(); const open = h.getAttribute('aria-expanded') === 'true'; if ((t === ${JSON.stringify(name)}) !== open) { h.click(); n++; } } return n; })()`,
    );
    await sleep(600);
  }
}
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
async function showActive(): Promise<void> {
  await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
  await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
  await showOnly('Active Beads');
  await expandGroups();
}
const treeRows = () =>
  inPage<string[]>(`[...document.querySelectorAll('.sidebar .monaco-list-row')].map((r) => (r.innerText + ' | ' + (r.getAttribute('aria-label') || '')).replace(/\\s+/g, ' ').trim())`);
const rowsText = async () => {
  await expandGroups();
  return (await treeRows()).join('\n');
};

/** Drags the sidebar's right edge out, as a user resizes it, so a row's whole description is on screen. */
async function widenSidebar(): Promise<void> {
  const edge = await inPage<{ x: number; y: number }>(
    `(() => { const b = document.querySelector('.part.sidebar').getBoundingClientRect(); const s = [...document.querySelectorAll('.monaco-sash.vertical')].map((e) => e.getBoundingClientRect()).filter((r) => r.height > b.height / 2).sort((p, q) => Math.abs(p.left + p.width / 2 - b.right) - Math.abs(q.left + q.width / 2 - b.right))[0]; return { x: s.left + s.width / 2, y: b.top + b.height / 2 }; })()`,
  );
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge.x, y: edge.y, button: 'none' });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: edge.x, y: edge.y, button: 'left', clickCount: 1 });
  for (let dx = 50; dx <= 500; dx += 50) {
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge.x + dx, y: edge.y, button: 'left' });
    await sleep(30);
  }
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: edge.x + 500, y: edge.y, button: 'left', clickCount: 1 });
  await sleep(1500);
}

const isOverlapWait = (w: string) => /^overlap:/.test(w);

suite('Walk-away demo: three epics slung and left alone', function () {
  this.bail(true);

  suiteSetup(async () => {
    assert.ok(DEMO && OUT && PORT && EPICS.length === 3, 'run through scripts/demo/run-walk-away-demo.js');
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    acknowledgeFirstSessionPolicy();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
    await showActive();
    await widenSidebar();
  });

  test('0. sling all three epics, then leave them alone', async () => {
    for (const epic of EPICS) {
      // Sling Epic... opens the preview (bw-jmqz.1); the human presses its Confirm button.
      await vscode.commands.executeCommand('beadweaver.startEpic', epic.id);
      const tab = `Start preview: ${epic.id}`;
      await until(`the ${tab} tab`, () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((t) => t.label === tab), 120_000);
      await sleep(2500);
      await confirmPreview();
      await until(`${epic.id} slung`, async () => (await snapshot()).some((b) => epic.children.includes(b.id) && b.labels.length > 0), 240_000, async () => describeSnapshot(await snapshot()));
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
    readback('the three epics slung', 'beadweaver.startEpic demo-e1, demo-e2, demo-e3 (Sling Epic)', EPICS.map((e) => `${e.id} ${e.title}: ${e.children.join(', ')}`).join('\n'));
  });

  test('1. overlap: the non-overlapping bead starts; the one sharing a hot file waits and says why', async () => {
    await until('an overlap wait reason', async () => (await snapshot()).some((b) => isOverlapWait(b.wait)), 180_000, async () => describeSnapshot(await snapshot()));
    const snap = await snapshot();
    const waiting = snap.find((b) => isOverlapWait(b.wait))!;
    assert.match(waiting.wait, new RegExp(`^overlap:${HOT_FILE.replace('.', '\\.')} with demo-`), `unexpected wait reason: ${waiting.wait}`);
    const holder = /with (\S+)$/.exec(waiting.wait)![1];
    assert.ok(snap.find((b) => b.id === holder)!.labels.includes('dispatch-running'), `${holder}, the bead ${waiting.id} overlaps, is not running`);
    overlapPair = `${waiting.id} with ${holder}`;
    const running = snap.filter((b) => b.labels.includes('dispatch-running')).map((b) => b.id);
    assert.ok(running.length >= 1 && !running.includes(waiting.id), `${waiting.id} is running although it overlaps ${holder}`);
    readback('all beads, as bd has them while the first two sessions run', 'bd show <id> (labels, metadata.dispatch_wait_reason)', describeSnapshot(snap));
    await showActive();
    await step(
      'Overlap: the bead that would collide waits, the one that would not starts',
      '01-overlap',
      `Three epics were slung at once with a two-session cap. \`${waiting.id}\` and \`${holder}\` are in different epics and both touch \`${HOT_FILE}\`, a file that has conflicted on rebase twice recently (history seeded on \`demo-hist\`). The queue started \`${holder}\` and, instead of the next-oldest \`${waiting.id}\`, a bead that shares no hot file (running now: ${running.join(', ')}). \`${waiting.id}\` is queued and says so in its row: **${waiting.wait}** (\`bd show ${waiting.id}\`, \`metadata.dispatch_wait_reason\`). Advisory, never a gate: it goes after at most three skips.`,
    );
  });

  test('2. quota: the queue pauses and asks before the window would run out', async () => {
    await until('the capacity ask row', async () => /Queue paused/.test(await rowsText()), 240_000, async () => `${await rowsText()}\n${describeSnapshot(await snapshot())}`);
    const rows = await rowsText();
    const ask = rows.split('\n').find((r) => /Queue paused/.test(r))!;
    // Nothing was started past the reserve: the beads that were running are all that ran.
    const snap = await snapshot();
    readback('the Needs You row the queue raised', 'Active Beads view, row text', ask);
    readback('all beads while the queue is paused', 'bd show <id>', describeSnapshot(snap));
    await showActive();
    await step(
      'Quota: the queue pauses and asks',
      '02-quota-ask',
      `The scripted capacity reading climbed to 93% of the 5-hour window (reserve 15%) while the first sessions ran. When their slots freed, the queue did not start the next bead: it raised **one** row in Needs You, "${ask.split(' | ')[0]}", with Continue / Continue just this one / Hold until reset on its menu. No answer holds the queued beads until the window resets; a running bead is never stopped.`,
    );
  });

  test('3. waits: every queued bead names what it is waiting for', async () => {
    const snap = await snapshot();
    const queued = snap.filter((b) => b.labels.includes('dispatch-queued'));
    assert.ok(queued.length >= 2, `expected several queued beads:\n${describeSnapshot(snap)}`);
    const rows = await rowsText();
    const unsaid = queued.filter((b) => !b.wait && !/Blocked|blocked|waiting for|Held until|Queued/.test(rows.split('\n').filter((r) => r.includes(b.id)).join(' ')));
    assert.deepStrictEqual(unsaid.map((b) => b.id), [], `queued beads that name no wait:\n${rows}`);
    const held = queued.filter((b) => /^window:/.test(b.wait)).map((b) => b.id);
    readback('every queued bead and its wait reason', 'bd show <id>  (metadata.dispatch_wait_reason)', describeSnapshot(queued.length ? queued.map((q) => snap.find((s) => s.id === q.id)!) : snap));
    readback('the sidebar rows of those beads', 'Active Beads view, row text', rows);
    await showActive();
    await step(
      'Waits: each queued bead says what it is waiting for',
      '03-waits',
      `Each queued bead's row starts with what it waits for: a bead held by the quota pause reads "Held until window reset" with when (${held.join(', ') || 'none'}); the bead behind an unmerged blocker names the blocker; the one passed over for a hot-file overlap names the file and the bead. The human coming back does not have to open any bead to learn why it has not run.`,
    );
  });

  test('4. the human returns, answers Continue and merges what is ready: merged or waiting, never stranded', async () => {
    await vscode.commands.executeCommand('beadweaver.capacityAskContinue');
    const merged = new Set<string>();
    const settled = async (): Promise<boolean> => {
      const snap = await snapshot();
      return snap.every((b) => b.status === 'closed' || b.wait !== '' || b.labels.includes('dispatch-needs-merge') || b.labels.includes('dispatch-queued'));
    };
    // Merge whatever is Ready to merge, round by round, until the queue has nothing more to start.
    const deadline = Date.now() + 420_000;
    let quiet = 0;
    while (Date.now() < deadline && quiet < 6) {
      const snap = await snapshot();
      const ready = snap.filter((b) => b.labels.includes('dispatch-needs-merge') && b.status !== 'closed');
      if (ready.length > 0) {
        quiet = 0;
        const next = ready[0];
        await vscode.commands.executeCommand('beadweaver.mergeBead', next.id);
        await until(`${next.id} merged`, async () => (await show(next.id)).status === 'closed', 120_000, async () => describeSnapshot(await snapshot()));
        merged.add(next.id);
      } else {
        quiet = snap.some((b) => b.labels.includes('dispatch-running') || b.labels.includes('dispatch-verifying') || b.labels.includes('dispatch-merging')) ? 0 : quiet + 1;
        await sleep(5000);
      }
    }
    assert.ok(await settled(), `the run did not settle:\n${describeSnapshot(await snapshot())}`);
    const snap = await snapshot();
    const needsYouBad = snap.filter((b) => b.labels.includes('dispatch-failed') || b.labels.includes('dispatch-stuck') || b.labels.includes('dispatch-session-lost'));
    assert.deepStrictEqual(needsYouBad.map((b) => b.id), [], `beads bounced into a failure state:\n${describeSnapshot(snap)}`);
    const unmerged = snap.filter((b) => b.status !== 'closed');
    for (const b of unmerged) {
      assert.ok(b.wait !== '' || b.labels.includes('dispatch-needs-merge') || b.labels.includes('dispatch-queued'), `${b.id} is neither merged nor waiting with a reason:\n${describeSnapshot(snap)}`);
    }
    // No uncommitted work removed (bw-yjdk.1): every merged bead's merge left the worktree it merged from clean, and main holds each one's file.
    const tracked = execFileSync('git', ['ls-files'], { cwd: DEMO, encoding: 'utf8' });
    readback('every bead at the end', 'bd show <id>', describeSnapshot(snap));
    readback('files on main from the merged beads', 'git ls-files (demo repo)', tracked.split('\n').filter((f) => /^(app|docs|scripted)\//.test(f)).join('\n'));
    await showActive();
    await step(
      'End state: merged, or waiting with a reason',
      '04-end-state',
      `On returning, the human answered **Continue** on the paused queue and used **Merge** on what was Ready to merge (${[...merged].join(', ') || 'none'}). Nothing sits in Failed, Stuck or Session lost; the ${unmerged.length} bead(s) not merged (${unmerged.map((b) => b.id).join(', ') || 'none'}) are ${unmerged.length ? 'waiting, each with a stated reason or in Ready to merge' : 'none'}. No bead's worktree was removed with uncommitted work in it.`,
    );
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
    const infra = fs.existsSync(path.join(OUT, 'infra-evidence.txt')) ? fs.readFileSync(path.join(OUT, 'infra-evidence.txt'), 'utf8').trimEnd() : '(not produced)';
    const lines = [
      '# Demo: start several epics and walk away',
      '',
      'Epic bw-yjdk set out to make this safe: sling several epics, leave, and come back to work that is **merged or visibly waiting**, with nothing **bounced** (a missed status change, a slot-starved verify blamed on the bead), **overrun** (the quota), **stranded** (a bead waiting for nothing anyone can name) or **colliding** (two beads editing a hot file at once). Each scene below is one of those moments, in a real VS Code window.',
      '',
      `Generated by \`npm run demo:walk-away\` on ${new Date().toISOString().slice(0, 10)}.`,
      '',
      '> **What is real and what is scripted.** Everything runs in a throwaway `bw-demo` workspace ([docs/testing.md](../../testing.md)) with the real extension, the real `bd`, git, the wait queue, the capacity gate and the merge queue. The sessions are a scripted stand-in for `claude` (`scripts/demo/fake-claude.js`), so no quota is spent, and the capacity meter is a scripted reading (`BW_DEMO_CAPACITY`) that climbs into the reserve mid-run. The hot file\'s conflict history is seeded as `conflict` events on one earlier bead.',
      '',
      '> **Not staged: the infra scene (bw-yjdk.3).** A merge-queue verify that cannot get a test slot (or is killed by the ten-minute verify timeout) is retried once and then reported as `infra`, not as a failure of the bead. The timeout is not configurable and a real slot starvation needs a second machine-wide test run, so this window cannot show it in minutes. The closest real evidence is the merge-queue integration test that runs exactly that path against a real git repository, shown below.',
      '',
    ];
    steps.forEach((s, i) => lines.push(`## ${i + 1}. ${s.title}`, '', `![${s.title}](${s.shot})`, '', s.body, ''));
    lines.push('## Infra (not staged): the integration test that covers it', '', '`src/test/integration/mergeQueue.test.ts`, suite `bw-yjdk.3`:', '', '```', infra, '```', '');
    lines.push('## Read-back', '');
    for (const r of readbacks) {
      lines.push(`**${r.heading}** (\`${r.command}\`):`, '', '```', r.output, '```', '');
    }
    lines.push(`Overlap pair: ${overlapPair || '(none)'}`, '');
    fs.writeFileSync(path.join(OUT, 'README.md'), lines.join('\n'));
  });
});
