/**
 * The explainer film's Sling epic, Boundaries, Awareness, Steering and close (script.md sections 3's last beat, 5, 6, 7
 * and 9; bw-zdzd.5, restructured by bw-zdzd.9, Sling epic since bw-yhez), one take in the explainer workspace
 * (scripts/demo/explainer/sections457.js seedSections457: the spec-driven epic and its four pieces, 1 and 3 Ready, 2
 * waiting on 1, 4 on 2 and 3, and seeded cost data on 1 for its Bill; piece 3 is the farewell bead that asks, piece 1 the
 * one merged). The take keeps draft 1.2's name, sections457, and its `--section 4,5,7`.
 *
 * Each step waits for the phrase it illustrates (bw-zdzd.9; beatCues.ts, sections457.js CUES), the quoted words below;
 * a session's own pace (its question, its verify, the merge queue) is only started in time.
 *
 *   Sling epic  `Beadweaver: Start Epic…` and its preview's Confirm on "launch the whole epic", once instead of
 *               slinging twice: no terminal opens, pieces 1, 2 and 3 Working, the other five Blocked (the bar's Blocked
 *               segment lit on "the other five wait").
 *   Boundaries  The three under Active Beads > Working lit on "its own branch" (the handover beat; the film cuts to the
 *               gates diagram soon after). Then the trust beat, whose footage the film shows from "You can set up your
 *               rules" (the diagram carries "can build, but can't merge"): Show Gates there, the Merge gate's "Edit this
 *               gate..." lit with it, its Locked chip (the team policy sections457.js landTeamPolicy commits) on "the
 *               rules live where"; the take asserts each is on the page.
 *   Awareness   Active Beads > Working lit on "Working,", the bar's Blocked segment on "blocked,", Needs You on
 *               "waiting for you". Then the farewell bead under Needs You as a Question: its stand-in asks in its
 *               own terminal (fake-claude.js BW_FAKE_TERMINAL_ASK, scripts/demo/terminal-ask.js); Talk on "they come to
 *               you" brings the session forward, the answer is typed there on "answer a single question", and it
 *               carries on. Since bw-eptd.7 that is how a Lite session asks: the script's Ask form is Gas City only (the
 *               human's call to film today's path, 2026-10-27).
 *   Steering    the README bead Ready to merge on "nobody takes its word"; its verify log on "Beadweaver rebuilds"; its
 *               bead panel's acceptance criteria evidence lit on "evidence for every criterion", its Verify record
 *               (integrity, 5 of 5) on "tick its own boxes". Merge... opens its decision screen: the Customer value lit
 *               on "Then it tells you", the Bill (non-zero) on "what the work cost", the buttons on "judge for
 *               yourself", Reject with reason... on "send it back"; Merge on "You're steering"; "queued for merge".
 *   close       the Dispatch panel once the merge lands, closed with a merged_commit: the README bead under Active
 *               Beads > Done, the farewell bead Working, .2 Blocked behind it.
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
import { beatClock, CLEAR_HIGHLIGHTS, HIGHLIGHT } from './beatCues';
import { ClickLog } from './clickLog';
import { cardText, DRAWN_BEADS, FIT_GRAPH } from './depGraphStage';
import { layoutSidebar } from './explainerSidebar';
import { DISPATCH_TAB_LIST } from '../../views/centreView';
import { ACTIVE_BEADS_GROUP_LABEL } from '../../views/dispatchTrees';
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
const THIRD = process.env.BW_EXPLAINER_THIRD_ROOT ?? '';
const LANDED = process.env.BW_EXPLAINER_LANDED_BEAD ?? '';
/** Seconds the Sling beat's footage ran past its hold in takes 3 to 5 (bw-kcmp): 1.3 s, 1.5 s, 1.4 s on top of the narration's tail. */
const SLING_OVERSHOOT_S = 1.5;
const README = process.env.BW_EXPLAINER_README_BEAD ?? '';
const ANSWER = process.env.BW_EXPLAINER_ANSWER ?? '';
const ANSWER_KEY = process.env.BW_EXPLAINER_ANSWER_KEY ?? '';
const HOLDS = JSON.parse(process.env.BW_EXPLAINER_HOLDS ?? '{}') as Record<'sling' | 'parallel' | 'trust' | 'aware' | 'ask' | 'verify' | 'decide' | 'close', number>;

