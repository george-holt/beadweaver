/**
 * The explainer film's sections 4, 5 and 7 (bw-zdzd.5; docs/demos/explainer/script.md 3:25-4:30, 4:30-5:25 and 6:15),
 * one take in the explainer workspace (scripts/demo/explainer/sections457.js seedSections457: Dale's epic and its
 * three children, .1 and .3 Ready, .2 waiting on .1, and seeded cost data on .3 for its Bill):
 *
 *   3:25  Sling Next Eligible Bead twice from the palette: no terminal opens, two beads Working.
 *   3:45  the Dispatch panel held under the PILOT slide.
 *   4:05  the farewell bead under Active Beads > Waiting on you as a Question: its stand-in asks in its own terminal,
 *         its Claude Code session file saying waiting (fake-claude.js BW_FAKE_TERMINAL_ASK, scripts/demo/terminal-ask.js,
 *         once both are seen Working); Talk brings the session forward, the answer is typed there, and it carries on.
 *         Since bw-eptd.7 that is how a Lite session asks: the script's Ask form is Gas City only (the human's call to
 *         film today's path, 2026-10-27).
 *   4:30  the README bead to Verifying, then Ready to merge, and its verify log opened.
 *   4:50  Merge... opens its decision screen: Customer value, Checks 5 of 5, the Bill (non-zero), the [review]
 *         criterion and the three buttons; Merge; "queued for merge"; it lands under Active Beads > Done, closed with a
 *         merged_commit.
 *   5:46  the Dispatch panel after the merge, under the guardrail paragraph (the refused push was dropped, 2026-10-28).
 *   6:50  the loop's real instance (bw-zdzd.7): this film's own bead, imported into the store only now, opened in its
 *         bead panel; the two criteria George's review of a cut added are typed into it and saved; then the Dispatch
 *         panel with the film epic's bar.
 *   7:21  the close: the README bead Done, the farewell bead Working, .2 Blocked behind it.
 *
 * Modelled on daleSection3.demo.ts (bw-dbjw.6); no bead fails the gate and there is no Show Session gag. As built today
 * (the human's call, 2026-10-27): View Verify Log is offered only on a failed bead, so the README bead's recorded log
 * is opened through the same command with its path, logged as a click on its Ready to merge row (bw-ruag offers the
 * verb there); the state bar has no Done segment, so the merged bead is shown under Active Beads > Done. Row clicks
 * stand in for a tree row's menu pick, as in daleSection3.demo.ts. Each beat is held for its window when recording.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ClickLog } from './clickLog';
import { autoAcceptDispatchPolicy } from './promoDialogs';
import { inDispatchPanel, inPage, inWebview, sidebarPaneText, terminalPanelVisible, until } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<Array<{ t: number; kind: string; beadId: string }>>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { bd, hasLabel, show } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'bd-poll.js')) as {
  bd(cwd: string, ...args: string[]): Promise<string>;
  hasLabel(cwd: string, id: string, label: string): Promise<boolean>;
  show(cwd: string, id: string): Promise<{ status: string; labels?: string[] }>;
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const LOG = process.env.BW_SESSION_LOG ?? '';
const RECORD = process.env.BW_PROMO_RECORD === '1';
const EPIC = process.env.BW_EXPLAINER_EPIC ?? '';
const ASK = process.env.BW_EXPLAINER_ASK_BEAD ?? '';
const MERGE = process.env.BW_EXPLAINER_MERGE_BEAD ?? '';
const BLOCKED = process.env.BW_EXPLAINER_BLOCKED_BEAD ?? '';
const ANSWER = process.env.BW_EXPLAINER_ANSWER ?? '';
const ANSWER_KEY = process.env.BW_EXPLAINER_ANSWER_KEY ?? '';
const HOLDS = JSON.parse(process.env.BW_EXPLAINER_HOLDS ?? '{}') as Record<'sling' | 'pilot' | 'ask' | 'verify' | 'decide' | 'guard' | 'use' | 'close', number>;
const LOOP_FILE = process.env.BW_EXPLAINER_LOOP_FILE ?? '';
const LOOP_EPIC = process.env.BW_EXPLAINER_LOOP_EPIC ?? '';
const LOOP_BEAD = process.env.BW_EXPLAINER_LOOP_BEAD ?? '';
const LOOP_ADDED = JSON.parse(process.env.BW_EXPLAINER_LOOP_ADDED ?? '[]') as string[];

const DECISION_BUTTONS = ['Merge', 'Reject with reason...', 'Accept and defer'];
const DISPATCH = `document_.querySelector('.tabs[role=tablist]')`;
const dispatchTab = `[...document.querySelectorAll('button[role=tab]')].find((b) => b.textContent.trim() === 'Dispatch')`;
const epicRowOf = (id: string): string => `[...document.querySelectorAll('.epic-row')].find((r) => (r.querySelector('.id') || {}).textContent === ${JSON.stringify(id)})`;
const epicRow = epicRowOf(EPIC);
/** The loop shot's bead panel: its form, for the film's own bead. */
const loopForm = `document_.getElementById('bead-form') && document_.getElementById('bead-form').getAttribute('data-bead-id') === ${JSON.stringify(LOOP_BEAD)}`;
const decisionScreen = `document_.getElementById('btn-merge') && document_.body.innerText.includes(${JSON.stringify(MERGE)})`;

