/**
 * The bead progress timeline epic's closing demo (bw-ajwn.9), driven by scripts/demo/progress-run.js: one bead started
 * through the real cockpit command, worked by the scripted session (scripts/demo/progress-session.js, which reports
 * its phases through bw-phase.js and its test passes through test-log.js), verified, merged the way a human does
 * (Merge… then the decision screen's Merge button, promoUi.ts's `mergeOnDecisionScreen`) through the real merge queue,
 * then opened in the bead panel. Nothing in its history is seeded. At each stage the card and the Active Beads row are
 * read back from the live DOM before the screenshot is taken. Writes docs/demos/bw-ajwn.9/ (screenshots,
 * walkthrough.md), including a "where the time went" table built from the bead's own events and runs by the same
 * `timelineOf` the panel uses.
 */

import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { eventsFromComments } from '../../dispatch/events';
import { timelineOf, TimelineEntry } from '../../dispatch/model/timeline';
import { testRunsFor } from '../../dispatch/testRuns';
import { formatTimelineDuration } from '../../views/beadPanelModel';
import { autoAcceptDispatchPolicy } from './promoDialogs';
import { evaluate, inDispatchPanel, inPage, inWebview, mergeOnDecisionScreen, sidebarPaneText, targets } from './promoUi';

const DEMO = process.env.BW_DEMO_PATH ?? '';
const BEAD = process.env.BW_DEMO_BEAD ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const TITLE = 'Greet the user by name';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** bd's npm .cmd shim cannot be spawned without a shell; run its bd.js with node (same as mergeCleanup.demo.ts). */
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

async function show(): Promise<{ status: string; labels?: string[] }> {
  const v = JSON.parse(await bd('show', BEAD, '--json'));
  return Array.isArray(v) ? v[0] : v;
}

/** Every information/warning/error message the extension shows during the run, for a failure's diagnostic. */
const notices: string[] = [];
function captureNotices(): void {
  const win = vscode.window as unknown as Record<string, (...a: unknown[]) => Thenable<unknown>>;
  for (const key of ['showInformationMessage', 'showWarningMessage', 'showErrorMessage']) {
    const original = win[key].bind(vscode.window);
    win[key] = (message: unknown, ...rest: unknown[]) => {
      if (typeof message === 'string') notices.push(`${key}: ${message}`);
      return original(message, ...rest);
    };
  }
}

/** Every distinct card text seen, with when: what the card actually said over the run, for a failure's diagnostic. */
const cardHistory: string[] = [];
const started = Date.now();

/** The bead's card in the Dispatch graph: its whole text, or null while it is not drawn. */
async function cardText(): Promise<string | null> {
  if (!(await inDispatchPanel<boolean>('true').catch(() => false))) {
    await vscode.commands.executeCommand('beadweaver.showDispatchGraph'); // the panel can be gone (seen once): bring it back
    return null;
  }
  const t = await inDispatchPanel<string | null>(`(() => { const c = document.querySelector('.card[data-id="${BEAD}"]'); return c ? c.innerText.replace(/\\s+/g, ' ').trim() : null; })()`);
  const word = t?.split(BEAD)[0].trim();
  if (word && cardHistory[cardHistory.length - 1]?.endsWith(word) !== true) {
    cardHistory.push(`${Math.round((Date.now() - started) / 1000)}s ${word}`);
  }
  return t;
}

/** The bead's rows in the Active Beads pane, as shown. */
async function activeBeadsRows(): Promise<string[]> {
  await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
  // Its groups start collapsed (dispatchTrees.ts): open each one, as daleSection3.demo.ts's expandGroups does.
  await inPage<number>(
    `(() => { const p = [...document.querySelectorAll('.pane')].find((x) => { const h = x.querySelector('.pane-header'); return h && h.textContent.includes('Active Beads'); }); if (!p) return 0; let n = 0; for (const r of p.querySelectorAll('.monaco-list-row[aria-expanded="false"]')) { r.click(); n++; } return n; })()`,
  );
  await sleep(300);
  const rows = (await sidebarPaneText('Active Beads')).split('\n');
  lastPane = rows;
  return rows.filter((l) => l.includes(TITLE) || l.includes(BEAD));
}
/** The whole Active Beads pane at the last read, for a failure's diagnostic. */
let lastPane: string[] = [];

const TIMELINE = `document_.body.innerHTML.includes('<h2>Timeline</h2>')`;

async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, ms: number): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await probe();
      if (v) {
        return v;
      }
    } catch {
      // bd briefly locked, a frame mid-reload: try again
    }
    await sleep(500);
  }
  const webviews: string[] = [];
  for (const t of (await targets().catch(() => [])).filter((x) => /vscode-webview/.test(x.url))) {
    webviews.push(String(await evaluate(t, `(() => { const f = document.querySelector('iframe#active-frame'); const d = f ? f.contentDocument : document; return d && d.body ? d.body.innerText.slice(0, 200) : 'no body'; })()`)));
  }
  const state = await show().catch((e: Error) => e.message);
  throw new Error(
    `timed out waiting for ${what}; card history: ${JSON.stringify(cardHistory)}; notices: ${JSON.stringify(notices)}; card: ${await cardText().catch(() => '?')}; active beads: ${JSON.stringify(await activeBeadsRows().catch(() => []))} of pane ${JSON.stringify(lastPane)}; webviews: ${JSON.stringify(webviews)}; bead: ${JSON.stringify(state)}`,
  );
}