const DECISION_BUTTONS = ['Merge', 'Reject with reason...'];
const DISPATCH = `document_.querySelector('.tabs[role=tablist]')`;
/** The Command Palette's input box, the field `>command` is typed into. */
const QUICK_INPUT = `document.querySelector('.quick-input-widget .quick-input-box input')`;
/** The Graph tab, where the epic column (each epic-row and its state bar) shows; the panel opens on Now, which has none (bw-rdad). */
const GRAPH_LABEL = DISPATCH_TAB_LIST.find((t) => t.id === 'graph')?.label ?? assert.fail('DISPATCH_TAB_LIST no longer has a graph tab');
const graphTab = `[...document.querySelectorAll('button[role=tab]')].find((b) => b.textContent.trim() === ${JSON.stringify(GRAPH_LABEL)})`;
/** The Now tab, Awareness's view: its Working, Done and Needs You columns (bw-jewa). */
const NOW_LABEL = DISPATCH_TAB_LIST.find((t) => t.id === 'now')?.label ?? assert.fail('DISPATCH_TAB_LIST no longer has a now tab');
/** The Dispatch panel's Now tab button, and one of the Now board's columns by its label (Dispatch panel expressions). */
const NOW_TAB = `[...document.querySelectorAll('button[role=tab]')].find((t) => t.textContent.trim() === ${JSON.stringify(NOW_LABEL)})`;
const NOW_COLUMN = (label: string): string => `document.querySelector('section.now-col[aria-label=${JSON.stringify(label)}]')`;
/** The Dependencies tab, where the launch shows the plan's cards turning to running as each agent begins. */
const DEP_LABEL = DISPATCH_TAB_LIST.find((t) => t.id === 'dependencies')?.label ?? assert.fail('DISPATCH_TAB_LIST no longer has a dependencies tab');
const DEP_TAB = `[...document.querySelectorAll('button[role=tab]')].find((t) => t.textContent.trim() === ${JSON.stringify(DEP_LABEL)})`;
// The ledger row's one 7-state bar counts every open bead: this workspace has the one epic. (The per-epic column went in bw-qsau.)
const epicRow = `document.querySelector('.ledger')`;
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

/** Each step waits for the phrase it illustrates (beatCues.ts; sections457.js CUES and beatCues, bw-zdzd.9). */
const { beat, late } = beatClock(RECORD);

const activePane = `[...document.querySelectorAll('.pane')].find((x) => { const h = x.querySelector('.pane-header'); return h && h.textContent.includes('Active Beads'); })`;
/** The Active Beads pane's row whose text matches `re` (a workbench-page expression), for the click log. */
const activeRow = (re: RegExp): string =>
  `[...(${activePane}?.querySelectorAll('.monaco-list-row') ?? [])].find((r) => ${re.toString()}.test(r.innerText.replace(/\\n/g, ' ')))`;

