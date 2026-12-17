/**
 * The explainer film's Intent and State (script.md section 3, "Intent and State: spec-driven development"; bw-zdzd.4,
 * cued to the narration's words by bw-zdzd.9, replaced by the one spec-driven sequence in bw-yhez), one take in Dale's
 * workspace with an empty store, each step on its words (BW_EXPLAINER_CUES, sections23.js CUES and beatCues):
 *
 *   request    the scripted session (scripts/demo/explainer/spec-chat.js, a stand-in for Claude Code, in a terminal in the
 *              editor area) types the user's request
 *   questions  its two clarifying questions, each answered with one click (Command line; Greet by name; Say goodbye)
 *   spec       the agent writes docs/spec.md, which opens in the editor with its preview beside it; "Spec-driven
 *              development" as a lower third for four seconds
 *   review     the runner types the user's own README line at the end of "What done looks like" and saves; the preview shows it
 *   plan       `/plan-epic from docs/spec.md`: the plan prints, planned from the spec as saved; piece 8, the README one
 *              carrying the line just added, is highlighted; `yes` is typed and the epic and its eight pieces exist
 *   state      the README piece's bead panel, filled in (description, four criteria, design, notes), nothing highlighted
 *   graph      the Dispatch panel's Dependencies tab, fully drawn and held whole, its 7-state bar three Ready and five
 *              Waiting on other beads (which `bd ready` and `bd blocked` agree with), no card lit
 *
 * Driven by `npm run demo:explainer -- --section 2,3` (the take's name from draft 1.2's numbering) through the promo rig.
 * Modelled on daleSections02.demo.ts. Nothing is created until `yes`: the take asserts that before and after.
 *
 * Every visible action is logged (clickLog.ts) for the film's pointer. When recording, each step waits for the phrase it
 * illustrates and each beat is held for its narration (BW_EXPLAINER_HOLDS); a step that reaches its phrase late is listed in
 * sections23.json's lateCues. A dry run does not wait.
 */

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { beatClock, CLEAR_HIGHLIGHTS } from './beatCues';
import { ClickLog } from './clickLog';
import { rightClickPick } from './contextMenu';
import { DRAWN_BEADS, DRAWN_EDGES, FIT_GRAPH } from './depGraphStage';
import { DISPATCH_TAB_LIST } from '../../views/centreView';
import { autoAcceptDispatchPolicy } from './promoDialogs';
import { TITLE_BAR_HIDDEN, inDispatchPanel, inPage, inWebview, until } from './promoUi';
import { Region, regionOf } from './explainerRegions';
import { stateBarCount } from './stateBarCount';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<unknown[]>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { BD } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'seed-bw-demo.js')) as { BD: string };
// eslint-disable-next-line @typescript-eslint/no-var-requires
const spec = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'explainer', 'spec.js')) as {
  REQUEST: string;
  QUESTIONS: Array<{ header: string; question: string; options: string[]; answers: string[] }>;
  SPEC: string;
  README_LINE: string;
  LAST_DONE_LINE: string;
  specWithReadmeLine(): string;
  planText(): string;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { STAGE, PLAN_COMMAND } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'explainer', 'spec-chat.js')) as {
  STAGE: Record<'request' | 'askPlatform' | 'answerPlatform' | 'askFeatures' | 'answerGreet' | 'answerLanguage' | 'answerGoodbye' | 'writeSpec' | 'command' | 'plan', number>;
  PLAN_COMMAND: string;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { LOWER_THIRD_SECONDS, LOWER_THIRD_TEXT } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'explainer', 'sections23.js')) as {
  LOWER_THIRD_SECONDS: number;
  LOWER_THIRD_TEXT: string;
};

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const RECORD = process.env.BW_PROMO_RECORD === '1';
const EPIC = process.env.BW_EXPLAINER_EPIC ?? '';
const CHILDREN = JSON.parse(process.env.BW_EXPLAINER_CHILDREN ?? '[]') as string[];
const README_BEAD = process.env.BW_EXPLAINER_README_BEAD ?? '';
const NODE = process.env.BW_EXPLAINER_NODE ?? '';
const SPEC_CHAT = process.env.BW_EXPLAINER_SPEC_CHAT ?? '';
const STAGE_FILE = process.env.BW_EXPLAINER_STAGE_FILE ?? '';
const HOLDS = JSON.parse(process.env.BW_EXPLAINER_HOLDS ?? '{}') as Record<'request' | 'questions' | 'spec' | 'review' | 'plan' | 'state' | 'graph', number>;

const DISPATCH = `document_.querySelector('.tabs[role=tablist]')`;
/**
 * The ledger row, whose one 7-state bar counts every open bead: this workspace has the one epic, so it is the epic's bar. (The
 * epic column and its per-epic bar went in bw-qsau; the panel has no `.epic-row` now.)
 */