/** The terminals' screens, as the DOM renderer draws them (sections457.js turns GPU acceleration off), one string per terminal. */
const terminalTexts = (): Promise<string[]> =>
  inPage<string[]>(`[...document.querySelectorAll('.xterm-rows')].map((r) => [...r.children].map((c) => c.textContent).join('\\n'))`);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const printed = (): string => {
  try {
    return fs.readFileSync(LOG, 'utf8');
  } catch {
    return '';
  }
};
const esc = (id: string): string => id.replace(/\./g, '\\.');

/** Starts a beat; the returned function waits out the rest of its `seconds` in the script when recording. */
function beat(): (seconds: number) => Promise<void> {
  const start = Date.now();
  return (seconds) => sleep(RECORD ? Math.max(0, seconds * 1000 - (Date.now() - start)) : 300);
}

const activePane = `[...document.querySelectorAll('.pane')].find((x) => { const h = x.querySelector('.pane-header'); return h && h.textContent.includes('Active Beads'); })`;
/** The Active Beads pane's row whose text matches `re` (a workbench-page expression), for the click log. */
const activeRow = (re: RegExp): string =>
  `[...(${activePane}?.querySelectorAll('.monaco-list-row') ?? [])].find((r) => ${re.toString()}.test(r.innerText.replace(/\\n/g, ' ')))`;