/** The Active Beads groups a beat opens: a group starts collapsed, and a tree keeps only rendered rows in the DOM. */
// bw-hbeg's flat groups, named by the source's own constant (bw-jtmm: a renamed group fails scripts/check-demo-labels.js, not a take).
const GROUP = ACTIVE_BEADS_GROUP_LABEL;
/** A group header row: its label, then the " (count" the tree appends. `suffix` narrows the count, e.g. `2\\)`. */
const groupRe = (label: string, suffix = ''): RegExp => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(${suffix}`);
const WORKING = groupRe(GROUP.working);
const NEEDS_YOU = groupRe(GROUP.needsYou);
const DONE = groupRe(GROUP.done);
const OPEN_GROUPS = new RegExp(`^(${[GROUP.working, GROUP.needsYou, GROUP.done].join('|')}) \\(`);

/**
 * Opens every collapsed group header. The list draws only the rows in view, and with eight pieces Working pushes the other
 * groups below the fold (bw-kcmp), so it is opened from the bottom, then the top.
 */
async function expandGroups(): Promise<number> {
  const open = (): Promise<number> =>
    inPage<number>(
      `(() => { const p = ${activePane}; if (!p) return 0; let n = 0; for (const r of p.querySelectorAll('.monaco-list-row[aria-expanded="false"]')) { if (${OPEN_GROUPS.toString()}.test(r.innerText.replace(/\\n/g, ' '))) { r.click(); n++; } } return n; })()`,
    );
  const scroll = (deltaY: number): Promise<boolean> =>
    inPage<boolean>(
      `(() => { const p = ${activePane}; const l = p && p.querySelector('.monaco-list'); if (!l) return false; (l.querySelector('.monaco-scrollable-element') || l).dispatchEvent(new WheelEvent('wheel', { deltaY: ${deltaY}, deltaMode: 0, bubbles: true, cancelable: true })); return true; })()`,
    );
  let n = await open();
  for (const deltaY of [100_000, -100_000]) {
    await scroll(deltaY);
    await sleep(150);
    n += await open();
  }
  return n;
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
  const end = lines.findIndex((l, i) => i > at && OPEN_GROUPS.test(l));
  return lines.slice(at + 1, end < 0 ? undefined : end);
}

async function metadataOf(id: string): Promise<Record<string, unknown>> {
  const shown = JSON.parse(await bd(DEMO, 'show', id, '--json')) as Array<{ metadata?: Record<string, unknown> }> | { metadata?: Record<string, unknown> };
  return (Array.isArray(shown) ? shown[0] : shown)?.metadata ?? {};
}
const parsed = (v: unknown): Record<string, unknown> => (typeof v === 'string' ? (JSON.parse(v) as Record<string, unknown>) : ((v ?? {}) as Record<string, unknown>));

suite('Explainer film, Boundaries to the close: Sling twice, Awareness, the ask, the verify log, the decision screen, Merge, the close (bw-zdzd.5, bw-zdzd.9)', function () {
  this.timeout(15 * 60_000);

  test('three beads Working, a question answered, a verify of 5 of 5, a non-zero Bill, the merge closed with its commit', async () => {
    assert.ok(DEMO && OUT && LOG && EPIC && ASK && MERGE && BLOCKED && THIRD && README && ANSWER && ANSWER_KEY && HOLDS.sling && HOLDS.parallel && HOLDS.aware, 'run through scripts/demo/explainer/run.js --section 4,5,7');
    if (process.env.BW_EXPLAINER_FORCE_FAIL === '1') {
      // bw-ybjy: a take forced to fail at its first pane wait, to show its folder holds the failure and the pane it read.
      await activeBeadsRow('a row no pane has (forced failure)', /a row no pane has/, undefined, 4000);
    }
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
      await clicks.typed({ page: QUICK_INPUT }, `>${title}`, () => vscode.commands.executeCommand('workbench.action.quickOpen', `>${title}`));
      const row = `document.querySelector('.quick-input-widget .monaco-list-row.focused')`;
      const offered = `(() => { const r = ${row}; if (!r) return null; const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? r.textContent : null; })()`;
      await until(`the palette offering ${title}`, async () => (await inPage<string | null>(offered))?.includes(title) === true, 30_000);
      await sleep(RECORD ? 900 : 100);
      await clicks.around({ page: row }, title, () => vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'));
    };
    const bar = (): Promise<string | null> =>
      inDispatchPanel<string | null>(`(() => { const r = ${epicRow}; const b = r && r.querySelector('.state-bar'); return b && b.getAttribute('aria-label'); })()`);
    const count = (label: string | null, group: string): number => Number(new RegExp(`\\b(\\d+) ${group}\\b`).exec(label ?? '')?.[1] ?? 0);

    // Where section 3's take left off: the Dispatch panel on its Graph tab, the epic's bar showing three Ready and five Blocked.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.action.closePanel'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver'); // setup: before the capture starts
    await vscode.commands.executeCommand('beadweaver.openDispatch'); // setup: before the capture starts
    await until('the Dispatch panel', async () => (await inWebview<boolean>(DISPATCH, `!!${graphTab}`)) === true, 60_000);
    await inWebview<boolean>(DISPATCH, `(() => { ${graphTab}.click(); return true; })()`);
    // Three Ready: the epic's three roots, and no bead outside the epic is open (seed.js, bw-rzbq).
    await until("the ledger bar with three Ready", async () => /\b3 ready, 5 blocked\b/.test((await bar()) ?? ''), 60_000);
    evidence.barBefore = await bar();
    assert.match(evidence.barBefore as string, /\b3 ready, 5 blocked\b/, 'before launch the bar reads 3 Ready and 5 Blocked');
    evidence.sidebar = await layoutSidebar();
    await sleep(1500);

    const capture = maybeStartCapture(OUT);

    // --- Sling epic (the beat that closes script.md section 3), once, instead of slinging twice: its preview and Confirm.
    // Three sessions start out of sight and all are Working; the other five pieces wait on them.
    clicks.mark('sling');
    let b = beat('sling');
    const slingFailed = (err: Error): never => {
      throw new Error(`${err.message}; warnings: ${JSON.stringify(warnings)}; notices: ${JSON.stringify(notices)}; session log:\n${printed()}`);
    };
    await b.cue('start');
    const confirmPage = `document_.getElementById('confirm')`;
    await clicks.landed({ webview: confirmPage, element: `document.getElementById('confirm')` }, 'Sling epic', () => vscode.commands.executeCommand('beadweaver.startEpic', EPIC), 60_000);
    // The preview stays up while the narration names the plan -- three start, five wait -- and is confirmed once it has.
    await b.cue('confirm');
    await clicks.around({ webview: confirmPage, element: `document.getElementById('confirm')` }, 'Confirm', () => inWebview<boolean>(confirmPage, `(() => { document.getElementById('confirm').click(); return true; })()`));
    // The page changing as the agents start (George, 2026-11-20): the Dispatch panel brought forward on the Dependencies
    // graph -- the plan the viewer just saw drawn -- its cards turning from Ready to running one by one. The Now board waits
    // for Awareness.
    await b.cue('updates');
    await clicks.landed({ webview: DISPATCH, element: `document.querySelector('.tabs[role=tablist]')` }, 'Open Dispatch (after the launch)', () => vscode.commands.executeCommand('beadweaver.openDispatch'));
    await until('the Dispatch panel after the launch', async () => (await inWebview<boolean>(DISPATCH, `!!(${DEP_TAB})`)) === true, 60_000);
    await clicks.around({ webview: DISPATCH, element: DEP_TAB }, `${DEP_LABEL} tab`, () => inDispatchPanel<boolean>(`(() => { ${DEP_TAB}.click(); return true; })()`));
    // This epic's cards drawn (the workspace also holds the seed's other beads, so not a count).
    await until('the Dependencies graph drawn', async () => (await Promise.all([ASK, MERGE, THIRD, BLOCKED, README].map((id) => inDispatchPanel<string | null>(cardText(id))))).every((t) => t !== null), 60_000).catch(async (err: Error) => {
      throw new Error(`${err.message}; ${await inDispatchPanel<number>(DRAWN_BEADS)} cards drawn: ${await inDispatchPanel<string>(`[...document.querySelectorAll('.dep-canvas button[data-id]')].map((b) => b.getAttribute('data-id')).join(', ')`)}`);
    });
    // The eight pieces and nothing else: no "Other" group for a bead outside the epic (bw-rzbq).
    evidence.launchGraphBeads = await inDispatchPanel<string>(`[...document.querySelectorAll('.dep-canvas button[data-id]')].map((b) => b.getAttribute('data-id')).sort().join(',')`);
    assert.strictEqual(evidence.launchGraphBeads, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${EPIC}.${n}`).sort().join(','), 'the Dependencies graph holds the eight pieces');
    assert.strictEqual(await inDispatchPanel<boolean>(`![...document.querySelectorAll('body *')].some((e) => e.children.length === 0 && (e.textContent ?? '').trim() === 'Other')`), true, 'no "Other" group on the graph');
    evidence.launchGraphScale = await inDispatchPanel<number>(FIT_GRAPH);
    const cardsBefore = await Promise.all([ASK, MERGE, THIRD].map((id) => inDispatchPanel<string | null>(cardText(id))));
    // At least one agent begins on screen: its card's state word changes.
    await until('a root piece\'s card changing as its agent begins', async () => {
      const now = await Promise.all([ASK, MERGE, THIRD].map((id) => inDispatchPanel<string | null>(cardText(id))));
      return now.some((t, i) => t !== null && t !== cardsBefore[i]);
    }, 3 * 60_000).catch(slingFailed);
    evidence.launchCards = { before: cardsBefore, after: await Promise.all([ASK, MERGE, THIRD].map((id) => inDispatchPanel<string | null>(cardText(id)))) };
    // The beat's footage runs about a second past its hold (the next mark), and the film plays footage more than a second
    // over its narration faster (pacing.js): end the hold early so Sling epic plays at the speed it ran (bw-kcmp AC4).
    await b.held(HOLDS.sling - SLING_OVERSHOOT_S);

    // --- Boundaries' first beat, the handover (script.md section 5): the three agents Sling epic started, already working,
    // each on its own branch -- the three beads under Active Beads › Working lit. The wait for all three to be running
    // falls before its cue, so the film cuts it (assemble.js waitCuts).
    clicks.mark('parallel');
    b = beat('parallel');
    await until('all three ready pieces running', async () => (await Promise.all([ASK, MERGE, THIRD].map((id) => hasLabel(DEMO, id, 'dispatch-running')))).every(Boolean), 3 * 60_000).catch(slingFailed);
    await until("the epic's bar with three Working and five Blocked", async () => {
      const b = await bar();
      return count(b, 'system working') === 3 && count(b, 'blocked') + count(b, 'queued') === 5; // Sling epic queues the five that wait
    }, 60_000).catch(async (err: Error) => {
      throw new Error(`${err.message}; the bar reads: ${await bar()}`);
    });
    evidence.barSlung = await bar();
    assert.match(evidence.barSlung as string, /\b3 system working\b/i, 'on "Three pieces start" the bar reads 3 System working');
    // Each session runs in a terminal of its own, created hidden (bw-eptd.2): none is shown and the panel stays closed.
    const shown = vscode.window.terminals.filter((t) => (t.creationOptions as vscode.TerminalOptions).hideFromUser !== true).map((t) => t.name);
    assert.deepStrictEqual(shown, [], 'no terminal opens: sessions run hidden');
    assert.strictEqual(await terminalPanelVisible(), false, 'the terminal panel stays closed');
    evidence.hiddenSessions = vscode.window.terminals.length;
    const slungPane = await activeBeadsRow('both beads under Active Beads › Working', new RegExp(`^${esc(MERGE)}\\b`));
    const working = groupRows(slungPane, WORKING);
    // At least the three roots: Sling epic also queues the pieces that wait, and the tree lists those under Working as they are picked up (bw-kcmp).
    assert.ok(new RegExp(WORKING.source + '\\d+\\)', 'm').test(slungPane), `Active Beads › Working is listed:\n${slungPane}`);
    assert.ok([ASK, MERGE, THIRD].every((id) => working.some((r) => r.startsWith(`${id} `))), `${ASK}, ${MERGE} and ${THIRD} under Working:\n${slungPane}`);
    for (const waiting of [BLOCKED, README]) assert.ok(!(await hasLabel(DEMO, waiting, 'dispatch-running')), `${waiting} stays blocked behind the pieces it waits on`);
    evidence.activeBeadsSlung = slungPane;
    await b.cue('branch');
    evidence.workingLit = await inPage<boolean>(`(() => { const g = ${activeRow(groupRe(GROUP.working, '\\d+\\)'))}; return g ? ${HIGHLIGHT}(g) : false; })()`);
    await b.held(HOLDS.parallel);
    // The tree reuses its rows: a sidebar highlight left on would drift onto another row.
    await inPage<boolean>(CLEAR_HIGHLIGHTS);

    // --- Boundaries' second beat, trust (bw-qkbm): the film shows the gates diagram for "an agent can build, but can't
    // merge"; this footage starts on the rules. The user sets the rules (the Merge gate's effective policy, "Edit this
    // gate..."); they live where agents cannot edit them (the team's Locked chip, the floor no layer can go below).
    clicks.mark('trust');
    b = beat('trust');
    const gatesPage = `document_.querySelector('select') && document_.querySelector('[data-stage="ready"]')`;
    await b.cue('rules');
    await palette('Beadweaver: Show Gates');
    await until('the Gates page', async () => (await inWebview<boolean>(gatesPage, 'true')) === true, 60_000);
    const lightGates = (element: string): Promise<boolean> => inWebview<boolean>(gatesPage, `(() => { const e = ${element}; return e ? ${HIGHLIGHT}(e) : false; })()`);
    const stage = `document.querySelector('[data-stage="ready"]')`;
    const policy = `document.querySelector('[data-policy="merge"]')`;
    // What the page shows, asserted before it is lit.
    const stageText = await inWebview<string>(gatesPage, `${stage}.innerText`);
    assert.match(stageText, /Ready to merge/, `the Ready to merge stage:\n${stageText}`);
    const readyGate = await inWebview<string>(gatesPage, `[...document.querySelectorAll('section.gate')].map((g) => g.innerText).find((t) => /Merge approval/.test(t)) ?? ''`);
    assert.match(readyGate, /Approval/, `the Ready to merge gate names who checks (Approval):\n${readyGate}`);
    const policyText = await inWebview<string>(gatesPage, `${policy}?.innerText ?? ''`);
    assert.match(policyText, /Effective policy/, `the Merge gate's effective policy:\n${policyText}`);
    assert.match(policyText, /Locked/, `the team's Locked chip:\n${policyText}`);
    assert.match(policyText, /Edit this gate/, `Edit this gate… on the Merge gate:\n${policyText}`);
    assert.strictEqual(await inWebview<boolean>(gatesPage, `!!${policy}.querySelector('.chip.lock')`), true, 'the Locked chip is drawn');
    evidence.gatesStage = stageText;
    evidence.gatesPolicy = policyText;
    assert.ok(await lightGates(`${policy}.querySelector('[data-edit-gate]')`), 'Edit this gate… to light');
    await b.cue('locked');
    assert.ok(await lightGates(`${policy}.querySelector('.chip.lock')`), 'the Locked chip to light');
    await b.held(HOLDS.trust);
    await inWebview<boolean>(gatesPage, CLEAR_HIGHLIGHTS);
    // Back to the Dispatch panel for Awareness: its webview is the one the next beat reads.
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor'); // setup: the beat is over (held); this only restores the panel the next beat reads
    await clicks.landed({ webview: DISPATCH, element: `document.querySelector('.tabs[role=tablist]')` }, 'Open Dispatch (back from Gates)', () => vscode.commands.executeCommand('beadweaver.openDispatch'));
    await until('the Dispatch panel after the Gates page', async () => (await inWebview<boolean>(DISPATCH, `!!(${epicRow})`)) === true, 60_000);

    // --- Awareness: one place that says what every piece is doing -- Working, done, waiting for you -- each lit as it
    // is named, on the Dispatch panel's Now tab (not the Graph; bw-jewa): its Working, Done and Needs You columns.
    const nowTab = NOW_TAB;
    const nowColumn = NOW_COLUMN;
    const lightColumn = (label: string): Promise<boolean> => inDispatchPanel<boolean>(`(() => { const c = ${nowColumn(label)}; return c ? (${HIGHLIGHT}(c), true) : false; })()`);
    // Setup, before the beat's mark (unshown): the panel reopens on the tab it was left on (Dependencies, from the launch),
    // so land on Now and wait for its columns; the beat opens on the Now board, the first time the film shows it.
    await inDispatchPanel<boolean>(`(() => { const t = ${nowTab}; if (t) t.click(); return !!t; })()`);
    await until('the Now tab with its three columns', async () => (await inWebview<boolean>(DISPATCH, `${nowColumn('Working')} !== null && ${nowColumn('Done')} !== null && ${nowColumn('Needs the user')} !== null`)) === true, 60_000);
    await sleep(RECORD ? 500 : 50);
    clicks.mark('aware');
    b = beat('aware');
    const doneText = await inDispatchPanel<string>(`${nowColumn('Done')}.innerText`);
    assert.match(doneText, new RegExp(`\\b${LANDED}\\b`), `Done holds the landed spec bead:\n${doneText}`);
    assert.doesNotMatch(doneText, /unblocked|demo-outline/, `Done shows the landed bead alone:\n${doneText}`);
    evidence.nowDone = doneText;
    await b.cue('working');
    evidence.awareWorking = await lightColumn('Working');
    await b.cue('done');
    evidence.awareDone = await lightColumn('Done');
    await b.cue('waiting');
    evidence.awareWaiting = await lightColumn('Needs the user');
    await b.held(HOLDS.aware);
    await inPage<boolean>(CLEAR_HIGHLIGHTS);
    await inDispatchPanel<boolean>(CLEAR_HIGHLIGHTS);

    // --- The ask: the farewell bead under Needs You as a Question; Talk brings its session forward; the answer is
    // typed there and the session carries on (a Lite session asks in its own terminal since bw-eptd.7).
    clicks.mark('ask');
    b = beat('ask');
    await until(`${ASK}'s session asking`, () => printed().includes('asking in its terminal'), 3 * 60_000);
    await until(`${ASK} waiting on you with a question`, async () => (await hasLabel(DEMO, ASK, 'dispatch-waiting')) && (await metadataOf(ASK)).waiting_reason === 'question', 3 * 60_000).catch(async (err: Error) => {
      const s = await show(DEMO, ASK).catch(() => undefined);
      const dir = process.env.CLAUDE_CONFIG_DIR ?? '';
      const files = (d: string): string[] => { try { return fs.readdirSync(d, { recursive: true }).map(String); } catch (e) { return [`(${(e as Error).message})`]; } };
      const sessionFiles = files(path.join(dir, 'sessions')).map((f) => { try { return fs.readFileSync(path.join(dir, 'sessions', f), 'utf8'); } catch { return f; } });
      const meta: Record<string, unknown> = await metadataOf(ASK).catch(() => ({}));
      throw new Error(`${err.message}; labels ${JSON.stringify(s?.labels)}; config dir ${dir}: session files ${JSON.stringify(sessionFiles)}, projects ${JSON.stringify(files(path.join(dir, 'projects')))}; dispatch_session ${String(meta.dispatch_session)}, worktree ${String(meta.git_worktree_path)}, waiting_reason ${String(meta.waiting_reason)}; session log:\n${printed()}`);
    });
    const askRow = new RegExp(`^${esc(ASK)}\\b`);
    const waitingPane = await activeBeadsRow(`${ASK} under Needs You`, askRow, NEEDS_YOU, 60_000);
    assert.ok(groupRows(waitingPane, NEEDS_YOU).some((r) => r.startsWith(`${ASK} `)), `${ASK} under Needs You:\n${waitingPane}`);
    evidence.waitingOnYou = waitingPane;
    // With eight pieces the list is longer than the pane (bw-kcmp): read again until the row itself is in view, so Talk's pointer can land on it.
    await activeBeadsRow(`${ASK}'s row on screen`, askRow, undefined, 60_000);
    await b.cue('arrives');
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
    await b.cue('answer');
    await clicks.typed({ page: `document.querySelector('.terminal.xterm.focus .xterm-screen') || document.querySelector('.xterm-screen')` }, ANSWER, () => session.sendText(ANSWER_KEY));
    const answered = `the human answered in the terminal: ${ANSWER}`;
    await until('the answer reaching the session', () => printed().includes(answered), 60_000);
    evidence.answered = printed().split('\n').find((l) => l.includes(answered));
    await until(`${ASK} Working again`, () => hasLabel(DEMO, ASK, 'dispatch-running'), 60_000);
    await sleep(RECORD ? 1000 : 100); // the session carrying on
    await clicks.around({ page: `document.querySelector('.part.panel')` }, 'Close the panel', () => vscode.commands.executeCommand('workbench.action.closePanel'));
    await b.held(HOLDS.ask);

    // --- Steering: the README bead hands off; Verifying, then Ready to merge; its verify log opened from its row.
    clicks.mark('verify');
    b = beat('verify');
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
    const mergeRow = new RegExp(`^${esc(MERGE)}\\b`);
    await b.cue('word');
    await activeBeadsRow(`${MERGE} under Needs You`, mergeRow, NEEDS_YOU, 60_000);
    await activeBeadsRow(`${MERGE}'s row on screen`, mergeRow, undefined, 60_000); // the list is longer than the pane (bw-kcmp)
    // Not the raw verify log (George, 2026-11-20): the decision screen, which shows what verify found as a person reads it --
    // the Checks (rebuilt and retested on the latest code, 5 of 5), then each criterion with its evidence embedded.
    await b.cue('rebuild');
    await clicks.around({ page: activeRow(mergeRow) }, `Merge… ${MERGE}`, () => vscode.commands.executeCommand('beadweaver.mergeReviewBead', MERGE));
    await until(`${MERGE}'s decision screen`, async () => (await inWebview<boolean>(decisionScreen, 'true')) === true, 60_000);
    const heading = (text: string): string => `[...document.querySelectorAll('h2')].find((h) => h.textContent.trim().startsWith(${JSON.stringify(text)}))`;
    // A section is its <h2> and the elements after it up to the next <h2> (decisionHtml.ts section()).
    const sectionText = (text: string): string =>
      `(() => { const out = []; for (let e = ${heading(text)}?.nextElementSibling; e && e.tagName !== 'H2'; e = e.nextElementSibling) out.push(e.innerText); return out.join('\\n'); })()`;
    const scrollTo = (element: string): Promise<boolean> => inWebview<boolean>(decisionScreen, `(() => { const e = ${element}; if (!e) return false; e.scrollIntoView({ block: 'start', behavior: 'smooth' }); return true; })()`);
    assert.ok(await scrollTo(heading('Checks')), 'the decision screen\'s Checks');
    evidence.checksSection = await inWebview<string>(decisionScreen, sectionText('Checks'));
    assert.match(String(evidence.checksSection), /\(5 of 5\)/, `the Checks read 5 of 5:\n${evidence.checksSection}`);
    assert.match(String(evidence.checksSection), /\bintegrity\b/, `the Checks name the test-integrity check:\n${evidence.checksSection}`);
    // The Checks' run of the gate (bw-harn): the pytest command, relative, with a real count and duration (decisionHtml.ts runsTable).
    const checksRow = await inWebview<{ command: string; exit: string; passing: number; failing: number; duration: string } | null>(
      decisionScreen,
      `(() => { const row = [...document.querySelectorAll('table.runs tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.innerText.trim())).find((c) => c.length === 5 && /pytest/.test(c[0]));
        return row ? { command: row[0], exit: row[1], passing: Number(row[2]), failing: Number(row[3]), duration: row[4] } : null; })()`,
    );
    assert.ok(checksRow, `the Checks show the pytest run:\n${evidence.checksSection}`);
    assert.strictEqual(checksRow.command, 'python -m pytest -q', 'the Checks command is pytest');
    assert.ok(checksRow.passing >= 1, `the Checks show at least one passing test: ${JSON.stringify(checksRow)}`);
    assert.strictEqual(checksRow.failing, 0, `no failing tests: ${JSON.stringify(checksRow)}`);
    assert.ok(/[1-9]/.test(checksRow.duration), `a non-zero duration: ${JSON.stringify(checksRow)}`);
    assert.ok(!/Z:\/|\.beads\/worktrees/i.test(checksRow.command.replace(/\\/g, '/')), `no path into the Beadweaver checkout in the command: ${checksRow.command}`);
    evidence.checksRow = checksRow;
    await b.cue('evidence');
    assert.ok(await scrollTo(heading('Acceptance criteria')), 'the criteria and their evidence');
    // Each criterion's screenshot embedded beside it, loaded (bw-msxj.14), and its evidence line the test run's summary.
    await until('the criteria\'s screenshots loaded', async () => (await inWebview<number>(decisionScreen, `[...document.querySelectorAll('img')].filter((i) => i.complete && i.naturalWidth > 0 && /hello-run|pytest-run/.test(i.alt)).length`)) === 2, 30_000);
    evidence.criteriaEvidence = await inWebview<string>(decisionScreen, sectionText('Acceptance criteria'));
    assert.match(String(evidence.criteriaEvidence), /6 passed/, `the test run's summary under its criterion:\n${evidence.criteriaEvidence}`);
    await b.cue('testing');
    await b.held(HOLDS.verify);

    // --- The decision screen from its top: what was assembled, the Bill, Merge; the bead queued for merge.
    clicks.mark('decide');
    b = beat('decide');
    await inWebview<boolean>(decisionScreen, `(() => { window.scrollTo({ top: 0 }); return true; })()`);
    const screen = await inWebview<string>(decisionScreen, `document.body.innerText`);
    // Its own heading, the epic description's "Customer value:" paragraph under it.
    assert.match(screen, /Customer value\s+someone at a terminal is greeted/, `the decision screen shows the epic's Customer value:\n${screen}`);
    assert.match(screen, /\(5 of 5\)/, `the decision screen's Checks read 5 of 5:\n${screen}`);
    const cost = /Cost\s*\$(\d+\.\d\d)/.exec(screen);
    assert.ok(cost && Number(cost[1]) > 0, `the Bill's total is non-zero:\n${screen}`);
    const criteria = screen.slice(screen.indexOf('Acceptance criteria'));
    // Piece 1 (Say hello) has the one criterion, no [review]: that one is piece 4's, which waits on pieces 2 and 3.
    assert.ok(/#1\s/.test(criteria) && !/\[review\]/.test(criteria), `the decision screen lists the criterion of ${MERGE}:\n${criteria}`);
    // The Why section's own Explain the cost button (bw-uzkw.4) is a btn- too; the decision is the last two. Accept and defer
    // is offered only with a [review] criterion (decisionHtml.ts), which piece 1 has none of.
    const buttons = (await inWebview<string[]>(decisionScreen, `[...document.querySelectorAll('button[id^=btn-]')].map((b) => b.textContent.trim())`)).slice(-2);
    assert.deepStrictEqual(buttons, DECISION_BUTTONS, 'the decision screen offers Merge and Reject with reason...');
    evidence.decisionScreen = screen;
    evidence.billCost = `$${cost[1]}`;
    evidence.decisionButtons = buttons;
    // Each part of the screen lit as the narration names it: what was assembled, the cost, the question, the way back.
    const light = (element: string): Promise<boolean> => inWebview<boolean>(decisionScreen, `(() => { const e = ${element}; return e ? ${HIGHLIGHT}(e) : false; })()`);
    await b.cue('data');
    assert.ok(await light(`[...document.querySelectorAll('h2')].find((h) => h.textContent.trim() === 'Customer value')?.nextElementSibling`), 'the Customer value to light');
    await b.cue('cost');
    assert.ok(await light(`document.querySelector('.bill')`), 'the Bill to light');
    await b.cue('asks');
    assert.ok(await light(`document.getElementById('btn-merge').parentElement`), 'the decision buttons to light');
    await b.cue('back');
    assert.ok(await light(`document.getElementById('btn-reject')`), 'Reject with reason... to light');
    await b.cue('steer');
    await light(`document.getElementById('btn-merge')`);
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
    // The queue can label the bead merging a moment before the panel's toast goes up: wait for it rather than race it.
    await until('"queued for merge." shown', () => notices.some((n) => n.endsWith('queued for merge.')), 30_000).catch((err: Error) => {
      throw new Error(`${err.message}; notices: ${JSON.stringify(notices)}`);
    });
    await b.held(HOLDS.decide);
    // The close is a blank slide and the title card (assemble.js): the take ends on the decision, the merge queued.

    const events = await finish(OUT, capture, DEMO, scenarioStart, [ASK, BLOCKED, MERGE]);
    evidence.events = events;
    evidence.lateCues = late;
    // Every visible action of this take has a pointer target and a time in clicks.json (bw-ccnp; the list is scripts/demo/explainer/pointer-targets.js's).
    clicks.assertLogged([
      'Type >Beadweaver: Show Gates', 'Beadweaver: Show Gates', 'Open Dispatch (back from Gates)', 'Sling epic', 'Confirm', 'Open Dispatch (after the launch)', `${DEP_LABEL} tab`, `Talk ${ASK}`, `Type ${ANSWER}`, 'Close the panel',
      `Merge… ${MERGE}`, 'Merge',
    ]);
    evidence.clicksFile = clicks.write(OUT, scenarioStart);
    fs.writeFileSync(path.join(OUT, 'sections457.json'), `${JSON.stringify({ ...evidence, notices, warnings }, null, 2)}\n`);
  });
});