const epicRow = `document.querySelector('.ledger')`;
/** The Dependencies tab, the one the take clicks to show the plan drawn as its beads and edges; the panel opens on Now (bw-rdad). */
const GRAPH_LABEL = DISPATCH_TAB_LIST.find((t) => t.id === 'dependencies')?.label ?? assert.fail('DISPATCH_TAB_LIST no longer has a dependencies tab');
const graphTab = `[...document.querySelectorAll('button[role=tab]')].find((b) => b.textContent.trim() === ${JSON.stringify(GRAPH_LABEL)})`;
/**
 * VS Code's Markdown Editor (bw-cajp): the built-in editor that shows a .md file as the rendered page and edits it in place
 * (markdown-language-features' `vscode.markdown.editor`, Experimental in VS Code 1.151). It replaces the editor and preview
 * panes the spec step used to film side by side.
 */
const MARKDOWN_EDITOR = 'vscode.markdown.editor';
/** The Claude window's tab in the editor group (the session is a terminal in the editor area, named `claude`). */
/** Seconds of the State beat's footage taken by closing the bead form and the graph appearing (the pointer's glide and the reveal): taken off its hold so the beat runs as long as its narration. */
const CLOSE_FORM_S = 2;
const CLAUDE_TAB =`[...document.querySelectorAll('.editor-group-container.active .tab')].find((t) => /claude/.test(t.textContent))`;
/** The Command Palette's input box, the field `>command` is typed into. */
const QUICK_INPUT = `document.querySelector('.quick-input-widget .quick-input-box input')`;
/** The session's screen, as the DOM renderer draws it (sections23.js turns GPU acceleration off), one string per terminal. */
const terminalTexts = (): Promise<string[]> =>
  inPage<string[]>(`[...document.querySelectorAll('.xterm-rows')].map((r) => [...r.children].map((c) => c.textContent).join('\\n'))`);
/** The terminal's row (a workbench-page expression) whose text matches `re`, the last such row. */
const termRow = (re: RegExp): string => `[...document.querySelectorAll('.xterm-rows')].flatMap((r) => [...r.children]).filter((r) => ${re.toString()}.test(r.textContent)).pop()`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Each step waits for the phrase it illustrates (beatCues.ts; sections23.js CUES and beatCues). */
const { beat, late } = beatClock(RECORD);

/** A bead panel's form, by the bead it shows. */
const beadForm = (id: string): string =>
  `document_.getElementById('bead-form') && document_.getElementById('bead-form').getAttribute('data-bead-id') === ${JSON.stringify(id)}`;

const bdIds = (...args: string[]): string[] =>
  (JSON.parse(execFileSync(BD, [...args, '--json'], { cwd: DEMO, encoding: 'utf8' })) as Array<{ id: string }> | null ?? []).map((b) => b.id).sort();
const beadIds = (): string[] => bdIds('list', '--all', '--limit', '0');

/** A caption-style lower third over the whole window for `seconds`: the film's "spec-driven development" (script.md section 3). */
const lowerThird = (text: string, seconds: number): Promise<boolean> =>
  inPage<boolean>(`(() => {
    const d = document.createElement('div');
    d.id = 'bw-lower-third';
    d.textContent = ${JSON.stringify(text)};
    Object.assign(d.style, { position: 'fixed', left: '0', bottom: '14%', zIndex: '100000', padding: '0.5em 1.4em 0.5em 0.9em', font: '600 34px "Segoe UI", sans-serif', color: '#fff', background: 'rgba(21, 23, 27, 0.94)', borderLeft: '0.28em solid #e5c07b' });
    document.body.appendChild(d);
    setTimeout(() => d.remove(), ${seconds * 1000});
    return true;
  })()`);

/**
 * Spotlights the printed plan's last piece, the README (its heading and criteria rows), in the session's terminal: every other
 * terminal row is dimmed to 40% opacity, the piece's rows stay at full brightness, with no outline and no tint. The terminal
 * reuses its row elements and scrolls when the read-back prints, so the piece is found by its text again every 100 ms (the
 * timer runs until CLEAR_HIGHLIGHTS-style cleanup in `clearReadmeSpotlight`). Returns the text of the bright rows.
 */
const spotlightReadmePiece = (): Promise<string[]> =>
  inPage<string[]>(`(() => {
    const apply = () => {
      const rows = [...document.querySelectorAll('.xterm-rows')].flatMap((r) => [...r.children]);
      const at = rows.findLastIndex((r) => /^\\s*8\\.\\s*README shows every command/.test(r.textContent));
      let end = at < 0 ? -1 : at + 1;
      while (at >= 0 && end < rows.length && /^\\s+-\\s|^\\s{3,}\\S/.test(rows[end].textContent)) end++;
      const bright = [];
      rows.forEach((r, i) => {
        const on = at >= 0 && i >= at && i < end;
        r.style.opacity = at < 0 || on ? '' : '0.4';
        if (on) bright.push(r.textContent.replace(/\\u00a0/g, ' '));
      });
      return bright;
    };
    if (window.__bwSpotlight) clearInterval(window.__bwSpotlight);
    window.__bwSpotlight = setInterval(apply, 100);
    return apply();
  })()`);