interface Step {
  title: string;
  shot: string;
  body: string;
  seen: { card?: string | null; rows: string[] };
}
const steps: Step[] = [];

async function shot(title: string, name: string, body: string, seen: Step['seen']): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll'); // the demo repo has no origin: its push warnings are noise here
  await sleep(500);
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
  steps.push({ title, shot: name, body, seen });
}

let timeline: TimelineEntry[] = [];

suite('bw-ajwn.9: a bead from scope to Red/Green to merged, and where the time went', function () {
  this.timeout(10 * 60_000);

  suiteSetup(async () => {
    assert.ok(DEMO && BEAD && OUT, 'run through scripts/demo/progress-run.js');
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    captureNotices();
    autoAcceptDispatchPolicy();
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await sleep(2000);
    await vscode.commands.executeCommand('beadweaver.showDispatchGraph');
    await until('the Dispatch graph', async () => (await inDispatchPanel<boolean>('true')) === true, 30_000);
  });

  test('start, watch the session and the queue, then read the timeline', async () => {
    await vscode.commands.executeCommand('beadweaver.startBatch', [BEAD]);

    // The scripted session holds Red 1.2 for 25 seconds: long enough for the store's next read to put it on the card.
    // A numbered Red or Green ("Red: <name> 1.1 · 0m"): the store re-reads events on its own refreshes, so which
    // behavior is on the card when one lands depends on timing; the session holds Red 1.2 for 25 seconds as a floor.
    const red = await until('the card to show a numbered Red/Green phase', async () => {
      const t = await cardText();
      return t && /^(red|green)\b.*\b1\.[12]\b/i.test(t) ? t : null;
    }, 180_000);
    await shot(
      'While the session works: its phase, on every surface',
      '01-session-red',
      "The session announced a Red/Green phase on acceptance criterion 1, numbered by behavior (through `bw-phase.js`). The bead's card in the Dispatch graph and its row in Active Beads show that phase and how long it has been in it, where they used to say only \"Working\". Nobody opened a transcript.",
      { card: red, rows: await activeBeadsRows() },
    );

    // Verify reruns the configured check (40 seconds here): an observed step, shown with its own seconds-precise age.
    const verifying = await until('the card to show a verify step', async () => {
      const t = await cardText();
      // Either wording names the check: "Verifying: rerun · 6s" (a step event) or "Verifying · running npm test" (verify's own
      // in-flight report). Not the bare "Verifying" nor the hand-off moment ("Verifying · starting"/"Starting session").
      return t && /^verifying(: \S+ · \d+s| · (checking|rebasing|running)\b)/i.test(t) ? t : null;
    }, 180_000);
    await shot(
      "After the handoff: the system's own step",
      '02-verifying',
      "The session handed off. Verify is now running its checks in the bead's worktree, and the card names the check it is on (read back below). This is the system's own work, not something the agent reported; the Timeline later shows each check's duration.",
      { card: verifying, rows: await activeBeadsRows() },
    );

    await until('Ready to merge', async () => ((await show()).labels ?? []).includes('dispatch-needs-merge'), 180_000);
    await mergeOnDecisionScreen(BEAD);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // Back to the graph: the sidebar cuts a tree row's description off, but the card shows the step word in full.
    await vscode.commands.executeCommand('beadweaver.showDispatchGraph');
    const merging = await until('the Active Beads row to show the merge step', async () => {
      const rows = await activeBeadsRows();
      const step = rows.filter((l) => /merging(: | · )\S/i.test(l));
      return step.length > 0 ? step : null;
    }, 120_000);
    await shot(
      'In the merge queue: which step, and for how long',
      '03-merging',
      "Merge, clicked on the decision screen, handed the bead to the merge queue. Its card in the Dispatch graph says which queue step is running, and so does its row in Active Beads (cut off at this sidebar width; both are read back below, word for word).",
      { card: await cardText().catch(() => null), rows: merging },
    );

    await until(`${BEAD} closed`, async () => (await show()).status === 'closed', 180_000);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('beadweaver.openBead', BEAD);
    const rows = await until(
      'the bead panel Timeline',
      () => inWebview<number>(TIMELINE, `(() => { const h = [...document.querySelectorAll('h2')].find((x) => x.textContent === 'Timeline'); h.scrollIntoView(); return h.nextElementSibling.querySelectorAll('tr').length - 1; })()`),
      30_000,
    );
    await sleep(800);
    await shot(
      'After the merge: the whole run, with durations',
      '04-timeline',
      `The bead panel's Timeline (${rows} entries) lists every phase the session reported, every test pass it ran (joined from the shared test-run log), and every step the launcher, verify and the merge queue ran and timed. They are in order, each with its duration and whether it was reported or observed.`,
      { rows: [] },
    );
    await inWebview(TIMELINE, `(() => { const r = [...document.querySelectorAll('h2')].find((x) => x.textContent === 'Timeline').nextElementSibling.querySelectorAll('tr'); r[r.length - 1].scrollIntoView({ block: 'end' }); return true; })()`);
    await sleep(800);
    await shot('The end of the run: verify and the merge queue', '05-timeline-end', "The rest of the same Timeline: the handoff, verify's checks and the merge queue's steps, through to the close.", { rows: [] });

    const comments = JSON.parse(await bd('comments', BEAD, '--json')) as { text: string }[];
    timeline = timelineOf(eventsFromComments(comments), await testRunsFor(BEAD, { cwd: DEMO })).entries;
    assert.ok(timeline.some((e) => e.kind === 'test-run'), "the Timeline joined the session's test runs");
    assert.ok(timeline.some((e) => e.kind === 'phase' && e.ac === 1 && e.behavior === 2), 'the Timeline carries the numbered phases');
    assert.ok(await inPage<boolean>('true'), 'the workbench is still up');
  });

  suiteTeardown(() => {
    if (steps.length === 0) {
      return;
    }
    fs.writeFileSync(path.join(OUT, 'walkthrough.md'), walkthrough());
  });
});