/** The Active Beads groups a beat opens: a group starts collapsed, and a tree keeps only rendered rows in the DOM. */
const OPEN_GROUPS = /^(Working|Waiting on you|Answer|Ready to merge|Done) \(/;

function expandGroups(): Promise<number> {
  return inPage<number>(
    `(() => { const p = ${activePane}; if (!p) return 0; let n = 0; for (const r of p.querySelectorAll('.monaco-list-row[aria-expanded="false"]')) { if (${OPEN_GROUPS.toString()}.test(r.innerText.replace(/\\n/g, ' '))) { r.click(); n++; } } return n; })()`,
  );
}

/**
 * Scrolls the Active Beads pane until a row matches `re` (under the group whose header matches `group`, when given),
 * leaving it on screen; returns the pane's text. The tree refreshes after the store, so a bead bd already calls closed
 * can still be drawn under Working for a moment.
 */
async function activeBeadsRow(what: string, re: RegExp, group?: RegExp, ms = 3 * 60_000): Promise<string> {
  let pane = '';
  await until(
    what,
    async () => {
      await vscode.commands.executeCommand('beadweaver.activeBeads.focus');
      await expandGroups();
      await sleep(200);
      pane = await sidebarPaneText('Active Beads', group ? undefined : re);
      return (group ? groupRows(pane, group) : pane.split('\n')).some((l) => re.test(l));
    },
    ms,
  ).catch((err: Error) => {
    throw new Error(`${err.message}; the pane read:\n${pane}\nsession log:\n${printed()}`);
  });
  return pane;
}

/** The pane's rows from the group header matching `header` up to the next group header. */
function groupRows(pane: string, header: RegExp): string[] {
  const lines = pane.split('\n');
  const at = lines.findIndex((l) => header.test(l));
  if (at < 0) {
    return [];
  }
  const end = lines.findIndex((l, i) => i > at && /^(Working|Waiting on you|Done) \(/.test(l));
  return lines.slice(at + 1, end < 0 ? undefined : end);
}

async function logged(id: string, ...parts: string[]): Promise<boolean> {
  const rows = JSON.parse(await bd(DEMO, 'comments', id, '--json')) as Array<{ text?: string }>;
  return rows.some((r) => r.text?.startsWith('bw-event') && parts.every((p) => r.text?.includes(p)));
}
const slung = (id: string): Promise<boolean> => logged(id, '"kind":"sling"');

async function metadataOf(id: string): Promise<Record<string, unknown>> {
  const shown = JSON.parse(await bd(DEMO, 'show', id, '--json')) as Array<{ metadata?: Record<string, unknown> }> | { metadata?: Record<string, unknown> };
  return (Array.isArray(shown) ? shown[0] : shown)?.metadata ?? {};
}
const parsed = (v: unknown): Record<string, unknown> => (typeof v === 'string' ? (JSON.parse(v) as Record<string, unknown>) : ((v ?? {}) as Record<string, unknown>));

suite('Explainer film, sections 4, 5 and 7: Sling twice, the ask, the verify log, the decision screen, Merge, the close (bw-zdzd.5)', function () {
  this.timeout(15 * 60_000);

  test('two beads Working, a question answered, a verify of 5 of 5, a non-zero Bill, the merge closed with its commit', async () => {
    assert.ok(DEMO && OUT && LOG && EPIC && ASK && MERGE && BLOCKED && ANSWER && ANSWER_KEY && HOLDS.sling && HOLDS.use && LOOP_FILE && LOOP_BEAD && LOOP_ADDED.length, 'run through scripts/demo/explainer/run.js --section 4,5,7');
    const scenarioStart = new Date().toISOString();
    const clicks = new ClickLog();
    const evidence: Record<string, unknown> = {};

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();
    // State-change toasts stay off the footage; the decision screen's "queued for merge." is the one the script shows.
    const notices: string[] = [];
    const warnings: string[] = [];
    const win = vscode.window as unknown as { showInformationMessage: (...a: unknown[]) => Thenable<unknown>; showWarningMessage: (...a: unknown[]) => Thenable<unknown> };
    const warn = win.showWarningMessage.bind(vscode.window);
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

    /** Runs `title` from the Command Palette: typed, the matching row logged as clicked, then accepted. */
    const palette = async (title: string): Promise<void> => {
      await vscode.commands.executeCommand('workbench.action.quickOpen', `>${title}`);
      const row = `document.querySelector('.quick-input-widget .monaco-list-row.focused')`;
      const offered = `(() => { const r = ${row}; if (!r) return null; const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? r.textContent : null; })()`;
      await until(`the palette offering ${title}`, async () => (await inPage<string | null>(offered))?.includes(title) === true, 30_000);
      await sleep(RECORD ? 900 : 100);
      await clicks.around({ page: row }, title, () => vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'));
    };
    const bar = (): Promise<string | null> =>
      inDispatchPanel<string | null>(`(() => { const r = ${epicRow}; const b = r && r.querySelector('.state-bar'); return b && b.getAttribute('aria-label'); })()`);
    const count = (label: string | null, group: string): number => Number(new RegExp(`\\b(\\d+) ${group}\\b`).exec(label ?? '')?.[1] ?? 0);

    // Where section 3 left off: the Dispatch panel on its Dispatch tab, the epic's bar showing two Ready and one Blocked.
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

    // --- 3:25: Sling twice. Two sessions start out of sight and both are Working; the third bead waits on the first.
    clicks.mark('sling');
    let held = beat();
    const slingFailed = (err: Error): never => {
      throw new Error(`${err.message}; warnings: ${JSON.stringify(warnings)}; notices: ${JSON.stringify(notices)}; session log:\n${printed()}`);
    };
    await palette('Beadweaver: Start Next Eligible Bead');
    await until('the first sling', async () => (await slung(ASK)) || (await slung(MERGE)), 60_000).catch(slingFailed);
    await sleep(RECORD ? 2500 : 300);
    await palette('Beadweaver: Start Next Eligible Bead');
    await until('both beads slung', async () => (await slung(ASK)) && (await slung(MERGE)), 60_000).catch(slingFailed);
    await until("the epic's bar with two Working and one Blocked", async () => {
      const b = await bar();
      return count(b, 'system working') === 2 && count(b, 'blocked') === 1;
    }, 60_000);
    evidence.barSlung = await bar();
    // Each session runs in a terminal of its own, created hidden (bw-eptd.2): none is shown and the panel stays closed.
    const shown = vscode.window.terminals.filter((t) => (t.creationOptions as vscode.TerminalOptions).hideFromUser !== true).map((t) => t.name);
    assert.deepStrictEqual(shown, [], 'no terminal opens: sessions run hidden');
    assert.strictEqual(await terminalPanelVisible(), false, 'the terminal panel stays closed');
    evidence.hiddenSessions = vscode.window.terminals.length;
    const slungPane = await activeBeadsRow('both beads under Active Beads › Working', new RegExp(`^${esc(MERGE)}\\b`));
    const working = groupRows(slungPane, /^Working \(/);
    assert.ok(/^Working \(2\)/m.test(slungPane), `Active Beads › Working holds two beads:\n${slungPane}`);
    assert.ok([ASK, MERGE].every((id) => working.some((r) => r.startsWith(`${id} `))), `${ASK} and ${MERGE} under Working:\n${slungPane}`);
    assert.ok(!(await hasLabel(DEMO, BLOCKED, 'dispatch-running')), `${BLOCKED} stays blocked on ${ASK}`);
    evidence.activeBeadsSlung = slungPane;
    await held(HOLDS.sling);

    // --- 3:45: the Dispatch panel under the PILOT slide.
    clicks.mark('pilot');
    held = beat();
    await held(HOLDS.pilot);

    // --- 4:05: the farewell bead under Waiting on you as a Question; Talk brings its session forward; the answer is
    // typed there and the session carries on (a Lite session asks in its own terminal since bw-eptd.7).
    clicks.mark('ask');
    held = beat();
    await until(`${ASK}'s session asking`, () => printed().includes('asking in its terminal'), 3 * 60_000);
    await until(`${ASK} waiting on you with a question`, async () => (await hasLabel(DEMO, ASK, 'dispatch-waiting')) && (await metadataOf(ASK)).waiting_reason === 'question', 60_000).catch(async (err: Error) => {
      const s = await show(DEMO, ASK).catch(() => undefined);
      throw new Error(`${err.message}; labels ${JSON.stringify(s?.labels)}; session log:\n${printed()}`);
    });
    const askRow = new RegExp(`^${esc(ASK)}\\b`);
    const waitingPane = await activeBeadsRow(`${ASK} under Waiting on you`, askRow, /^Waiting on you \(/, 60_000);
    assert.ok(groupRows(waitingPane, /^Waiting on you \(/).some((r) => r.startsWith(`${ASK} `)), `${ASK} under Waiting on you:\n${waitingPane}`);
    evidence.waitingOnYou = waitingPane;
    await sleep(RECORD ? 2000 : 100);
    await clicks.around({ page: activeRow(askRow) }, `Talk ${ASK}`, () => vscode.commands.executeCommand('beadweaver.showSessionBead', ASK));
    const question = /Type a number \(1-2\)/;
    let sessionScreen = '';
    await until(`${ASK}'s session and its question on screen`, async () => {
      sessionScreen = (await terminalTexts()).find((t) => question.test(t)) ?? '';
      return sessionScreen !== '' && (await terminalPanelVisible());
    }, 60_000);
    assert.match(sessionScreen, new RegExp(`\\d\\. ${ANSWER}`), `the question offers ${ANSWER}:\n${sessionScreen}`);
    evidence.sessionQuestion = sessionScreen;
    const session = vscode.window.terminals.find((t) => t.name === `bead ${ASK}`);
    assert.ok(session, `${ASK}'s terminal: ${vscode.window.terminals.map((t) => t.name).join(', ')}`);
    await sleep(RECORD ? 4000 : 100); // the question read
    await clicks.around({ page: `document.querySelector('.terminal.xterm.focus .xterm-screen') || document.querySelector('.xterm-screen')` }, ANSWER, () => session.sendText(ANSWER_KEY));
    const answered = `the human answered in the terminal: ${ANSWER}`;
    await until('the answer reaching the session', () => printed().includes(answered), 60_000);
    evidence.answered = printed().split('\n').find((l) => l.includes(answered));
    await until(`${ASK} Working again`, () => hasLabel(DEMO, ASK, 'dispatch-running'), 60_000);
    await sleep(RECORD ? 2500 : 100); // the session carrying on
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await held(HOLDS.ask);

    // --- 4:30: the README bead hands off; Verifying, then Ready to merge; its verify log opened from its row.
    clicks.mark('verify');
    held = beat();
    await until(`${MERGE} ready to merge`, () => hasLabel(DEMO, MERGE, 'dispatch-needs-merge'), 4 * 60_000).catch(async (err: Error) => {
      const s = await show(DEMO, MERGE).catch(() => undefined);
      throw new Error(`${err.message}; labels ${JSON.stringify(s?.labels)}; session log:\n${printed()}`);
    });
    const verify = parsed((await metadataOf(MERGE)).verify);
    const checks = (verify.checks ?? []) as Array<{ name: string; ok: boolean }>;
    assert.strictEqual(verify.passed, true, `${MERGE}'s verify passed: ${JSON.stringify(verify)}`);
    assert.deepStrictEqual(
      [checks.filter((c) => c.ok).length, checks.length],
      [5, 5],
      `${MERGE}'s verify checks read 5 of 5: ${JSON.stringify(checks)}`,
    );
    evidence.verifyChecks = checks.map((c) => `${c.name} ${c.ok ? 'ok' : 'FAILED'}`);
    const logPath = typeof verify.logPath === 'string' ? verify.logPath : '';
    assert.ok(logPath && fs.existsSync(logPath), `${MERGE}'s verify recorded its log: ${JSON.stringify(verify.logPath)}`);
    const mergeRow = new RegExp(`^${esc(MERGE)}\\b`);
    await activeBeadsRow(`${MERGE} under Ready to merge`, mergeRow, /^Waiting on you \(/, 60_000);
    await sleep(RECORD ? 2000 : 100);
    // View Verify Log is offered on a failed bead only (actionCatalogue.ts): the same command, given the log's path.
    await clicks.around({ page: activeRow(mergeRow) }, `View Verify Log ${MERGE}`, () => vscode.commands.executeCommand('beadweaver.viewVerifyLog', { id: MERGE, verifyLog: logPath }));
    await until('the verify log open', () => /verify-logs/.test(vscode.window.activeTextEditor?.document.uri.fsPath.replace(/\\/g, '/') ?? ''), 30_000);
    const verifyLog = vscode.window.activeTextEditor?.document.getText() ?? '';
    assert.match(verifyLog, /\[exit 0, /, `the verify log shows the rerun passing:\n${verifyLog}`);
    evidence.verifyLog = verifyLog;
    await sleep(RECORD ? 8000 : 100); // the log read, even when the wait for Ready to merge used up the beat
    await held(HOLDS.verify);

    // --- 4:50: Merge… on the README bead, its decision screen held on the Bill, Merge, and the bead under Done.
    clicks.mark('decide');
    held = beat();
    await clicks.around({ page: activeRow(mergeRow) }, `Merge… ${MERGE}`, () => vscode.commands.executeCommand('beadweaver.mergeReviewBead', MERGE));
    await until(`${MERGE}'s decision screen`, async () => (await inWebview<boolean>(decisionScreen, 'true')) === true, 60_000);
    const screen = await inWebview<string>(decisionScreen, `document.body.innerText`);
    // Its own heading, the epic description's "Customer value:" paragraph under it.
    assert.match(screen, /Customer value\s+people who run greet/, `the decision screen shows the epic's Customer value:\n${screen}`);
    assert.match(screen, /\(5 of 5\)/, `the decision screen's Checks read 5 of 5:\n${screen}`);
    const cost = /Cost\s*\$(\d+\.\d\d)/.exec(screen);
    assert.ok(cost && Number(cost[1]) > 0, `the Bill's total is non-zero:\n${screen}`);
    const criteria = screen.slice(screen.indexOf('Acceptance criteria'));
    assert.ok(/#2 \[review\]/.test(criteria) && criteria.indexOf('#2 [review]') < criteria.indexOf('#1'), `the [review] criterion comes first:\n${criteria}`);
    // The Why section's own Explain the cost button (bw-uzkw.4) is a btn- too; the decision is the last three.
    const buttons = (await inWebview<string[]>(decisionScreen, `[...document.querySelectorAll('button[id^=btn-]')].map((b) => b.textContent.trim())`)).slice(-3);
    assert.deepStrictEqual(buttons, DECISION_BUTTONS, 'the decision screen offers Merge, Reject with reason... and Accept and defer');
    evidence.decisionScreen = screen;
    evidence.billCost = `$${cost[1]}`;
    evidence.decisionButtons = buttons;
    // Hold on the Bill: scrolled into view for the pause.
    await inWebview<boolean>(decisionScreen, `(() => { const b = document.querySelector('.bill'); if (b) b.scrollIntoView({ block: 'center' }); return true; })()`);
    await sleep(RECORD ? 10_000 : 100);
    // Then down to the three buttons, so the logged click is where the pointer is drawn.
    await inWebview<boolean>(decisionScreen, `(() => { document.getElementById('btn-merge').scrollIntoView({ block: 'center' }); return true; })()`);
    await sleep(RECORD ? 2500 : 300);
    const press =() => inWebview<boolean>(decisionScreen, `(() => { document.getElementById('btn-merge').click(); return true; })()`);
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
    const merged = await metadataOf(MERGE);
    assert.match(String(merged.merged_commit ?? ''), /^[0-9a-f]{40}$/, `${MERGE} is closed with a merged_commit: ${JSON.stringify(merged)}`);
    evidence.mergedCommit = merged.merged_commit;
    assert.ok(notices.some((n) => n.endsWith('queued for merge.')), `"queued for merge." was shown: ${JSON.stringify(notices)}`);
    const donePane = await activeBeadsRow(`${MERGE} under Active Beads › Done`, new RegExp(`^${esc(MERGE)}\\b`), /^Done \(/, 60_000);
    assert.ok(groupRows(donePane, /^Done \(/).some((r) => r.startsWith(`${MERGE} `)), `${MERGE} under Done:\n${donePane}`);
    evidence.activeBeadsMerged = donePane;
    // The queue removes the bead's worktree right after closing its session; on Windows the session's terminal can still
    // hold it, and the bead waits under Tidy up for the reconciler's retry (mergeQueue.ts finish, reconcile.ts R3). Section
    // 7's hold is after that, so the merged bead is not shown needing you.
    const cleanupStart = Date.now();
    evidence.cleanupPendingAfterMerge = await hasLabel(DEMO, MERGE, 'dispatch-cleanup-pending');
    await until(`${MERGE}'s worktree cleaned up`, async () => !(await hasLabel(DEMO, MERGE, 'dispatch-cleanup-pending')), 3 * 60_000).catch(async (err: Error) => {
      const shown = JSON.parse(await bd(DEMO, 'show', MERGE, '--json').catch(() => '[]')) as Array<{ labels?: string[]; notes?: string; metadata?: Record<string, unknown> }>;
      const s = Array.isArray(shown) ? shown[0] : shown;
      const rows = JSON.parse(await bd(DEMO, 'comments', MERGE, '--json').catch(() => '[]')) as Array<{ text?: string }>;
      const worktree = String(s?.metadata?.git_worktree_path ?? '');
      throw new Error(
        `${err.message}; terminals ${JSON.stringify(vscode.window.terminals.map((t) => t.name))}; worktree ${worktree} exists ${worktree !== '' && fs.existsSync(worktree)}; ` +
          `labels ${JSON.stringify(s?.labels)}; notes ${JSON.stringify(s?.notes)}; last events ${JSON.stringify(rows.map((r) => r.text).filter((t) => t?.startsWith('bw-event')).slice(-8))}`,
      );
    });
    evidence.cleanupWaitMs = Date.now() - cleanupStart;
    await held(HOLDS.decide);

    // --- 5:46: the guardrail paragraph over the Dispatch panel after the merge (the refused push was dropped, 2026-10-28).
    clicks.mark('guard');
    held = beat();
    await palette('Beadweaver: Open Dispatch');
    await until('the Dispatch panel after the merge', async () => (await inWebview<boolean>(DISPATCH, `!!(${epicRow})`)) === true, 60_000);
    evidence.barGuard = await bar();
    await held(HOLDS.guard);

    // --- 6:50: the loop's real instance. This film's own bead (mirrored into the demo store now, so it was never in play
    // for Sling or Active Beads), its planned criteria on screen, then the two George's review of a cut added, typed in
    // and saved; then the Dispatch panel with the film epic's bar.
    clicks.mark('use');
    held = beat();
    await bd(DEMO, 'import', LOOP_FILE);
    await vscode.commands.executeCommand('beadweaver.openBead', LOOP_BEAD);
    await until(`${LOOP_BEAD}'s bead panel`, async () => (await inWebview<boolean>(loopForm, 'true')) === true, 60_000);
    const field = `document.getElementById('bf-acceptanceCriteria')`;
    const before = await inWebview<string>(loopForm, `(() => { const f = ${field}; f.scrollIntoView({ block: 'center' }); return f.value; })()`);
    assert.strictEqual(before.split('\n').length, 2, `${LOOP_BEAD} starts with its two planned criteria:\n${before}`);
    evidence.loopBefore = before;
    await sleep(RECORD ? 2500 : 100); // the planned criteria read
    await clicks.around({ webview: loopForm, element: field }, 'Acceptance criteria', () =>
      inWebview<boolean>(loopForm, `(() => { const f = ${field}; f.focus(); f.setSelectionRange(f.value.length, f.value.length); return true; })()`),
    );
    // Typed a few characters at a time, as a person would, each step an input event so the form marks itself edited.
    const typed = `\n${LOOP_ADDED.join('\n')}`;
    const step = RECORD ? 3 : typed.length;
    for (let i = step; i < typed.length + step; i += step) {
      await inWebview<boolean>(loopForm, `(() => { const f = ${field}; f.value = ${JSON.stringify(before)} + ${JSON.stringify(typed)}.slice(0, ${i}); f.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      await sleep(RECORD ? 60 : 0);
    }
    await sleep(RECORD ? 1200 : 100);
    const save = `document.getElementById('bf-save')`;
    await clicks.around({ webview: loopForm, element: save }, 'Save', () => inWebview<boolean>(loopForm, `(() => { ${save}.click(); return true; })()`));
    let saved = '';
    await until(`${LOOP_BEAD}'s new criteria saved`, async () => {
      const shown = JSON.parse(await bd(DEMO, 'show', LOOP_BEAD, '--json')) as Array<{ acceptance_criteria?: string }> | { acceptance_criteria?: string };
      saved = (Array.isArray(shown) ? shown[0] : shown)?.acceptance_criteria ?? '';
      return LOOP_ADDED.every((c) => saved.includes(c));
    }, 60_000);
    evidence.loopAfter = saved;
    await sleep(RECORD ? 3000 : 100); // the four criteria read
    await palette('Beadweaver: Open Dispatch');
    const loopBar = (): Promise<string | null> =>
      inDispatchPanel<string | null>(`(() => { const r = ${epicRowOf(LOOP_EPIC)}; const b = r && r.querySelector('.state-bar'); if (r) r.scrollIntoView({ block: 'center' }); return b && b.getAttribute('aria-label'); })()`);
    await until("the film epic's bar on the Dispatch panel", async () => ((await loopBar()) ?? '') !== '', 60_000);
    evidence.loopBar = await loopBar();
    await held(HOLDS.use);

    // --- 7:21: the close on the Dispatch panel: the README bead Done, the farewell bead still Working, .2 Blocked behind it.
    clicks.mark('close');
    held = beat();
    await inDispatchPanel<boolean>(`(() => { const r = ${epicRow}; if (r) r.scrollIntoView({ block: 'center' }); return true; })()`);
    await until("the epic's bar with one Working and one Blocked", async () => {
      const b = await bar();
      return count(b, 'needs you') === 0 && count(b, 'system working') === 1 && count(b, 'blocked') === 1 && count(b, 'ready') === 0;
    }, 60_000);
    evidence.barClose = await bar();
    const closePane = await activeBeadsRow(`${MERGE} under Done at the close`, new RegExp(`^${esc(MERGE)}\\b`), /^Done \(/, 60_000);
    assert.ok(groupRows(closePane, /^Working \(/).some((r) => r.startsWith(`${ASK} `)), `${ASK} still Working:\n${closePane}`);
    assert.ok(groupRows(closePane, /^Done \(/).some((r) => r.startsWith(`${MERGE} `)), `${MERGE} Done:\n${closePane}`);
    evidence.activeBeadsClose = closePane;
    await held(HOLDS.close);

    const events = await finish(OUT, capture, DEMO, scenarioStart, [ASK, BLOCKED, MERGE, LOOP_BEAD]);
    evidence.events = events;
    evidence.clicksFile = clicks.write(OUT, scenarioStart);
    fs.writeFileSync(path.join(OUT, 'sections457.json'), `${JSON.stringify({ ...evidence, notices, warnings }, null, 2)}\n`);
  });
});