/** The bright rows as they are now, after the timer has had its turn. */
const spotlightRows = (): Promise<string[]> =>
  inPage<string[]>(`[...document.querySelectorAll('.xterm-rows')].flatMap((r) => [...r.children]).filter((r) => r.style.opacity !== '0.4').map((r) => r.textContent.replace(/\\u00a0/g, ' ')).filter((t) => /README shows every command|\\[review\\]|install comes first|--help/.test(t))`);
/** Stops the spotlight and brings every terminal row back to full brightness. */
const clearReadmeSpotlight = (): Promise<boolean> =>
  inPage<boolean>(`(() => {
    if (window.__bwSpotlight) clearInterval(window.__bwSpotlight);
    window.__bwSpotlight = undefined;
    for (const r of document.querySelectorAll('.xterm-rows > *')) r.style.opacity = '';
    return true;
  })()`);

suite('Explainer film, Intent and State: a request, questions, a spec, the user\'s line, the plan, the epic (bw-yhez, bw-zdzd.9)', function () {
  this.timeout(10 * 60_000);

  test('nothing exists until yes; the plan carries the line the user added; then three Ready and five Blocked, drawn and held', async () => {
    assert.ok(DEMO && OUT && EPIC && CHILDREN.length === 8 && README_BEAD && NODE && SPEC_CHAT && HOLDS.request, 'run through scripts/demo/explainer/run.js --section 2,3');
    assert.ok(process.env.BW_EXPLAINER_CUES && STAGE_FILE, 'cues and the stage file (sections23.js)');
    const scenarioStart = new Date().toISOString();
    const clicks = new ClickLog();
    const evidence: Record<string, unknown> = {};

    const ext = vscode.extensions.getExtension('Beadweaver.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();

    /** Runs `title` from the Command Palette: typed, the matching row logged as clicked, then accepted. */
    const palette = async (title: string): Promise<void> => {
      await clicks.typed({ page: QUICK_INPUT }, `>${title}`, () => vscode.commands.executeCommand('workbench.action.quickOpen', `>${title}`));
      const row = `document.querySelector('.quick-input-widget .monaco-list-row.focused')`;
      // The row is in the DOM a moment before it is laid out: wait until it has a size, so its click can be placed.
      const offered = `(() => { const r = ${row}; if (!r) return null; const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? r.textContent : null; })()`;
      await until(`the palette offering ${title}`, async () => (await inPage<string | null>(offered))?.includes(title) === true, 30_000);
      await sleep(RECORD ? 900 : 100); // typed, on screen, before the pick
      await clicks.around({ page: row }, title, () => vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'));
    };
    /** Opens `rel` from Quick Open as a user does: its name typed, the matching row clicked. */
    const quickOpenFile = async (rel: string): Promise<void> => {
      await clicks.typed({ page: QUICK_INPUT }, rel, () => vscode.commands.executeCommand('workbench.action.quickOpen', rel));
      const row = `document.querySelector('.quick-input-widget .monaco-list-row.focused')`;
      const offered = `(() => { const r = ${row}; if (!r) return null; const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? r.textContent : null; })()`;
      await until(`Quick Open offering ${rel}`, async () => (await inPage<string | null>(offered))?.includes(path.basename(rel)) === true, 30_000);
      await sleep(RECORD ? 900 : 100); // typed, on screen, before the pick
      await clicks.around({ page: row }, `Open ${rel}`, () => vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'));
    };
    const bar = (): Promise<string | null> => inDispatchPanel<string | null>(`(() => { const r = ${epicRow}; const b = r && r.querySelector('.state-bar'); return b && b.getAttribute('aria-label'); })()`);
    // The user opens a bead the way the product offers it (bw-baqd): the Dispatch panel's Dependencies tab, a right-click on the
    // piece's card, Open Bead in its menu. No command is run out of sight.
    const openBeadPanel = async (id: string): Promise<void> => {
      await palette('Beadweaver: Open Dispatch');
      await until('the Dispatch panel', async () => (await inWebview<boolean>(DISPATCH, `!!${graphTab}`)) === true, 60_000);
      // The panel reopens on the tab it was left on if it keeps it (setup above); if it opens on Now, the Dependencies tab is pressed,
      // a real control that responds, and logged. The graph beat later never presses it (it is back on the graph by closing the form).
      await sleep(RECORD ? 400 : 100);
      if (!(await inWebview<boolean>(DISPATCH, `${graphTab}.getAttribute('aria-selected') === 'true'`))) {
        await clicks.around({ webview: DISPATCH, element: graphTab }, `${GRAPH_LABEL} tab`, () => inWebview<boolean>(DISPATCH, `(() => { ${graphTab}.click(); return true; })()`));
      }
      const card = `document.querySelector('.dep-canvas button[data-id=${JSON.stringify(id)}]')`;
      await until(`${id}'s card on the graph`, async () => (await inWebview<boolean>(DISPATCH, `!!${card}`)) === true, 60_000);
      // The graph lays itself out and fits the panel once all its beads and edges are drawn: right-click only then, on a still card.
      await until('the Dependencies graph fully drawn before the right-click', async () => {
        const [cards, edges] = await inDispatchPanel<[number, number]>(`[${DRAWN_BEADS}, ${DRAWN_EDGES}]`);
        return cards === CHILDREN.length && edges >= 8;
      }, 60_000);
      // The end of the chain sits off to the right of the graph: the user scrolls the panel across to it, then right-clicks it.
      await inWebview<boolean>(DISPATCH, `(() => { ${card}.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' }); return true; })()`);
      await sleep(RECORD ? 1800 : 1200);
      const menu = await rightClickPick(clicks, { webview: DISPATCH, element: card }, /Open Bead$/, { rightClick: `Right-click ${id}`, pick: `Open Bead ${id}` }, RECORD ? 1200 : 0);
      evidence.openBeadMenu = menu.items;
      await until(`${id}'s bead panel`, async () => (await inWebview<boolean>(beadForm(id), 'true')) === true, 60_000).catch((err: Error) => {
        const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => `${t.label}${t.isActive ? '*' : ''}`));
        throw new Error(`${err.message}; tabs: ${tabs.join(' | ')}`);
      });
    };
    const filmBeads = (): string[] => beadIds().filter((id) => id === EPIC || id.startsWith(`${EPIC}.`));
    const specFile = path.join(DEMO, 'docs', 'spec.md');
    const shown = async (text: string): Promise<string> => {
      let screen = '';
      await until(`"${text.trim().split('\n')[0]}" on screen`, async () => {
        screen = (await terminalTexts()).find((t) => t.includes(text)) ?? '';
        return screen !== '';
      }, 60_000);
      return screen;
    };
    const stage = (n: number): void => fs.writeFileSync(STAGE_FILE, String(n));
    const xterm = `document.querySelector('.xterm-screen')`;
    /** The question's option row as drawn (its box glyph, then the label): a click lands on it. */
    const optionRow = (label: string): string => termRow(new RegExp(`^\\s*(❯\\s+)?\\d\\.\\s+(\\[.\\]\\s+)?${label}\\s*$`)); // a real dialog's row: "❯ 1. Command line", "2. [✔] Say goodbye" (claude-look.js)

    await vscode.commands.executeCommand('workbench.action.closeAllEditors'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.action.closePanel'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver'); // setup: before the capture starts
    await sleep(2000);
    assert.deepStrictEqual(filmBeads(), [], "the film's epic does not exist yet: the plan's yes creates it");
    assert.ok(!fs.existsSync(specFile), 'no docs/spec.md yet: the agent writes it on camera');
    // The sidebar closed for the whole take (bw-vjme): the camera never shows a fragment of it.
    await vscode.commands.executeCommand('workbench.action.closeSidebar'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar'); // setup: before the capture starts
    evidence.sidebar = await inPage<boolean>(`(() => { const s = document.querySelector('.part.sidebar'); return !s || s.offsetWidth === 0; })()`);
    assert.strictEqual(evidence.sidebar, true, 'the sidebar is closed before the capture starts');
    // No window title in the picture (bw-dwuv): the window's title bar is the native one, outside the page and under the
    // recorded region, and the page draws none of its own (no title text, no File, Edit menu, no command center).
    evidence.titleBar = await inPage<boolean>(TITLE_BAR_HIDDEN);
    assert.strictEqual(evidence.titleBar, true, 'the page draws no title bar: the window title is not in the picture');

    // The Dispatch panel is left on its Dependencies tab (bw-cajp): it reopens on the tab it was left on, so the film opens it
    // straight on the graph, never on Now, and no tab is pressed on the way. Setup: before the capture starts.
    await vscode.commands.executeCommand('beadweaver.openDispatch'); // setup: before the capture starts
    await until('the Dispatch panel (to leave it on Dependencies)', async () => (await inWebview<boolean>(DISPATCH, `!!${graphTab}`)) === true, 60_000);
    await inWebview<boolean>(DISPATCH, `(() => { ${graphTab}.click(); return true; })()`);
    await until('the Dependencies tab selected', async () => (await inWebview<boolean>(DISPATCH, `${graphTab}.getAttribute('aria-selected') === 'true'`)) === true, 30_000);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors'); // setup: before the capture starts
    // The session sits in the editor area at an empty prompt, before the capture starts.
    const chat = vscode.window.createTerminal({ name: 'claude', shellPath: NODE, shellArgs: [SPEC_CHAT, DEMO, '--stages', STAGE_FILE], cwd: DEMO, location: { viewColumn: vscode.ViewColumn.One } });
    await chat.processId;
    await shown('Claude Code');
    const capture = maybeStartCapture(OUT);

    // --- The request (script.md: "Intent comes first"): typed into the empty session and sent.
    clicks.mark('request');
    let b = beat('request');
    await b.cue('type');
    await clicks.typed({ page: xterm }, spec.REQUEST, () => stage(STAGE.request));
    let screen = await shown('Pondering');
    // The terminal wraps by character, so compare without whitespace.
    assert.ok(screen.replace(/\s+/g, '').includes(spec.REQUEST.replace(/\s+/g, '')), `the whole request is on screen:\n${screen}`);
    evidence.request = spec.REQUEST;
    await b.held(HOLDS.request);

    // --- The questions: each answered with one click, on the words that name them.
    clicks.mark('questions');
    b = beat('questions');
    const [platform, features] = spec.QUESTIONS;
    await b.cue('askPlatform');
    stage(STAGE.askPlatform);
    await shown(platform.question);
    await b.cue('platform');
    await clicks.around({ page: optionRow(platform.answers[0]) }, `Pick ${platform.answers[0]}`, () => stage(STAGE.answerPlatform));
    await until(`${platform.answers[0]} taken`, async () => (await terminalTexts()).some((t) => t.includes(`${platform.header} ✔`)), 30_000);
    await b.cue('askFeatures');
    stage(STAGE.askFeatures);
    await shown(features.question);
    await b.cue('greet');
    await clicks.around({ page: optionRow(features.answers[0]) }, `Tick ${features.answers[0]}`, () => stage(STAGE.answerGreet));
    await b.cue('language');
    await clicks.around({ page: optionRow(features.answers[1]) }, `Tick ${features.answers[1]}`, () => stage(STAGE.answerLanguage));
    await b.cue('bye');
    await clicks.around({ page: optionRow(features.answers[2]) }, `Tick ${features.answers[2]}`, () => stage(STAGE.answerGoodbye));
    screen = await shown("Answered Claude's questions:");
    const left = features.options.find((o) => !features.answers.includes(o)) ?? '';
    const answered = screen.replace(/\s+/g, ' ');
    assert.ok(answered.includes(`→ ${features.answers.join(', ')}`), `${features.answers.join(', ')} are the answer:\n${screen}`);
    assert.ok(!answered.includes(left), `${left} is left unticked, so it is not in the answer:\n${screen}`);
    evidence.questions = screen;
    assert.deepStrictEqual(filmBeads(), [], 'asked nothing yet: nothing created');
    await b.held(HOLDS.questions);

    // --- The spec: the agent writes docs/spec.md; it opens in the editor with its preview beside it; "Spec-driven
    // development" as a lower third.
    clicks.mark('spec');
    b = beat('spec');
    await b.cue('write');
    stage(STAGE.writeSpec);
    await until('docs/spec.md written', () => fs.existsSync(specFile), 30_000);
    assert.strictEqual(fs.readFileSync(specFile, 'utf8'), spec.SPEC, 'the spec the agent wrote is the script\'s');
    // The eye goes one place at a time (bw-cajp): the Claude window, which the viewer has been watching, then the spec in VS Code's
    // Markdown Editor (the rendered page, editable in place; there is no separate preview to look at), opened the way a user opens
    // a file, from Quick Open, in the Claude window's own group so it takes the screen as a tab, not a third window. The take's
    // `*.md` editor association (sections23.js takeSettings) is what makes Quick Open open it in the Markdown Editor.
    const specUri = vscode.Uri.file(specFile);
    await quickOpenFile('docs/spec.md');
    await until('the spec in the Markdown Editor', async () => {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      return input instanceof vscode.TabInputCustom && input.viewType === MARKDOWN_EDITOR && input.uri.fsPath === specUri.fsPath;
    }, 30_000).catch((err: Error) => {
      const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => `${t.label} ${t.input instanceof vscode.TabInputCustom ? t.input.viewType : t.input instanceof vscode.TabInputText ? 'text' : typeof t.input}`));
      throw new Error(`${err.message}; tabs: ${tabs.join(' | ')}`);
    });
    assert.strictEqual(vscode.window.tabGroups.all.length, 1, 'one editor group: the spec is a tab beside the Claude window, not a second window');
    await b.cue('lower');
    await lowerThird(LOWER_THIRD_TEXT, LOWER_THIRD_SECONDS);
    evidence.lowerThird = LOWER_THIRD_TEXT;
    await b.held(HOLDS.spec);

    // --- The user's own edit: a line at the end of "What done looks like", saved; the preview shows it.
    clicks.mark('review');
    b = beat('review');
    await b.cue('type');
    // The user's line goes in where the spec is, in the Markdown Editor, which edits the page in place: each character is inserted into
    // the document the editor shows, and the page takes it as it would a keystroke.
    const doc = await vscode.workspace.openTextDocument(specUri);
    const lastDone = doc.getText().split('\n').findIndex((l) => l === spec.LAST_DONE_LINE);
    assert.ok(lastDone >= 0, 'the spec has the last "done" line to add to');
    const endOfLine = doc.lineAt(lastDone).range.end;
    const line = `\n${spec.README_LINE}`;
    const markdownPage = `document.querySelector('.editor-group-container.active .webview, .editor-group-container.active .monaco-editor') || document.querySelector('.editor-group-container.active')`;
    await clicks.typed({ page: markdownPage }, spec.README_LINE, async () => {
      let at = endOfLine;
      for (const ch of line) {
        const edit = new vscode.WorkspaceEdit();
        edit.insert(specUri, at, ch);
        assert.ok(await vscode.workspace.applyEdit(edit), `typed ${JSON.stringify(ch)} into the spec`);
        at = ch === '\n' ? new vscode.Position(at.line + 1, 0) : at.translate(0, ch.length);
        await sleep(RECORD ? 30 : 1);
      }
    });
    assert.strictEqual(doc.getText(), spec.specWithReadmeLine(), "the spec now has the user's line, and nothing else changed");
    await b.cue('save');
    // Saved from the keyboard, where the user is typing: no click on a tab that already has the focus.
    await clicks.typed({ page: markdownPage }, 'Ctrl+S', async () => {
      await doc.save();
    });
    assert.strictEqual(fs.readFileSync(specFile, 'utf8'), spec.specWithReadmeLine(), 'saved to disk');
    evidence.readmeLine = spec.README_LINE;
    assert.deepStrictEqual(filmBeads(), [], 'a spec edit creates nothing');
    await b.held(HOLDS.review);

    // --- The plan: back in the session (the editor groups closed, so it has the width); /plan-epic from the spec; piece 8,
    // the line just added, highlighted; then yes on "until you say yes", the question in frame since "Nothing starts".
    clicks.mark('plan');
    b = beat('plan');
    await b.cue('plan');
    // Back to the Claude window as the user goes back: its tab in the group, clicked; the spec stays open behind it.
    await clicks.around({ page: CLAUDE_TAB }, 'Back to Claude', () => chat.show());
    // The command typed and held at the prompt (bw-zpxm): the viewer sees the user ask for the plan; the plan prints on
    // "an epic, broken into eight pieces", not the moment the command is typed.
    await clicks.typed({ page: xterm }, PLAN_COMMAND, () => stage(STAGE.command));
    await shown(PLAN_COMMAND);
    await b.cue('print');
    stage(STAGE.plan);
    screen = await shown('(yes / no)');
    evidence.plan = screen;
    const flat = screen.replace(/ /g, ' ');
    for (const piece of spec.planText().split('\n').filter((l) => /^\d\. /.test(l))) assert.ok(flat.includes(piece), `the plan lists "${piece}":\n${flat}`);
    const review = flat.split('\n').find((l) => /^\s*-\s*\[review\]/.test(l));
    assert.ok(review, `the plan shows a criterion starting [review]:\n${flat}`);
    evidence.reviewCriterion = review.trim();
    assert.deepStrictEqual(filmBeads(), [], 'asked, not yet answered: nothing created');
    await b.cue('line');
    const bright = await spotlightReadmePiece();
    evidence.readmeBright = bright;
    assert.ok(bright.some((t) => t.includes('README shows every command')) && bright.some((t) => t.includes('[review]')), `the README piece is the bright rows: ${JSON.stringify(bright)}`);
    await b.cue('yes');
    await clicks.typed({ page: xterm }, 'yes', () => chat.sendText('yes'));
    await until(`${EPIC} and its children created`, () => [EPIC, ...CHILDREN].every((id) => beadIds().includes(id)), 60_000);
    await until('the read-back on screen', async () => (await terminalTexts()).some((t) => t.includes(`Created ${EPIC} (epic)`)), 30_000);
    // After the read-back has scrolled the terminal, the same lines are still the bright ones.
    await sleep(300);
    const after = await spotlightRows();
    evidence.readmeBrightAfterYes = after;
    assert.ok(after.some((t) => t.includes('README shows every command')) && after.some((t) => t.includes('[review]')), `after yes the README piece is still bright: ${JSON.stringify(after)}`);
    await b.held(HOLDS.plan);
    await clearReadmeSpotlight();
    await inPage<boolean>(CLEAR_HIGHLIGHTS);

    // --- State: the README piece's bead panel -- what the building agent is told -- its criteria, then what it waits on.
    const regions: Record<string, Region> = {};
    clicks.mark('state');
    b = beat('state');
    await b.cue('bead');
    await openBeadPanel(README_BEAD);
    // The panel's form exists a moment before its fields hold the bead: the film's beat opens once they do (bw-hqzk).
    await clicks.paint(
      'State: bead panel',
      async () => (await inWebview<boolean>(beadForm(README_BEAD), `!!document.getElementById('bf-description')?.value.trim() && !!document.getElementById('bf-acceptanceCriteria')?.value.trim()`)) === true,
    );
    // No highlighting (George, 2026-11-20): the film's framing shows the fields, filled in (spec.js: description, four
    // criteria, design, notes).
    evidence.criteria = await inWebview<string>(beadForm(README_BEAD), `document.getElementById('bf-acceptanceCriteria').value`);
    assert.match(String(evidence.criteria), /^1\. \[review\]/, `${README_BEAD} lists the [review] criterion first`);
    assert.strictEqual(String(evidence.criteria).split('\n').length, 4, `${README_BEAD} shows its four criteria`);
    evidence.filledIn = await inWebview<Record<string, string>>(beadForm(README_BEAD), `Object.fromEntries(['bf-description', 'bf-design', 'bf-notes'].map((id) => [id, document.getElementById(id)?.value ?? '']))`);
    for (const [field, value] of Object.entries(evidence.filledIn as Record<string, string>)) assert.ok(value.trim(), `${README_BEAD}'s ${field} is filled in`);
    // Where Description and Acceptance criteria sit in the window: the film frames the beat on them (assemble.js regionFrame),
    // Type, Priority, Value, Flywheel and Size above them off frame (bw-vjme).
    regions.state = await regionOf(beadForm(README_BEAD), [`document.querySelector('label[for="bf-description"]')`, `document.getElementById('bf-acceptanceCriteria')`]);
    await b.cue('dependsOn');
    evidence.dependsOn = await inWebview<string[]>(beadForm(README_BEAD), `[...document.querySelectorAll('#bf-dependencies [data-dep-id]')].map((i) => i.value)`);
    for (const dep of [CHILDREN[6]]) assert.ok((evidence.dependsOn as string[]).includes(dep), `${README_BEAD} shows it depends on ${dep}: ${JSON.stringify(evidence.dependsOn)}`);
    await b.held(Math.max(0.5, HOLDS.state - CLOSE_FORM_S));

    // --- The plan drawn: the Dispatch panel's Dependencies tab, the epic's eight beads and their edges, held whole. The bead
    // panel is closed as a user closes it (bw-cajp: its tab's close button), which takes the viewer back to the spot they came from:
    // the Dispatch panel, on the Dependencies graph it was opened from, already drawn. The State beat's footage ends on that
    // (graph-open mark); no panel is re-opened, no tab pressed, and the Now board is never on screen.
    await clicks.around({ page: `(document.querySelector('.editor-group-container.active .tab.active .codicon-close') || document.querySelector('.editor-group-container.active .tab.active'))` }, 'Close the bead form', () => vscode.commands.executeCommand('workbench.action.closeActiveEditor'));
    await until('the Dispatch panel back on the Dependencies graph', async () => (await inWebview<boolean>(DISPATCH, `${graphTab}.getAttribute('aria-selected') === 'true' && !!document.querySelector('.dep-canvas button[data-id]')`)) === true, 30_000);
    await sleep(RECORD ? 800 : 100); // the reveal, held a moment before the graph beat opens
    clicks.mark('graph-open');
    // Eight beads, three Ready (1, 2, 3: the roots) and five Waiting on other beads (spec.js).
    await until("the new epic's bar", async () => {
      const now = await bar();
      return stateBarCount(now, 'ready') === 3 && stateBarCount(now, 'blocked') === 5;
    }, 60_000).catch(async (err: Error) => {
      const shownPanel = await inWebview<string>(DISPATCH, `document.querySelectorAll('.ledger').length + ' ledgers; bar ' + (document.querySelector('.ledger .state-bar')?.getAttribute('aria-label')) + '; ' + document.body.innerText.slice(0, 600)`).catch((e: Error) => `(${e.message})`);
      throw new Error(`${err.message}; the panel shows: ${shownPanel}`);
    });
    // Fully drawn: every bead's card and an edge path for each of the eight blocks edges, not "Laying out the beads…".
    await until('the Dependencies graph fully drawn', async () => {
      const [cards, edges] = await inDispatchPanel<[number, number]>(`[${DRAWN_BEADS}, ${DRAWN_EDGES}]`);
      return cards === CHILDREN.length && edges >= 8;
    }, 60_000);
    evidence.graphDrawn = await inDispatchPanel<[number, number]>(`[${DRAWN_BEADS}, ${DRAWN_EDGES}]`);
    evidence.graphScale = await inDispatchPanel<number>(FIT_GRAPH);
    assert.ok((evidence.graphScale as number) > 0.3, `the whole epic fits the panel at a readable scale: ${evidence.graphScale}`);
    evidence.bar = await bar();
    // The epic itself is open with no blockers, so bd ready lists it too; the pieces of work are its children.
    const ready = bdIds('ready', '--exclude-type', 'epic', '--limit', '0');
    const blocked = bdIds('blocked');
    evidence.bdReady = ready;
    evidence.bdBlocked = blocked;
    assert.deepStrictEqual(ready, [CHILDREN[0], CHILDREN[1], CHILDREN[2]], `bd ready lists the three unblocked pieces: ${ready.join(', ')}`);
    assert.deepStrictEqual(blocked, CHILDREN.slice(3), `bd blocked lists the five that wait: ${blocked.join(', ')}`);
    await sleep(RECORD ? 600 : 50); // the fitted graph settled before the beat opens on it
    // The three root cards ("which work can start right away") and the whole plan ("wait on a dependency"), as shares of the
    // window: the film frames the first, then pulls back to the second (assemble.js regionFrame, bw-vjme).
    const planCard = (id: string): string => `document.querySelector('.dep-canvas button[data-id=${JSON.stringify(id)}]')`;
    const dispatchMarker = `document_.querySelector('.tabs[role=tablist]')`;
    regions.roots = await regionOf(dispatchMarker, CHILDREN.slice(0, 3).map(planCard));
    regions.plan = await regionOf(dispatchMarker, CHILDREN.map(planCard));
    evidence.regions = regions;
    clicks.mark('graph');
    b = beat('graph');
    await b.cue('page');
    // The graph opens whole, no card lit (George, 2026-11-20): its Ready and Blocked show by the cards' own states. Then a card is
    // pressed on each of the narration's next three phrases (bw-cajp), and each press redraws the dependencies around it: the
    // pressed bead, its blockers and its dependents stay lit, every other card and line dims (depGraph.tsx, bw-trds.3). This is
    // what an agent tracks that "would feel like annoying paperwork to a human".
    const dimmedCards = (): Promise<string[]> => inDispatchPanel<string[]>(`[...document.querySelectorAll('.dep-canvas .card.dim[data-id], .dep-canvas button.dim[data-id]')].map((c) => c.getAttribute('data-id')).sort()`);
    assert.deepStrictEqual(await dimmedCards(), [], 'no card dimmed before a card is pressed');
    const pressed: Array<{ id: string; dimmed: string[] }> = [];
    const pressCard = async (id: string): Promise<void> => {
      await clicks.around({ webview: DISPATCH, element: planCard(id) }, `Select ${id}`, () => inDispatchPanel<boolean>(`(() => { ${planCard(id)}.click(); return true; })()`));
      await until(`${id} selected: the other cards dimmed`, async () => (await dimmedCards()).length > 0, 10_000);
      const dimmed = await dimmedCards();
      assert.ok(!dimmed.includes(id), `${id} itself is not dimmed`);
      assert.ok(pressed.every((p) => p.id === id || JSON.stringify(p.dimmed) !== JSON.stringify(dimmed)), `pressing ${id} changes how the dependencies are drawn: ${JSON.stringify(dimmed)}`);
      pressed.push({ id, dimmed });
    };
    // A root (what it unblocks), the join (what it waits on and what waits on it), the end of the chain (its one blocker).
    await b.cue('ready');
    await pressCard(CHILDREN[0]);
    await b.cue('blocked');
    await pressCard(CHILDREN[5]);
    await b.cue('track');
    await pressCard(CHILDREN[7]);
    evidence.pressed = pressed;
    const stillDrawn = await inDispatchPanel<[number, number]>(`[${DRAWN_BEADS}, ${DRAWN_EDGES}]`);
    assert.deepStrictEqual(stillDrawn, evidence.graphDrawn, 'the graph is the same graph after the presses: its cards and edges all still drawn');
    await b.held(HOLDS.graph);

    await finish(OUT, capture, DEMO, scenarioStart, [EPIC, ...CHILDREN]);
    // Every visible action of this take has a pointer target and a time in clicks.json (bw-ccnp; the list is scripts/demo/explainer/pointer-targets.js's).
    clicks.assertLogged([
      `Type ${spec.REQUEST}`, `Pick ${platform.answers[0]}`, `Tick ${features.answers[0]}`, `Tick ${features.answers[1]}`, `Tick ${features.answers[2]}`, 'Type docs/spec.md', 'Open docs/spec.md', 'Back to Claude',
      `Type ${spec.README_LINE}`, 'Type Ctrl+S', `Type ${PLAN_COMMAND}`, 'Type yes', `Right-click ${README_BEAD}`, `Open Bead ${README_BEAD}`,
      'Type >Beadweaver: Open Dispatch', 'Beadweaver: Open Dispatch', 'Close the bead form', `Select ${CHILDREN[0]}`, `Select ${CHILDREN[5]}`, `Select ${CHILDREN[7]}`,
    ]);
    evidence.clicksFile = clicks.write(OUT, scenarioStart);
    evidence.lateCues = late;
    chat.dispose();
    fs.writeFileSync(path.join(OUT, 'sections23.json'), `${JSON.stringify(evidence, null, 2)}\n`);
  });
});