/** Time per bucket: what the agent said it was doing, what the system ran, and the test passes inside them. */
function whereTheTimeWent(): string[] {
  const total = (pred: (e: TimelineEntry) => boolean) => timeline.filter(pred).reduce((s, e) => s + (e.durationMs ?? 0), 0);
  const phaseOf = (e: TimelineEntry) => e.label.split(':')[0];
  const phaseNames = [...new Set(timeline.filter((e) => e.kind === 'phase').map(phaseOf))];
  const stepNames = [...new Set(timeline.filter((e) => e.kind === 'step').map((e) => e.label))];
  const row = (what: string, source: string, ms: number) => `| ${what} | ${source} | ${formatTimelineDuration(ms)} |`;
  const longest = [...timeline].filter((e) => e.durationMs !== undefined).sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0)).slice(0, 3);
  return [
    '| What | Source | Time |',
    '|---|---|---|',
    ...phaseNames.map((p) => row(`Phase: ${p}`, 'reported', total((e) => e.kind === 'phase' && phaseOf(e) === p))),
    ...stepNames.map((s) => row(`Step: ${s}`, 'observed', total((e) => e.kind === 'step' && e.label === s))),
    row(`Test runs (${timeline.filter((e) => e.kind === 'test-run').length})`, 'observed', total((e) => e.kind === 'test-run')),
    '',
    `Longest single entries: ${longest.map((e) => `${e.ac !== undefined ? `${e.ac}.${e.behavior} ` : ''}${e.label} (${formatTimelineDuration(e.durationMs ?? 0)})`).join('; ')}.`,
  ];
}

function walkthrough(): string {
  const seen = (s: Step) => [
    ...(s.seen.card ? [`- Card, read back from the Dispatch graph: \`${s.seen.card}\``] : []),
    ...s.seen.rows.map((l) => `- Active Beads row, read back: \`${l}\``),
  ];
  return [
    '# bw-ajwn.9: watching a bead go from scope to Red/Green to merged, and where the time went',
    '',
    "**The problem this epic solves:** a developer running beads can't tell what a session or the merge queue is doing right now, or where the time went, without opening a transcript. The cockpit used to say only \"Working 23m\" or \"Merging\".",
    '',
    `Generated by \`npm run demo:progress\` on ${new Date().toISOString().slice(0, 10)}, in a fresh isolated demo workspace and VS Code profile (never \`bw-demo\` or the live store; [docs/testing.md](../../testing.md)). One bead, \`${BEAD}\`, was started through the real cockpit command (Start), merged with Merge… on the decision screen, and landed by the real merge queue. **Nothing in its history was seeded.** The session's phases came from \`bw-phase.js\` and its test passes from \`scripts/test-log.js\`. Every step came from the launcher, verify and the merge queue themselves.`,
    '',
    '> **Substitutions.** The session is `scripts/demo/progress-session.js`, a scripted stand-in for `claude` (first on PATH), so no Claude capacity is spent. It reports the phases a real `/bw-dispatch` session reports, at a demo pace, and logs test runs with made-up counts. Verify and the queue rerun `node -e "setTimeout(() => {}, 40000)"` in place of a real test suite, so their steps last long enough to watch. The demo repo has no origin, so the queue skips its push. VS Code refuses modal dialogs while hosting an extension test run, so the one-time "Before Beadweaver starts its first AI session" disclosure is answered **Continue** without being shown. Everything else is the real extension.',
    '',
    ...steps.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, '', s.body, '', ...seen(s), ...(seen(s).length ? [''] : []), `![${s.title}](screenshots/${s.shot}.png)`, '']),
    '## Where the time went',
    '',
    "Totals from the same timeline the panel draws (`timelineOf` over the bead's own events plus its joined test runs). A reported phase runs until the next entry starts, so it includes any test run inside it.",
    '',
    ...whereTheTimeWent(),
    '',
  ].join('\n');
}
