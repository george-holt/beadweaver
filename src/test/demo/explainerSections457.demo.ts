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
 *   Sling epic  The user opens the epic's menu from the ⋯ on its header on the Dependencies graph on "launch the whole epic"
 *               (the pointer rests on it first; the menu is the page's own, frame.js `window.menuStyle`, read and clicked through
 *               contextMenu.ts), Start Epic… is picked from it, the preview of its
 *               pieces is read, its page scrolls to its buttons on "a cap on how many run at once" and Confirm lands on
 *               "the plan goes in", once instead of slinging twice: no terminal opens, pieces 1, 2 and 3 Working, the other five
 *               Queued (dispatch-queued, waiting for their blockers to close; bw-gzbt).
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
 *               (integrity, all passed) on "tick its own boxes". Merge... opens its decision screen: the Customer value lit
 *               on "Only you know" (the Bill is on the screen but not lit: the cost was dropped from the film), the buttons on "judge for
 *               yourself", Reject with reason... on "send it back"; Merge on "You're steering"; "queued for merge".
 *   close       the Dispatch panel once the merge lands, closed with a merged_commit: the README bead under Active
 *               Beads > Done, the farewell bead Working, .2 Blocked behind it.
 *
 * Modelled on daleSection3.demo.ts (bw-dbjw.6); no bead fails the gate and there is no Show Session gag. As built today
 * (the human's call, 2026-10-27): View Verify Log is offered only on a failed bead, so the README bead's recorded log
 * is opened through the same command with its path, logged as a click on its Ready to merge row (bw-ruag offers the
 * verb there); the state bar has no Done segment, so the merged bead is shown under Active Beads > Done. Row clicks
 * stand in for a tree row's menu pick, as in daleSection3.demo.ts. Each beat is held for its window when recording.
 *
 * The sidebar is closed for the whole take (bw-vjme): wherever this header says Active Beads, the take lights the Dependencies
 * graph's running cards (Boundaries) or clicks the bead's card on the Now board (Talk, Merge…) instead.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { beatClock, CLEAR_HIGHLIGHTS, HIGHLIGHT } from './beatCues';
import { Region, regionOf } from './explainerRegions';
import { ClickLog } from './clickLog';
import { rightClickPick, screenshot } from './contextMenu';
import { cardText, DRAWN_BEADS, FIT_GRAPH } from './depGraphStage';
import { DISPATCH_TAB_LIST } from '../../views/centreView';
import { autoAcceptDispatchPolicy } from './promoDialogs';
import { TITLE_BAR_HIDDEN, inDispatchPanel, inPage, inWebview, terminalPanelVisible, until } from './promoUi';
import { stateBarCount } from './stateBarCount';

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

/** The paint label logged when the Dispatch panel is back after the Gates page (sections457.js DISPATCH_BACK_PAINT). */
const DISPATCH_BACK_PAINT = 'Dispatch panel back from Gates';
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
/** How long the epic's right-click menu is on screen before Start Epic… is picked, in milliseconds when recording: long enough to read it (bw-ddse). */
const MENU_HOLD_MS = 1500;
/** How long the pointer rests on the decision screen's Merge before it is pressed: its glide there (600 ms) and a beat to see where it is. */
const MERGE_REST_MS = 1400;
/** How long the film's pointer rests on the epic's ⋯ before it is clicked: its glide there (600 ms) and a beat. */
const POINT_REST_MS = 1600;
/** Seconds the Sling beat's footage ran past its hold in takes 3 to 5 (bw-kcmp): 1.3 s, 1.5 s, 1.4 s on top of the narration's tail. */
const SLING_OVERSHOOT_S = 1.5;
/** Seconds the graph is held for the cold open between two beats (sections457.js COLD_OPEN_HOLD_S, which also delays the question by it). */
const COLD_OPEN_HOLD_S = Number(process.env.BW_EXPLAINER_COLD_OPEN_HOLD ?? '0');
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
/** The epic's header box on the Dependencies graph: its right-click menu is the bead menu of an epic (epicBox.tsx contextProps, `beadEpic`). */
const epicHeader = `document.querySelector('[data-epic=${JSON.stringify(EPIC)}]')`;
/** The menu item that starts the epic (package.json beadweaver.startEpic, "Beadweaver: Start Epic…"). */
const START_EPIC_ITEM = /Start Epic/;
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

/** Each step waits for the phrase it illustrates (beatCues.ts; sections457.js CUES and beatCues, bw-zdzd.9). */
const { beat, late } = beatClock(RECORD);

/**
 * A bead's card on the Dispatch panel's Now board, in its column (a Dispatch panel expression). The sidebar is closed for the
 * whole take (bw-vjme), so every row the take once read and clicked in Active Beads is this card instead.
 */
const nowCard = (id: string, column: string): string => `document.querySelector('section.now-col[aria-label=${JSON.stringify(column)}] button.card[data-id=${JSON.stringify(id)}]')`;

/** Lands on the Now tab and waits for `id`'s card in `column`; returns the card's text. */
async function boardCard(what: string, id: string, column: string, ms = 3 * 60_000): Promise<string> {
  let text = '';
  await until(
    what,
    async () => {
      await inDispatchPanel<boolean>(`(() => { const t = ${NOW_TAB}; if (t && t.getAttribute('aria-selected') !== 'true') t.click(); return !!t; })()`);
      text = await inDispatchPanel<string>(`(() => { const c = ${nowCard(id, column)}; return c ? c.innerText : ''; })()`);
      return text !== '';
    },
    ms,
  ).catch((err: Error) => {
    throw new Error(`${err.message}; session log:\n${printed()}`);
  });
  return text;
}

async function metadataOf(id: string): Promise<Record<string, unknown>> {
  const shown = JSON.parse(await bd(DEMO, 'show', id, '--json')) as Array<{ metadata?: Record<string, unknown> }> | { metadata?: Record<string, unknown> };
  return (Array.isArray(shown) ? shown[0] : shown)?.metadata ?? {};
}
const parsed = (v: unknown): Record<string, unknown> => (typeof v === 'string' ? (JSON.parse(v) as Record<string, unknown>) : ((v ?? {}) as Record<string, unknown>));

suite('Explainer film, Boundaries to the close: Sling epic, Awareness, the ask, the verify log, the decision screen, Merge, the close (bw-zdzd.5, bw-zdzd.9)', function () {
  this.timeout(15 * 60_000);

  test('three beads Working, a question answered, a verify with every check passed, a plan Bill of two shares, the merge closed with its commit', async () => {
    assert.ok(DEMO && OUT && LOG && EPIC && ASK && MERGE && BLOCKED && THIRD && README && ANSWER && ANSWER_KEY && HOLDS.sling && HOLDS.parallel && HOLDS.aware, 'run through scripts/demo/explainer/run.js --section 4,5,7');
    if (process.env.BW_EXPLAINER_FORCE_FAIL === '1') {
      // bw-ybjy: a take forced to fail at its first pane wait, to show its folder holds the failure and the pane it read.
      await boardCard('a card no board has (forced failure)', 'bw-nonexistent', 'Working', 4000);
    }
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

    // Where section 3's take left off: the Dispatch panel on its Graph tab, the epic's bar showing three Ready and five Waiting on other beads.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.action.closePanel'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver'); // setup: before the capture starts
    await vscode.commands.executeCommand('beadweaver.openDispatch'); // setup: before the capture starts
    await until('the Dispatch panel', async () => (await inWebview<boolean>(DISPATCH, `!!${graphTab}`)) === true, 60_000);
    // On the Dependencies graph, where section 3's take left the plan drawn: the launch starts from the epic's header there (bw-ddse).
    await inWebview<boolean>(DISPATCH, `(() => { ${DEP_TAB}.click(); return true; })()`);
    await until('the epic header on the Dependencies graph', async () => (await inDispatchPanel<boolean>(`!!${epicHeader}`)) === true, 60_000);
    await inDispatchPanel<number>(FIT_GRAPH);
    // Three Ready: the epic's three roots, and no bead outside the epic is open (seed.js, bw-rzbq).
    await until('the ledger bar with three Ready and five Waiting on other beads', async () => {
      const now = await bar();
      return stateBarCount(now, 'ready') === 3 && stateBarCount(now, 'blocked') === 5;
    }, 60_000).catch(async (err: Error) => {
      throw new Error(`${err.message}; the bar reads: ${await bar()}`);
    });
    evidence.barBefore = await bar();
    // The sidebar closed for the whole take (bw-vjme): the camera never shows a fragment of it.
    await vscode.commands.executeCommand('workbench.action.closeSidebar'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar'); // setup: before the capture starts
    evidence.sidebar = await inPage<boolean>(`(() => { const s = document.querySelector('.part.sidebar'); return !s || s.offsetWidth === 0; })()`);
    assert.strictEqual(evidence.sidebar, true, 'the sidebar is closed before the capture starts');
    // No window title in the picture (bw-dwuv): the window's title bar is the native one, outside the page and under the
    // recorded region, and the page draws none of its own (no title text, no File, Edit menu, no command center).
    evidence.titleBar = await inPage<boolean>(TITLE_BAR_HIDDEN);
    assert.strictEqual(
      evidence.titleBar,
      true,
      `the page draws no title bar: the window title is not in the picture; ${await inPage<string>(`JSON.stringify({ bar: document.querySelector('.part.titlebar')?.offsetHeight, menubar: document.querySelector('.menubar')?.offsetHeight, cc: document.querySelector('.command-center')?.offsetHeight, edh: /Extension Development Host/.test(document.body.innerText), cls: document.body.className })`)}`,
    );
    await sleep(1500);

    const capture = maybeStartCapture(OUT);

    // --- Sling epic (the beat that closes script.md section 3), once, instead of slinging twice: its preview and Confirm.
    // Three sessions start out of sight and all are Working; the other five pieces wait on them.
    clicks.mark('sling');
    let b = beat('sling');
    const slingFailed = (err: Error): never => {
      throw new Error(`${err.message}; warnings: ${JSON.stringify(warnings)}; notices: ${JSON.stringify(notices)}; session log:\n${printed()}`);
    };
    // The viewer sees the user launch the epic (bw-ddse): the epic's ⋯ button on its header on the Dependencies graph, the menu
    // it opens, Start Epic… picked from it. The beat's footage opens on the graph, so the film shows the menu opening, not a
    // preview already there. The pointer moves onto the ⋯ and rests there first, so the menu opens from what the viewer sees.
    const epicMore = { webview: DISPATCH, element: `${epicHeader}.querySelector('.epic-more')` };
    const regions: Record<string, Region> = {};
    await b.cue('start');
    await clicks.hover(epicMore, 'Point at the epic menu');
    await sleep(RECORD ? POINT_REST_MS : 100);
    const confirmPage = `document_.getElementById('confirm')`;
    const picked = await rightClickPick(clicks, epicMore, START_EPIC_ITEM, { rightClick: 'Open the epic menu', pick: 'Start Epic…' }, 0, async () => {
      // The menu with the header it opened on, as the film frames the stretch while the menu is up (assemble.js regionFrame).
      const header = await regionOf(DISPATCH, [epicHeader]);
      const menu = await inPage<Region | null>(`(() => { const m = document.querySelector('.context-view .monaco-menu'); if (!m) return null; const b = m.getBoundingClientRect(); return { left: b.left / innerWidth, top: b.top / innerHeight, right: b.right / innerWidth, bottom: b.bottom / innerHeight }; })()`);
      assert.ok(menu, 'the menu is open to measure');
      regions.menu = { left: Math.min(menu.left, header.left), top: Math.min(menu.top, header.top), right: Math.max(menu.right, header.right), bottom: Math.max(menu.bottom, header.bottom) };
      // The menu is held on screen so it can be read, and watched while it is: if it closes before its item is picked, say when and why.
      const openedAt = Date.now();
      while (Date.now() - openedAt < (RECORD ? MENU_HOLD_MS : 100)) {
        await sleep(100);
        const state = await inPage<{ open: boolean; focus: boolean; active: string }>(`({ open: !!document.querySelector('.context-view .monaco-menu .action-menu-item'), focus: document.hasFocus(), active: String(document.activeElement && document.activeElement.className).slice(0, 60) })`);
        assert.ok(state.open, `the epic menu closed ${Date.now() - openedAt} ms after it opened: ${JSON.stringify(state)}`);
      }
    });
    evidence.epicMenu = picked.items;
    // Only the pick opens the preview: nothing else has started the epic.
    await until('the Start preview with its text and Confirm', async () => (await inWebview<boolean>(confirmPage, `!!document.getElementById('confirm') && document.body.innerText.trim().length > 40`)) === true, 60_000);
    // Where the preview's list of pieces sits in the window: the film frames the beat on it (assemble.js regionFrame).
    regions.list = await regionOf(confirmPage, [`document.querySelector('ul')`]);
    // The list is read for as long as the narration names the plan -- three start, five wait -- then the camera goes to the buttons.
    await b.cue('buttons');
    // The page scrolls to its buttons, as the user's would, and they are measured where they come to rest.
    await inWebview<boolean>(confirmPage, `(() => { document.querySelector('.actions').scrollIntoView({ block: 'end', behavior: 'smooth' }); return true; })()`);
    await sleep(RECORD ? 900 : 100);
    regions.buttons = await regionOf(confirmPage, [`document.querySelector('.actions')`]);
    evidence.regions = regions;
    // Confirm as the plan goes in: its button in frame.
    await b.cue('confirm');
    await clicks.around({ webview: confirmPage, element: `document.getElementById('confirm')` }, 'Confirm', () => inWebview<boolean>(confirmPage, `(() => { document.getElementById('confirm').click(); return true; })()`));
    // The launch settles before the board comes forward (bw-tuhx): all three pieces Working and the bar reading 3 working with
    // the five that wait, so the board appears as it is, not as the queued write left it (8 Queued). The wait is the app's
    // own; the film cuts it (assemble.js waitCuts). It is the same state the next beat's hold asserts.
    await until('all three ready pieces running after the launch', async () => (await Promise.all([ASK, MERGE, THIRD].map((id) => hasLabel(DEMO, id, 'dispatch-running')))).every(Boolean), 3 * 60_000).catch(slingFailed);
    await until("the epic's bar with three Working and five Queued after the launch", async () => {
      const now = await bar();
      return stateBarCount(now, 'system') === 3 && stateBarCount(now, 'queue') === 5 && stateBarCount(now, 'blocked') === 0; // Sling epic records every waiting piece dispatch-queued (bw-gzbt)
    }, 60_000).catch(async (err: Error) => {
      throw new Error(`${err.message}; the bar reads: ${await bar()}`);
    });
    // The page changing as the agents start (George, 2026-11-20): the Dispatch panel brought forward on the Dependencies
    // graph -- the plan the viewer just saw drawn -- its cards lit. The Now board waits for Awareness.
    await b.cue('updates');
    // Nothing is re-opened (bw-cajp): Confirm closes the Start preview (slingPreview.ts disposes its panel), which takes the viewer
    // straight back to the spot the launch began from, the Dispatch panel on its Dependencies graph. The take waits for that and
    // for the Dependencies tab to be the selected one; no palette, no tab press.
    await until('the Start preview closed, the Dispatch panel back on the Dependencies graph', async () => {
      const previewOpen = vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((t) => /^Start preview/.test(t.label));
      const onGraph = await inWebview<boolean>(DISPATCH, `(${DEP_TAB})?.getAttribute('aria-selected') === 'true'`).catch(() => false);
      return !previewOpen && onGraph === true;
    }, 60_000);
    // This epic's cards drawn (the workspace also holds the seed's other beads, so not a count).
    await until('the Dependencies graph drawn', async () => (await Promise.all([ASK, MERGE, THIRD, BLOCKED, README].map((id) => inDispatchPanel<string | null>(cardText(id))))).every((t) => t !== null), 60_000).catch(async (err: Error) => {
      throw new Error(`${err.message}; ${await inDispatchPanel<number>(DRAWN_BEADS)} cards drawn: ${await inDispatchPanel<string>(`[...document.querySelectorAll('.dep-canvas button[data-id]')].map((b) => b.getAttribute('data-id')).join(', ')`)}`);
    });
    // The eight pieces and nothing else: no "Other" group for a bead outside the epic (bw-rzbq).
    evidence.launchGraphBeads = await inDispatchPanel<string>(`[...document.querySelectorAll('.dep-canvas button[data-id]')].map((b) => b.getAttribute('data-id')).sort().join(',')`);
    assert.strictEqual(evidence.launchGraphBeads, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${EPIC}.${n}`).sort().join(','), 'the Dependencies graph holds the eight pieces');
    assert.strictEqual(await inDispatchPanel<boolean>(`![...document.querySelectorAll('body *')].some((e) => e.children.length === 0 && (e.textContent ?? '').trim() === 'Other')`), true, 'no "Other" group on the graph');
    evidence.launchGraphScale = await inDispatchPanel<number>(FIT_GRAPH);
    // The three roots' cards as the board shows them: already running, the launch having settled before it came forward.
    evidence.launchCards = await Promise.all([ASK, MERGE, THIRD].map((id) => inDispatchPanel<string | null>(cardText(id))));
    evidence.barOnBoard = await bar();
    assert.strictEqual(stateBarCount(evidence.barOnBoard as string | null, 'system'), 3,'when the board appears after the launch its bar reads 3 Working');
    // The beat's footage runs about a second past its hold (the next mark), and the film plays footage more than a second
    // over its narration faster (pacing.js): end the hold early so Sling epic plays at the speed it ran (bw-kcmp AC4).
    await b.held(HOLDS.sling - SLING_OVERSHOOT_S);

    // The cold open's shot of the graph (bw-ysqd, bw-djga): both films are cut from this one take, and the cold open shows the
    // graph with the three pieces working, unlit, for longer than any beat here does. Held between two beats, so no cue moves;
    // the explainer ends Sling epic at this mark and never shows the hold (assemble.js COLD_OPEN_ENDS).
    clicks.mark('running-hold');
    await sleep(RECORD ? COLD_OPEN_HOLD_S * 1000 : 100);

    // --- Boundaries' first beat, the handover (script.md section 5): the three agents Sling epic started, already working,
    // each on its own branch -- the three beads under Active Beads › Working lit. The wait for all three to be running
    // falls before its cue, so the film cuts it (assemble.js waitCuts).
    clicks.mark('parallel');
    b = beat('parallel');
    await until('all three ready pieces running', async () => (await Promise.all([ASK, MERGE, THIRD].map((id) => hasLabel(DEMO, id, 'dispatch-running')))).every(Boolean), 3 * 60_000).catch(slingFailed);
    await until("the epic's bar with three Working and five Queued", async () => {
      const b = await bar();
      return stateBarCount(b, 'system') === 3 && stateBarCount(b, 'queue') === 5 && stateBarCount(b, 'blocked') === 0; // Sling epic queues the five that wait; the bar settles on Queued (bw-gzbt)
    }, 60_000).catch(async (err: Error) => {
      throw new Error(`${err.message}; the bar reads: ${await bar()}`);
    });
    evidence.barSlung = await bar();
    assert.strictEqual(stateBarCount(evidence.barSlung as string | null, 'system'), 3,'on "Three pieces start" the bar reads 3 Working');
    // Each session runs in a terminal of its own, created hidden (bw-eptd.2): none is shown and the panel stays closed.
    const shown = vscode.window.terminals.filter((t) => (t.creationOptions as vscode.TerminalOptions).hideFromUser !== true).map((t) => t.name);
    assert.deepStrictEqual(shown, [], 'no terminal opens: sessions run hidden');
    assert.strictEqual(await terminalPanelVisible(), false, 'the terminal panel stays closed');
    evidence.hiddenSessions = vscode.window.terminals.length;
    // The sidebar is closed (bw-vjme): the three roots are shown on the Dependencies graph the panel is on, their cards lit.
    const rootCard = (id: string): string => `document.querySelector('.dep-canvas button[data-id=${JSON.stringify(id)}]')`;
    for (const root of [ASK, MERGE, THIRD]) assert.ok(await inDispatchPanel<boolean>(`!!${rootCard(root)}`), `${root}'s card on the Dependencies graph`);
    for (const waiting of [BLOCKED, README]) {
      assert.ok(!(await hasLabel(DEMO, waiting, 'dispatch-running')), `${waiting} is not running: it waits on the pieces it depends on`);
      assert.ok(await hasLabel(DEMO, waiting, 'dispatch-queued'), `${waiting} carries dispatch-queued, its blockers still open`);
      assert.notStrictEqual((await show(DEMO, waiting)).status, 'closed', `${waiting} is still open`);
    }
    await b.cue('branch');
    evidence.workingLit = await inDispatchPanel<boolean>(`[${[ASK, MERGE, THIRD].map(rootCard).join(', ')}].every((c) => c && ${HIGHLIGHT}(c, 'block'))`);
    await b.held(HOLDS.parallel);
    await inDispatchPanel<boolean>(CLEAR_HIGHLIGHTS);

    // --- Boundaries' second beat, trust (bw-qkbm): the film shows the gates diagram for "an agent can build, but can't
    // merge"; this footage starts on the rules. The user sets the rules (the Merge gate's effective policy, "Edit this
    // gate..."); they live where agents cannot edit them (the team's Locked chip, the floor no layer can go below).
    // The page is opened, and its content waited for, before the beat is marked (bw-rzpw): take 3 opened it on the cue and
    // the footage held 3 s of blank under "agents bend rules". The film shows the gates diagram until the rules cue, so this
    // setup is not on screen; the beat's footage starts on the page at its top.
    const gatesPage = `document_.querySelector('select') && document_.querySelector('[data-stage="ready"]')`;
    await palette('Beadweaver: Show Gates');
    await until('the Gates page with its content', async () => (await inWebview<boolean>(gatesPage, `!!document.querySelector('[data-policy="merge"] .chip.lock') && document.body.innerText.length > 200`)) === true, 60_000);
    await inWebview<boolean>(gatesPage, `(() => { document.scrollingElement.scrollTop = 0; return true; })()`);
    const contentBeforeMark = await inWebview<boolean>(gatesPage, `document.body.innerText.includes('Effective policy')`);
    clicks.mark('trust');
    b = beat('trust');
    await b.cue('rules');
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
    // The page at its top, held; then a slow scroll down to the Merge gate (bw-rzpw). The scroll is driven by the clock, not
    // by a step count, so a slow webview call lengthens a step and not the scroll; both durations are measured and recorded.
    const gatesPlan = JSON.parse(process.env.BW_EXPLAINER_GATES_PLAN ?? '{"topHoldS":2,"scrollS":3}') as { topHoldS: number; scrollS: number };
    const scrollY = (): Promise<number> => inWebview<number>(gatesPage, 'Math.round(document.scrollingElement.scrollTop)');
    assert.strictEqual(await scrollY(), 0, 'the Gates page is at its top when the beat starts');
    const heldFrom = Date.now();
    await sleep(gatesPlan.topHoldS * 1000);
    const topHoldS = Math.round((Date.now() - heldFrom) / 100) / 10;
    // A little above the Merge gate's block, so its rows (policy, Locked chip, Edit this gate…) sit in the upper part of the view.
    const targetY = await inWebview<number>(gatesPage, `Math.max(0, Math.round(${policy}.getBoundingClientRect().top + document.scrollingElement.scrollTop - document.defaultView.innerHeight * 0.2))`);
    const scrollFrom = Date.now();
    for (;;) {
      const u = Math.min(1, (Date.now() - scrollFrom) / (gatesPlan.scrollS * 1000));
      const eased = u * u * (3 - 2 * u);
      await inWebview<boolean>(gatesPage, `(() => { document.scrollingElement.scrollTop = ${eased} * ${targetY}; return true; })()`);
      if (u >= 1) break;
      await sleep(40);
    }
    const scrollS = Math.round((Date.now() - scrollFrom) / 100) / 10;
    const scrolledPx = await scrollY();
    // The same check node --test runs on the recorded evidence (sections457.test.js): throws if the hold or scroll was short.
    evidence.gatesPage = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'explainer', 'sections457.js')).checkGatesPage({ contentBeforeMark, topHoldS, scrollS, scrolledPx, targetY });
    assert.ok(await lightGates(`${policy}.querySelector('[data-edit-gate]')`), 'Edit this gate… to light');
    await b.cue('locked');
    assert.ok(await lightGates(`${policy}.querySelector('.chip.lock')`), 'the Locked chip to light');
    await b.held(HOLDS.trust);
    await inWebview<boolean>(gatesPage, CLEAR_HIGHLIGHTS);
    // Back to the Dispatch panel for Awareness: its webview is the one the next beat reads.
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor'); // setup: the beat is over (held); this only restores the panel the next beat reads
    await palette('Beadweaver: Open Dispatch');
    await until('the Dispatch panel after the Gates page', async () => (await inWebview<boolean>(DISPATCH, `!!(${epicRow})`)) === true, 60_000);
    // Where the film widens to the window's whole width for the Now board (assemble.js, a frame `afterPaint` this label).
    clicks.paintNow(DISPATCH_BACK_PAINT);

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
    await screenshot(path.join(OUT, 'now-board-whole.png')); // the board at the window's full width, its three columns whole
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
    // The sidebar is closed (bw-vjme): the farewell bead's card on the Now board's Needs the user column, where Talk's pointer lands.
    evidence.waitingOnYou = await boardCard(`${ASK} in Needs the user`, ASK, 'Needs the user', 60_000);
    await b.cue('arrives');
    // The user right-clicks the asking piece's card and picks Show Session from its menu (bw-ekvv): the terminal opens only
    // after the pick. The helper asserts the item is on screen first and logs both clicks.
    const menu = await rightClickPick(clicks, { webview: DISPATCH, element: nowCard(ASK, 'Needs the user') }, /Show Session$/, { rightClick: `Right-click ${ASK}`, pick: `Show Session ${ASK}` }, RECORD ? 1200 : 0, () => screenshot(path.join(OUT, 'menu-on-card.png')));
    evidence.askMenu = menu.items;
    // The real dialog (claude-look.js) is taller than the panel the session opens in, so its top scrolls away: the user makes the
    // panel big, with the panel's own maximize button, and the whole dialog is on screen (bw-cajp).
    await until('the terminal panel on screen', () => terminalPanelVisible(), 60_000);
    await clicks.around({ page: `(document.querySelector('.part.panel .codicon-panel-maximize') || document.querySelector('.part.panel'))` }, 'Maximize the panel', () => vscode.commands.executeCommand('workbench.action.toggleMaximizedPanel'));
    await sleep(RECORD ? 600 : 100);
    // The session was drawn while its terminal was small and hidden, and Node is not told when it is resized: an Enter on nothing
    // makes it draw the dialog again at the size the panel is now (terminal-ask.js).
    vscode.window.terminals.find((t) => t.name === `bead ${ASK}`)?.sendText(''); // setup: the dialog redrawn at the panel's size, nothing the user does
    const question = /enter to select · esc to cancel/; // the real dialog's footer (claude-look.js, bw-cajp)
    let sessionScreen = '';
    await until(`${ASK}'s session and its question on screen`, async () => {
      // The whole dialog, its first option included: the session redraws it when the panel is shown and resized (terminal-ask.js),
      // so the footer alone can be on screen while the top rows are still in the scrollback.
      sessionScreen = (await terminalTexts()).find((t) => question.test(t) && new RegExp(`\\d\\. ${ANSWER}`).test(t)) ?? '';
      return sessionScreen !== '' && (await terminalPanelVisible());
    }, 60_000).catch(async (err: Error) => {
      // The wait needs both the panel on screen and a terminal showing the question; say which was missing (bw-crxk).
      const panel = await terminalPanelVisible().catch(() => false);
      const texts = await terminalTexts().catch((e: Error) => [`(could not read the terminals: ${e.message})`]);
      const shot = path.join(OUT, 'question-timeout.png');
      const saved = await screenshot(shot).then(() => shot, (e: Error) => `(no screenshot: ${e.message})`);
      const shown = texts.map((t, i) => `terminal ${i + 1}: ${JSON.stringify(t.slice(-400))}`).join('; ') || 'no terminal on screen';
      throw new Error(`${err.message}; the terminal panel was ${panel ? 'on screen' : 'NOT on screen'}; no terminal showed ${String(question)} (${texts.length} terminal(s): ${shown}); screenshot ${saved}`);
    });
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
      const meta: Record<string, unknown> = await metadataOf(MERGE).catch(() => ({}));
      throw new Error(`${err.message}; labels ${JSON.stringify(s?.labels)}; waiting_reason ${String(meta.waiting_reason)}; failure_reason ${String(meta.failure_reason)}; verify ${JSON.stringify(meta.verify)?.slice(0, 3000)}; session log:\n${printed()}`);
    });
    const verify =parsed((await metadataOf(MERGE)).verify);
    const checks = (verify.checks ?? []) as Array<{ name: string; ok: boolean }>;
    assert.strictEqual(verify.passed, true, `${MERGE}'s verify passed: ${JSON.stringify(verify)}`);
    assert.ok(checks.length >= 5 && checks.every((c) => c.ok), `every one of ${MERGE}'s verify checks is ok: ${JSON.stringify(checks)}`);
    // What the page reads, e.g. "(6 of 6)": counted from verify's own record, so a new check does not stop the film.
    const allChecks = `(${checks.length} of ${checks.length})`;
    evidence.verifyChecks = checks.map((c) => `${c.name} ${c.ok ? 'ok' : 'FAILED'}`);
    await b.cue('word');
    // The sidebar is closed (bw-vjme): the piece's card on the Now board's Needs the user column, where Merge…'s pointer lands.
    evidence.readyToMerge = await boardCard(`${MERGE} in Needs the user`, MERGE, 'Needs the user', 60_000);
    // Not the raw verify log (George, 2026-11-20): the decision screen, which shows what verify found as a person reads it --
    // the Checks (rebuilt and retested on the latest code, all passed), then each criterion with its evidence embedded.
    await b.cue('rebuild');
    // Merge… is opened as the user opens it (bw-baqd): a right-click on the piece's card, Merge… picked from its menu, the menu
    // on screen first (menu-on-card-merge.png is the screenshot of it).
    const mergeMenu = await rightClickPick(clicks, { webview: DISPATCH, element: nowCard(MERGE, 'Needs the user') }, /Merge…$/, { rightClick: `Right-click ${MERGE}`, pick: `Merge… ${MERGE}` }, RECORD ? 1200 : 0, () => screenshot(path.join(OUT, 'menu-on-card-merge.png')));
    evidence.mergeMenu = mergeMenu.items;
    await until(`${MERGE}'s decision screen`, async () => (await inWebview<boolean>(decisionScreen, 'true')) === true, 60_000);
    const heading = (text: string): string => `[...document.querySelectorAll('h2')].find((h) => h.textContent.trim().startsWith(${JSON.stringify(text)}))`;
    // A section is its <h2> and the elements after it up to the next <h2> (decisionHtml.ts section()).
    const sectionText = (text: string): string =>
      `(() => { const out = []; for (let e = ${heading(text)}?.nextElementSibling; e && e.tagName !== 'H2'; e = e.nextElementSibling) out.push(e.innerText); return out.join('\\n'); })()`;
    const scrollTo = (element: string): Promise<boolean> => inWebview<boolean>(decisionScreen, `(() => { const e = ${element}; if (!e) return false; e.scrollIntoView({ block: 'start', behavior: 'smooth' }); return true; })()`);
    // The Checks are their own section above Acceptance criteria (decisionHtml.ts checksSection, bw-xyyk; bw-fjvz had made them
    // a card inside it); the command run of the gate is in the Stats section's table.
    assert.ok(await scrollTo(`document.querySelector('.checks-section')`), 'the decision screen\'s Checks');
    evidence.checksSection = await inWebview<string>(decisionScreen, `document.querySelector('.checks-section')?.innerText ?? ''`);
    assert.ok(String(evidence.checksSection).includes(allChecks), `the Checks read ${allChecks}:\n${evidence.checksSection}`);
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

    // The cold open's walk (bw-ysqd; filmed in every take since bw-djga, and never shown by the explainer, which ends the verify
    // beat at the walk-setup mark, assemble.js COLD_OPEN_ENDS): the decision screen from its top, scrolled slowly and steadily down through what a prospective customer reads: the Customer value (what the bead is
    // for), the Checks (rebuilt and retested, all passed), the criteria with their evidence. The scroll is driven by the clock (as
    // the Gates page's is), and its start and end are marks in beats.json for the film to cut on. It ends on the criteria,
    // where the take was already (the verify beat), so the decide beat below runs as it always does.
    clicks.mark('walk-setup');
    {
      // One slow, steady scroll, nothing lit: the page at its top for `topHoldS`, then `scrollS` down to the criteria's evidence
      // (a ramp of `rampS` at each end, steady between), then `endHoldS` there.
      const walk = { topHoldS: 1, scrollS: 6.2, rampS: 1, endHoldS: 3.5 };
      const walkTarget = (element: string, fromTop: number): Promise<number> =>
        inWebview<number>(decisionScreen, `(() => { const e = ${element}; return e ? Math.max(0, Math.round(e.getBoundingClientRect().top + document.scrollingElement.scrollTop - document.defaultView.innerHeight * ${fromTop})) : -1; })()`);
      // The position, 0 to 1, a trapezoid of speed (ramp up, steady, ramp down) has reached a fraction `u` of the way through.
      const trapezoid = (u: number, r: number): number => (u < r ? (u * u) / (2 * r * (1 - r)) : u > 1 - r ? 1 - ((1 - u) * (1 - u)) / (2 * r * (1 - r)) : (u - r / 2) / (1 - r));
      const walkScroll = async (target: number, seconds: number, rampS: number): Promise<void> => {
        const from = await inWebview<number>(decisionScreen, 'Math.round(document.scrollingElement.scrollTop)');
        const t0 = Date.now();
        for (;;) {
          const u = Math.min(1, (Date.now() - t0) / (seconds * 1000));
          await inWebview<boolean>(decisionScreen, `(() => { document.scrollingElement.scrollTop = ${from + (target - from) * trapezoid(u, rampS / seconds)}; return true; })()`);
          if (u >= 1) break;
          await sleep(30);
        }
      };
      // Down to the criteria, with their heading well inside the picture (15% of the page's height from its top, not at its edge,
      // which the film's crop trims) so that it is plain what the evidence below it is; the heading is lit when the scroll ends.
      const criteriaY = await walkTarget(heading('Acceptance criteria'), 0.15);
      const maxY = await inWebview<number>(decisionScreen, 'document.scrollingElement.scrollHeight - document.defaultView.innerHeight');
      const toY = Math.min(criteriaY, maxY);
      assert.ok(toY > 300,`the walk has a page to scroll: to ${toY} of ${maxY}`);
      // The page is put at its top by setting the scroll position, and the walk starts only once it reads 0 (a scrollTo here was
      // left where it was: the first take of this walk began on the criteria).
      await inWebview<boolean>(decisionScreen, `(() => { document.scrollingElement.scrollTop = 0; return true; })()`);
      await until('the decision screen at its top for the walk', async () => (await inWebview<number>(decisionScreen, 'Math.round(document.scrollingElement.scrollTop)')) === 0, 10_000);
      await sleep(300);
      clicks.mark('walk-top');
      await sleep(walk.topHoldS * 1000);
      clicks.mark('walk-scroll');
      await walkScroll(toY, walk.scrollS, walk.rampS);
      clicks.mark('walk-scrolled');
      // Nothing is lit at the end (bw-fjvz): lighting the heading scrolled it to the middle of the screen (emphasis.ts
      // scrollIntoView), which the film showed as the page jumping back up. The scroll just stops, and holds.
      await sleep(walk.endHoldS * 1000);
      clicks.mark('walk-end');
      evidence.coldOpenWalk = { ...walk, toY, maxY };
    }

    // --- The decision screen from its top: what was assembled, the Bill, Merge; the bead queued for merge.
    clicks.mark('decide');
    b = beat('decide');
    await inWebview<boolean>(decisionScreen, `(() => { window.scrollTo({ top: 0 }); return true; })()`);
    const screen = await inWebview<string>(decisionScreen, `document.body.innerText`);
    // Its own heading, the epic description's "Customer value:" paragraph under it.
    assert.match(screen, /Customer value\s+someone at a terminal is greeted/, `the decision screen shows the epic's Customer value:\n${screen}`);
    assert.ok(screen.includes(allChecks), `the decision screen's Checks read ${allChecks}:\n${screen}`);
    // The film shows the plan-only Bill (bw-qwwa): the share of the week and of the 5-hour window, each a percentage, no dollars.
    // The take sets plan billing and a kept rate itself (sections457.js planBillingEnv, seedKeptRate), so these are the rows.
    const billText = await inWebview<string>(decisionScreen, `document.querySelector('.bill')?.innerText ?? ''`);
    const weekShare = /Share of the week\s*(about \d+%|under 1%)/.exec(billText);
    const windowShare = /Share of the 5-hour window\s*(about \d+%|under 1%)/.exec(billText);
    assert.ok(weekShare && windowShare, `the Bill shows the share of the week and of the 5-hour window as percentages:\n${billText}`);
    assert.ok(!/\$/.test(billText), `no dollar figure in the Bill:\n${billText}`);
    const criteria = screen.slice(screen.indexOf('Acceptance criteria'));
    // Piece 1 (Say hello) has the one criterion, no [review]: that one is piece 4's, which waits on pieces 2 and 3.
    assert.ok(/#1\s/.test(criteria) && !/\[review\]/.test(criteria), `the decision screen lists the criterion of ${MERGE}:\n${criteria}`);
    // The Why section's own Explain the cost button (bw-uzkw.4) is a btn- too; the decision is the last two. Accept and defer
    // is offered only with a [review] criterion (decisionHtml.ts), which piece 1 has none of.
    const buttons = (await inWebview<string[]>(decisionScreen, `[...document.querySelectorAll('button[id^=btn-]')].map((b) => b.textContent.trim())`)).filter((t) => t !== 'Explain the cost').slice(-2); // the Explain the cost button now comes after the decision (bw-fjvz)
    assert.deepStrictEqual(buttons, DECISION_BUTTONS, 'the decision screen offers Merge and Reject with reason...');
    evidence.decisionScreen = screen;
    evidence.billShare = { week: weekShare[1], window: windowShare[1], text: billText };
    evidence.decisionButtons = buttons;
    // Each part of the screen lit as the narration names it: what was assembled, the cost, the question, the way back.
    // The look is chosen by the element unless named: the Bill is a row of inline items, so it is named a block.
    const light = (element: string, mode?: string): Promise<boolean> => inWebview<boolean>(decisionScreen, `(() => { const e = ${element}; return e ? ${HIGHLIGHT}(e, ${JSON.stringify(mode ?? null)}) : false; })()`);
    await b.cue('data');
    assert.ok(await light(`[...document.querySelectorAll('h2, h3')].find((h) => h.textContent.trim() === 'Customer value')?.nextElementSibling`), 'the Customer value to light'); // an h3 under What the agent reported now (bw-fjvz)
    await b.cue('asks');
    assert.ok(await light(`document.getElementById('btn-merge').parentElement`), 'the decision buttons to light');
    await b.cue('back');
    assert.ok(await light(`document.getElementById('btn-reject')`), 'Reject with reason... to light');
    await b.cue('steer');
    await light(`document.getElementById('btn-merge')`);
    // The pointer comes onto Merge and rests there before it is pressed (bw-cajp): the press is then seen on the button, not a
    // pointer already gone or still on its way.
    await clicks.hover({ webview: decisionScreen, element: `document.getElementById('btn-merge')` }, 'Point at Merge');
    await sleep(RECORD ? MERGE_REST_MS : 100);
    // Looks right first (bw-rabb): an unmarked [review] criterion makes Merge ask, in a modal a script cannot press.
    const press =() => inWebview<boolean>(decisionScreen, `(() => { document.querySelectorAll('[data-mark="ok"][aria-pressed="false"]').forEach((b) => b.click()); document.getElementById('btn-merge').click(); return true; })()`);
    // The last moment the beat shows the decision screen: past the Merge press the panel gives way to the Dispatch panel for
    // under a second, which the film must not play (bw-hqzk, assemble.js endCaps).
    clicks.paintNow('Decision screen: Merge pressed');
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
      'Type >Beadweaver: Show Gates', 'Beadweaver: Show Gates', 'Type >Beadweaver: Open Dispatch', 'Beadweaver: Open Dispatch', 'Open the epic menu', 'Start Epic…', 'Confirm', `Right-click ${ASK}`, `Show Session ${ASK}`, 'Maximize the panel', `Type ${ANSWER}`, 'Close the panel',
      `Right-click ${MERGE}`, `Merge… ${MERGE}`, 'Merge',
    ]);
    evidence.clicksFile = clicks.write(OUT, scenarioStart);
    fs.writeFileSync(path.join(OUT, 'sections457.json'), `${JSON.stringify({ ...evidence, notices, warnings }, null, 2)}\n`);
  });
});
