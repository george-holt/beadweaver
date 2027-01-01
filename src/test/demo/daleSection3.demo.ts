/**
 * The Dale cut's section 3, "The team" (bw-dbjw.6; docs/demos/flagship-dale/script.md 2:10-3:25), one take in the
 * Dale workspace with its three children approved off camera (scripts/demo/dale/sections.js seedSection3):
 *
 *   2:10  Sling Next Eligible Bead twice from the palette: two sessions, no terminal, the third bead still blocked.
 *   2:25  the palette with "Show Session" typed, then closed unrun; the farewell bead's question under Needs you,
 *         raised live through the real ask MCP server (fake-claude.js BW_FAKE_LIVE_ASK) and answered in the Ask form.
 *   2:45  the farewell bead's verify fails the gate check (scripts/demo/dale/section3.js: its farewell() says "Bye");
 *         with no automatic retry it waits under Needs you, and View Verify Log is opened from its row.
 *   3:05  Merge… on the README bead opens its decision screen (Merge / Reject with reason... / Accept and defer), Merge
 *         is pressed, the queue lands it, and `git log --oneline -1 main` shows it.
 *
 * The human chose the failing farewell bead over a passing one (2026-10-23): View Verify Log is only offered on a
 * failed bead, and a gate that catches something says more than one that waves everything through. A live ask writes
 * no needs-input event, so the answered question is proved from the session log and the Ask form (section3.js
 * checkSection3Events). Row clicks stand in for a tree row's menu pick (as daleSections02.demo.ts does for Open Bead):
 * the row is logged as clicked and its command run. Each beat is held for its window in the script when recording.
 */

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ClickLog } from './clickLog';
import { autoAcceptDispatchPolicy } from './promoDialogs';
import { inAskForm, inDispatchPanel, inPage, inWebview, sidebarPaneText, terminalPanelVisible, until } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<Array<{ t: number; kind: string; beadId: string }>>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { bd, hasLabel, hasStateTo, show } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  bd(cwd: string, ...args: string[]): Promise<string>;
  hasLabel(cwd: string, id: string, label: string): Promise<boolean>;
  hasStateTo(cwd: string, id: string, to: string): Promise<boolean>;
  show(cwd: string, id: string): Promise<{ status: string; labels?: string[] }>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { checkSection3Events } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'dale', 'section3.js')) as {
  checkSection3Events(events: Array<{ kind: string; beadId: string }>, ids: { askBead: string; mergeBead: string }): string[];
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const LOG = process.env.BW_SESSION_LOG ?? '';
const RECORD = process.env.BW_PROMO_RECORD === '1';
const EPIC = process.env.BW_DALE_EPIC ?? '';
const ASK = process.env.BW_DALE_ASK_BEAD ?? '';
const MERGE = process.env.BW_DALE_MERGE_BEAD ?? '';
const BLOCKED = process.env.BW_DALE_BLOCKED_BEAD ?? '';
const ANSWER = process.env.BW_DALE_ANSWER ?? '';
const TOOL_USE_ID = process.env.BW_DALE_TOOL_USE_ID ?? '';
const HOLDS = JSON.parse(process.env.BW_DALE_HOLDS ?? '{}') as Record<'sling' | 'ask' | 'verify' | 'merge' | 'ending', number>;

const DECISION_BUTTONS = ['Merge', 'Reject with reason...', 'Accept and defer'];
const DISPATCH = `document_.querySelector('.tabs[role=tablist]')`;
const dispatchTab = `[...document.querySelectorAll('button[role=tab]')].find((b) => b.textContent.trim() === 'Dispatch')`;
const epicRow = `[...document.querySelectorAll('.epic-row')].find((r) => (r.querySelector('.id') || {}).textContent === ${JSON.stringify(EPIC)})`;
const decisionScreen = `document_.getElementById('btn-merge') && document_.body.innerText.includes(${JSON.stringify(MERGE)})`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const printed = (): string => {
  try {
    return fs.readFileSync(LOG, 'utf8');
  } catch {
    return '';
  }
};

/** Starts a beat; the returned function waits out the rest of its `seconds` in the script when recording. */
function beat(): (seconds: number) => Promise<void> {
  const start = Date.now();
  return (seconds) => sleep(RECORD ? Math.max(0, seconds * 1000 - (Date.now() - start)) : 300);
}

/** The Active Beads pane's row whose text matches `re` (a workbench-page expression), for the click log. */
const activeRow = (re: RegExp): string =>
  `[...([...document.querySelectorAll('.pane')].find((x) => { const h = x.querySelector('.pane-header'); return h && h.textContent.includes('Active Beads'); })?.querySelectorAll('.monaco-list-row') ?? [])].find((r) => ${re.toString()}.test(r.innerText.replace(/\\n/g, ' ')))`;

/** The Active Beads groups a beat opens: a group starts collapsed, and a tree keeps only rendered rows in the DOM. */
const OPEN_GROUPS = /^(Working|Needs the user|Answer|Ready to merge) \(\d+\)/;

/** Clicks open every collapsed Active Beads group row matching OPEN_GROUPS that is on screen. */
function expandGroups(): Promise<number> {
  return inPage<number>(
    `(() => { const p = [...document.querySelectorAll('.pane')].find((x) => { const h = x.querySelector('.pane-header'); return h && h.textContent.includes('Active Beads'); }); if (!p) return 0; let n = 0; for (const r of p.querySelectorAll('.monaco-list-row[aria-expanded="false"]')) { if (${OPEN_GROUPS.toString()}.test(r.innerText.replace(/\\n/g, ' '))) { r.click(); n++; } } return n; })()`,
  );
}

/** Scrolls the Active Beads pane until a row matches `re`, leaving it on screen; returns the pane's text. */
async function activeBeadsRow(what: string, re: RegExp, ms = 3 * 60_000): Promise<string> {
  let pane = '';
  await until(
    what,
    async () => {
      await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
      await expandGroups();
      await sleep(200);
      pane = await sidebarPaneText('Active Beads', re);
      return pane.split('\n').some((l) => re.test(l));
    },
    ms,
  ).catch((err: Error) => {
    throw new Error(`${err.message}; the pane read:\n${pane}\nsession log:\n${printed()}`);
  });
  return pane;
}

/** Whether `id`'s event log holds an event whose JSON includes every one of `parts`. */
async function logged(id: string, ...parts: string[]): Promise<boolean> {
  const rows = JSON.parse(await bd(DEMO, 'comments', id, '--json')) as Array<{ text?: string }>;
  return rows.some((r) => r.text?.startsWith('bw-event') && parts.every((p) => r.text?.includes(p)));
}
const verified = (id: string, passed: boolean): Promise<boolean> => logged(id, '"kind":"verify"', `"passed":${passed}`);
const slung = (id: string): Promise<boolean> => logged(id, '"kind":"sling"');

suite('Dale cut, section 3: the team -- two Slings, the ask, the failed verify, the decision screen, Merge (bw-dbjw.6)', function () {
  this.timeout(15 * 60_000);

  test('two sessions run hidden, a question is answered, the gate catches one bead, and the other is merged on its decision screen', async () => {
    assert.ok(DEMO && OUT && LOG && EPIC && ASK && MERGE && BLOCKED && ANSWER && TOOL_USE_ID && HOLDS.sling, 'run through scripts/demo/dale/sections.js --section 3');
    const scenarioStart = new Date().toISOString();
    const clicks = new ClickLog();
    const evidence: Record<string, unknown> = {};

    const ext = vscode.extensions.getExtension('Beadweaver.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();
    // State-change toasts stay off the footage; the decision screen's "queued for merge." is the one the script shows.
    const notices: string[] = [];
    const warnings: string[] = [];
    const win = vscode.window as unknown as { showInformationMessage: (...a: unknown[]) => Thenable<unknown>; showWarningMessage: (...a: unknown[]) => Thenable<unknown> };
    const warn = win.showWarningMessage.bind(vscode.window);
    // Warnings are kept as evidence too, but only a modal one (the dispatch policy, answered by autoAcceptDispatchPolicy)
    // reaches the screen: the farewell bead's "dispatch-waiting (checks-failed)" toast would sit over the decision screen.
    win.showWarningMessage = (message: unknown, ...rest: unknown[]) => {
      warnings.push(String(message));
      const modal = rest.some((r) => typeof r === 'object' && r !== null && (r as { modal?: boolean }).modal === true);
      return modal || String(message).startsWith('Before Beadweaver starts') ? warn(message, ...rest) : Promise.resolve(undefined);
    };
    const info = win.showInformationMessage.bind(vscode.window);
    win.showInformationMessage = (message: unknown, ...rest: unknown[]) => {
      notices.push(String(message));
      return String(message).endsWith('queued for merge.') ? info(message, ...rest) : Promise.resolve(undefined);
    };

    /** Runs `title` from the Command Palette: typed, the matching row logged as clicked, then accepted (or, `unrun`, closed). */
    const palette = async (title: string, { unrun = false } = {}): Promise<void> => {
      await vscode.commands.executeCommand('workbench.action.quickOpen', `>${title}`);
      const row = `document.querySelector('.quick-input-widget .monaco-list-row.focused')`;
      const offered = `(() => { const r = ${row}; if (!r) return null; const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? r.textContent : null; })()`;
      await until(`the palette offering ${title}`, async () => (await inPage<string | null>(offered))?.includes(title) === true, 30_000);
      if (unrun) {
        await sleep(RECORD ? 3500 : 100); // typed and on screen, on "He did not run it."
        await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
        return;
      }
      await sleep(RECORD ? 900 : 100);
      await clicks.around({ page: row }, title, () => vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'));
    };
    const bar = (): Promise<string | null> =>
      inDispatchPanel<string | null>(`(() => { const r = ${epicRow}; const b = r && r.querySelector('.state-bar'); return b && b.getAttribute('aria-label'); })()`);
    const count = (label: string | null, group: string): number => Number(new RegExp(`\\b(\\d+) ${group}\\b`).exec(label ?? '')?.[1] ?? 0);

    // Where section 2 left off: the Dispatch panel on its Dispatch tab, the epic's bar showing two Ready and one Blocked.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await vscode.commands.executeCommand('beadweaver.openDispatch');
    await until('the Dispatch panel', async () => (await inWebview<boolean>(DISPATCH, `!!${dispatchTab}`)) === true, 60_000);
    await inWebview<boolean>(DISPATCH, `(() => { ${dispatchTab}.click(); return true; })()`);
    await until("the epic's bar with two Ready", async () => /\b2 ready, 1 blocked\b/.test((await bar()) ?? ''), 60_000);
    evidence.barBefore = await bar();
    await sleep(1500);

    const capture = maybeStartCapture(OUT);

    // --- 2:10: Sling Next twice. Two sessions start out of sight; the third bead waits on the first. Each beat's start
    // is marked for the film (beats.json), which cuts the take there.
    clicks.mark('sling');
    let held = beat();
    await palette('Beadweaver: Start Next Eligible Bead');
    const slingFailed = (err: Error): never => {
      throw new Error(`${err.message}; warnings: ${JSON.stringify(warnings)}; notices: ${JSON.stringify(notices)}; session log:\n${printed()}`);
    };
    await until('the first sling', async () => (await slung(ASK)) || (await slung(MERGE)), 60_000).catch(slingFailed);
    await sleep(RECORD ? 2500 : 300);
    await palette('Beadweaver: Start Next Eligible Bead');
    await until('both beads slung', async () => (await slung(ASK)) && (await slung(MERGE)), 60_000).catch(slingFailed);
    // Two sessions on the bar (Working, or Needs you once the farewell bead's question is up) and the third Blocked.
    await until("the epic's bar with two sessions and one blocked", async () => {
      const b = await bar();
      return count(b, 'working') + count(b, 'needs the user') === 2 && count(b, 'blocked') === 1;
    }, 60_000);
    evidence.barSlung = await bar();
    assert.strictEqual(vscode.window.terminals.length, 0, 'no terminal opens: sessions run hidden');
    assert.ok(!(await hasLabel(DEMO, BLOCKED, 'dispatch-running')), `${BLOCKED} stays blocked on ${ASK}`);
    evidence.activeBeadsSlung = await activeBeadsRow('Active Beads › Working', /^Working \(\d+\)/);
    await held(HOLDS.sling);

    // --- 2:25: Show Session typed, not run. Then the question under Needs you, answered in the Ask form.
    clicks.mark('ask');
    held = beat();
    await palette('Beadweaver: Show Session', { unrun: true });
    assert.strictEqual(vscode.window.terminals.length, 0, 'Show Session was not run');
    await until(`${ASK}'s session asking`, () => printed().includes('raising the question'), 3 * 60_000);
    const askRow = new RegExp(`^${ASK.replace(/\./g, '\\.')} .*question`);
    evidence.needsYou = await activeBeadsRow(`${ASK}'s question under Needs you`, askRow);
    await sleep(RECORD ? 2000 : 100);
    await clicks.around({ page: activeRow(askRow) }, `Answer ${ASK}`, async () => {
      await until('the Ask form', async () => {
        void vscode.commands.executeCommand('beadweaver.answerAsk', ASK, TOOL_USE_ID);
        await sleep(1500);
        return (await inAskForm<number>(`document.querySelectorAll('fieldset[data-q]').length`)) === 1;
      }, 60_000);
    });
    evidence.askForm = await inAskForm<string>(`document.body.innerText`);
    const option = `document.querySelector('input[name=q0][value=${JSON.stringify(ANSWER)}]')`;
    await sleep(RECORD ? 2500 : 100);
    await clicks.around({ webview: `document_.getElementById('form')`, element: option }, ANSWER, () => inAskForm<boolean>(`(() => { ${option}.click(); return true; })()`));
    await sleep(RECORD ? 1500 : 100);
    const submit = `document.querySelector('button[type=submit]')`;
    await clicks.around({ webview: `document_.getElementById('form')`, element: submit }, 'Submit answer', () =>
      inAskForm(`(() => { const b = ${submit}; setTimeout(() => b.click(), 50); return true; })()`),
    );
    const answered = new RegExp(`the human answered: \\{"behavior":"allow".*"answers":\\{[^}]*:${JSON.stringify(ANSWER)}\\}`);
    await until('the answer reaching the session', () => answered.test(printed()), 60_000);
    evidence.answered = printed().split('\n').find((l) => answered.test(l));
    await held(HOLDS.ask);

    // --- 2:45: the farewell bead hands off; the gate re-runs the check in a fresh checkout and catches it. It waits
    // under Needs you, and View Verify Log is opened from its row.
    clicks.mark('verify');
    held = beat();
    await until(`${ASK}'s verify to fail`, () => verified(ASK, false), 4 * 60_000).catch(async (err: Error) => {
      const rows = JSON.parse(await bd(DEMO, 'comments', ASK, '--json').catch(() => '[]')) as Array<{ text?: string }>;
      const s = await show(DEMO, ASK).catch(() => undefined);
      throw new Error(`${err.message}; labels ${JSON.stringify(s?.labels)}; events ${JSON.stringify(rows.map((r) => r.text).filter((t) => t?.startsWith('bw-event')))}; session log:\n${printed()}`);
    });
    const failedRow = new RegExp(`^${ASK.replace(/\./g, '\\.')}(?!.*question)`);
    evidence.failed = await activeBeadsRow(`${ASK} under Needs you after its verify failed`, failedRow);
    await sleep(RECORD ? 2000 : 100);
    await clicks.around({ page: activeRow(failedRow) }, `View Verify Log ${ASK}`, () => vscode.commands.executeCommand('beadweaver.viewVerifyLog', { id: ASK }));
    await until('the verify log open', () => /verify-logs/.test(vscode.window.activeTextEditor?.document.uri.fsPath.replace(/\\/g, '/') ?? ''), 30_000).catch(async (err: Error) => {
      const shown = JSON.parse(await bd(DEMO, 'show', ASK, '--json').catch(() => '[]')) as Array<{ metadata?: Record<string, unknown> }> | { metadata?: Record<string, unknown> };
      const meta = (Array.isArray(shown) ? shown[0] : shown)?.metadata ?? {};
      throw new Error(`${err.message}; notices: ${JSON.stringify(notices)}; ${ASK}'s verify record: ${JSON.stringify(meta.verify)}; waiting_reason ${JSON.stringify(meta.waiting_reason)}`);
    });
    const verifyLog = vscode.window.activeTextEditor?.document.getText() ?? '';
    assert.match(verifyLog, /FAILED test_farewell: farewell\("Ada"\) returned "Bye, Ada!"/, `the verify log shows what the gate caught:\n${verifyLog}`);
    evidence.verifyLog = verifyLog;
    await held(HOLDS.verify);

    // --- 3:05: Merge… on the README bead, its decision screen's three buttons, Merge, and the commit on main.
    clicks.mark('merge');
    held = beat();
    await until(`${MERGE} ready to merge`, () => hasLabel(DEMO, MERGE, 'dispatch-needs-merge'), 4 * 60_000);
    const mergeRow = new RegExp(`^${MERGE.replace(/\./g, '\\.')}\\b`);
    await activeBeadsRow(`${MERGE} under Ready to merge`, mergeRow);
    await clicks.around({ page: activeRow(mergeRow) }, `Merge… ${MERGE}`, () => vscode.commands.executeCommand('beadweaver.mergeReviewBead', MERGE));
    await until(`${MERGE}'s decision screen`, async () => (await inWebview<boolean>(decisionScreen, 'true')) === true, 60_000);
    const screen = await inWebview<string>(decisionScreen, `document.body.innerText`);
    assert.match(screen, /Ready to merge/);
    assert.match(screen, /Verified/, `the decision screen shows the verify result:\n${screen}`);
    const buttons = await inWebview<string[]>(decisionScreen, `[...document.querySelectorAll('button[id^=btn-]')].map((b) => b.textContent.trim())`);
    assert.deepStrictEqual(buttons, DECISION_BUTTONS, 'the decision screen offers Merge, Reject with reason... and Accept and defer');
    evidence.decisionButtons = buttons;
    evidence.decisionScreen = screen;
    await sleep(RECORD ? 6000 : 100); // pause on all three
    // Looks right first (bw-rabb): an unmarked [review] criterion makes Merge ask, in a modal a script cannot press.
    const press = () => inWebview<boolean>(decisionScreen, `(() => { document.querySelectorAll('[data-mark="ok"][aria-pressed="false"]').forEach((b) => b.click()); document.getElementById('btn-merge').click(); return true; })()`);
    await clicks.around({ webview: decisionScreen, element: `document.getElementById('btn-merge')` }, 'Merge', press);
    // The panel replaces its page on every store change, so a click can land on a page being swapped out: press again,
    // unlogged, until the bead is queued, and count the presses as evidence.
    let presses = 1;
    let lastPress = Date.now();
    await until(`${MERGE} queued for merge`, async () => {
      const s = await show(DEMO, MERGE);
      if (s.status === 'closed' || (s.labels ?? []).includes('dispatch-merging')) {
        return true;
      }
      if (Date.now() - lastPress > 5000) {
        lastPress = Date.now();
        presses += (await press().catch(() => false)) ? 1 : 0;
      }
      return false;
    }, 90_000);
    evidence.mergePresses = presses;
    await until(`${MERGE} closed`, async () => (await show(DEMO, MERGE)).status === 'closed', 8 * 60_000);
    await until(`${MERGE}'s merged event`, () => hasStateTo(DEMO, MERGE, 'merged'), 60_000);
    const head = execFileSync('git', ['log', '--oneline', '-1', 'main'], { cwd: DEMO, encoding: 'utf8' }).trim();
    assert.ok(head.includes(`(${MERGE})`), `main's last commit is ${MERGE}'s squash: ${head}`);
    evidence.gitLog = head;
    const terminal = vscode.window.createTerminal({ name: 'main', cwd: DEMO });
    terminal.show();
    terminal.sendText('git log --oneline -1 main');
    await until('the git log terminal on screen', () => terminalPanelVisible(), 30_000);
    // The beat may already have run over its window by now: the commit on main is still held long enough to read.
    await sleep(RECORD ? 6000 : 300);
    await held(HOLDS.merge);

    // --- Section 4, 3:25 (bw-dbjw.8): back to the Dispatch panel, the epic's bar after the merge, held for the ending.
    clicks.mark('ending');
    held = beat();
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await palette('Beadweaver: Open Dispatch');
    await until('the Dispatch panel again', async () => (await inWebview<boolean>(DISPATCH, `!!(${epicRow})`)) === true, 60_000);
    evidence.barEnding = await bar();
    await held(HOLDS.ending);

    const events = await finish(OUT, capture, DEMO, scenarioStart, [ASK, BLOCKED, MERGE]);
    const failures = checkSection3Events(events, { askBead: ASK, mergeBead: MERGE });
    assert.deepStrictEqual(failures, [], `events.json: ${failures.join('; ')}`);
    evidence.events = events;
    evidence.clicksFile = clicks.write(OUT, scenarioStart);
    fs.writeFileSync(path.join(OUT, 'section3.json'), `${JSON.stringify({ ...evidence, notices }, null, 2)}\n`);
    terminal.dispose();
  });
});
