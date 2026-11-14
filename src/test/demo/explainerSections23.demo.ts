/**
 * The explainer film's Intent and State (draft 1.3 sections 3 and 4; bw-zdzd.4, cued to the narration's words by
 * bw-zdzd.9), one take in Dale's workspace with an empty store: the planning chat in a terminal
 * (scripts/demo/dale/plan-chat.js --stages, a stand-in for a /plan-epic session) printing the epic and its Customer
 * value, the design document beside it, the pieces as they are named, its [review] criterion and its one question; then
 * for State, `yes` typed, the epic and its three children created, the epic's 7-state bar on the Dispatch panel's Graph tab (two
 * Ready and one Blocked, which `bd ready` and `bd blocked` agree with), and the waiting piece's bead panel with its
 * purpose, criteria and dependency lit. Driven by `npm run demo:explainer -- --section 2,3` (the take's name from draft
 * 1.2's numbering) through the promo rig. Modelled on daleSections02.demo.ts; unlike Dale there is no early Sling.
 *
 * Every click is logged (clickLog.ts) for the film's pointer; typing `yes` is logged as a click on the terminal. When
 * recording, each step waits for the phrase it illustrates (BW_EXPLAINER_CUES, sections23.js CUES and beatCues) and
 * each beat is held for its narration (BW_EXPLAINER_HOLDS); a step that reaches its phrase late is listed in
 * sections23.json's lateCues. A dry run does not wait.
 */

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { beatClock, HIGHLIGHT } from './beatCues';
import { ClickLog } from './clickLog';
import { layoutSidebar } from './explainerSidebar';
import { DISPATCH_TAB_LIST } from '../../views/centreView';
import { autoAcceptDispatchPolicy } from './promoDialogs';
import { inDispatchPanel, inPage, inWebview, until } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { maybeStartCapture, finish } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'promo', 'capture-and-export.js')) as {
  maybeStartCapture(outDir: string): { stop(): Promise<{ output: string; metaFile: string }> } | undefined;
  finish(outDir: string, capture: unknown, demo: string, scenarioStart: string, ids?: string[]): Promise<unknown[]>;
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { BD } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'seed-bw-demo.js')) as { BD: string };
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { QUESTION } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'dale', 'plan-chat.js')) as { QUESTION: string };

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const RECORD = process.env.BW_PROMO_RECORD === '1';
const EPIC = process.env.BW_EXPLAINER_EPIC ?? '';
const CHILDREN = JSON.parse(process.env.BW_EXPLAINER_CHILDREN ?? '[]') as string[];
const REVIEW_BEAD = process.env.BW_EXPLAINER_REVIEW_BEAD ?? '';
const NODE = process.env.BW_EXPLAINER_NODE ?? '';
const PLAN_CHAT = process.env.BW_EXPLAINER_PLAN_CHAT ?? '';
const HOLDS = JSON.parse(process.env.BW_EXPLAINER_HOLDS ?? '{}') as Record<'plan' | 'read' | 'state', number>;
const PLAN_STAGES = process.env.BW_EXPLAINER_PLAN_STAGES ?? '';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { planStages } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'dale', 'plan-chat.js')) as { planStages(): string[] };

const DISPATCH = `document_.querySelector('.tabs[role=tablist]')`;
const epicRow = `[...document.querySelectorAll('.epic-row')].find((r) => (r.querySelector('.id') || {}).textContent === ${JSON.stringify(EPIC)})`;
/** The Graph tab, where the epic column (each epic-row and its state bar) shows; the panel opens on Now, which has none (bw-rdad). */
const GRAPH_LABEL = DISPATCH_TAB_LIST.find((t) => t.id === 'graph')?.label ?? assert.fail('DISPATCH_TAB_LIST no longer has a graph tab');
const graphTab = `[...document.querySelectorAll('button[role=tab]')].find((b) => b.textContent.trim() === ${JSON.stringify(GRAPH_LABEL)})`;
/** The Command Palette's input box, the field `>command` is typed into. */
const QUICK_INPUT = `document.querySelector('.quick-input-widget .quick-input-box input')`;
/** The planning chat's screen, as the DOM renderer draws it (sections23.js turns GPU acceleration off), one string per terminal. */
const terminalTexts = (): Promise<string[]> =>
  inPage<string[]>(`[...document.querySelectorAll('.xterm-rows')].map((r) => [...r.children].map((c) => c.textContent).join('\\n'))`);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Each step waits for the phrase it illustrates (beatCues.ts; sections23.js CUES and beatCues). */
const { beat, late } = beatClock(RECORD);

/** A bead panel's form, by the bead it shows. */
const beadForm = (id: string): string =>
  `document_.getElementById('bead-form') && document_.getElementById('bead-form').getAttribute('data-bead-id') === ${JSON.stringify(id)}`;
const highlightField = (id: string, field: string): Promise<boolean> =>
  inWebview<boolean>(beadForm(id), `${HIGHLIGHT}(document.getElementById(${JSON.stringify(field)}))`);

const bdIds = (...args: string[]): string[] =>
  (JSON.parse(execFileSync(BD, [...args, '--json'], { cwd: DEMO, encoding: 'utf8' })) as Array<{ id: string }> | null ?? []).map((b) => b.id).sort();
const beadIds = (): string[] => bdIds('list', '--all', '--limit', '0');

suite('Explainer film, sections 2 and 3: a real bead, then the plan, each step on its words (bw-zdzd.4, bw-zdzd.9)', function () {
  this.timeout(10 * 60_000);

  test('a finished bead shows its purpose, criteria and dependency; the plan prints as described; nothing exists until yes; then two Ready and one Blocked', async () => {
    assert.ok(DEMO && OUT && EPIC && CHILDREN.length === 3 && REVIEW_BEAD && NODE && PLAN_CHAT && HOLDS.plan, 'run through scripts/demo/explainer/run.js --section 2,3');
    assert.ok(process.env.BW_EXPLAINER_CUES && PLAN_STAGES, 'cues and the plan stage file (sections23.js)');
    const scenarioStart = new Date().toISOString();
    const clicks = new ClickLog();
    const evidence: Record<string, unknown> = {};

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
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
    const bar = (): Promise<string | null> => inDispatchPanel<string | null>(`(() => { const r = ${epicRow}; const b = r && r.querySelector('.state-bar'); return b && b.getAttribute('aria-label'); })()`);
    const openBeadPanel = async (id: string): Promise<void> => {
      await clicks.landed({ webview: beadForm(id), element: `document.getElementById('bead-form')` }, `Open ${id}`, () => vscode.commands.executeCommand('beadweaver.openBead', id), 60_000).catch((err: Error) => {
        const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => `${t.label}${t.isActive ? '*' : ''}`));
        throw new Error(`${err.message}; tabs: ${tabs.join(' | ')}`);
      });
      await until(`${id}'s bead panel`, async () => (await inWebview<boolean>(beadForm(id), 'true')) === true, 60_000);
    };
    const filmBeads = (): string[] => beadIds().filter((id) => id === EPIC || id.startsWith(`${EPIC}.`));

    await vscode.commands.executeCommand('workbench.action.closeAllEditors'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.action.closePanel'); // setup: before the capture starts
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver'); // setup: before the capture starts
    await sleep(2000);
    assert.deepStrictEqual(filmBeads(), [], "the film's epic does not exist yet: the plan's yes creates it");
    evidence.sidebar = await layoutSidebar();

    const capture = maybeStartCapture(OUT);

    // --- Intent (draft 1.3 section 3): the planning chat in the editor area so the whole plan fits; it prints on the
    // narration's words. Each beat's start is marked for the film (beats.json), which cuts the take there.
    clicks.mark('plan');
    let b = beat('plan');
    const chat = vscode.window.createTerminal({ name: 'claude', shellPath: NODE, shellArgs: [PLAN_CHAT, DEMO, '--stages', PLAN_STAGES], cwd: DEMO, location: { viewColumn: vscode.ViewColumn.One } });
    await chat.processId;
    const stages = planStages();
    const stage = (n: number): void => fs.writeFileSync(PLAN_STAGES, String(n));
    const shown = async (text: string): Promise<string> => {
      let screen = '';
      await until(`"${text.trim().split('\n')[0]}" on screen`, async () => {
        screen = (await terminalTexts()).find((t) => t.includes(text)) ?? '';
        return screen !== '';
      }, 60_000);
      return screen;
    };
    await b.cue('plan');
    stage(1);
    let screen = await shown('Customer value: ');
    assert.ok(!screen.includes(QUESTION), 'the epic first; its pieces and the question come later');
    evidence.customerValue = screen.split('\n').find((l) => /Customer value: /.test(l))?.trim();
    await b.cue('design');
    const design = await vscode.window.showTextDocument(vscode.Uri.file(path.join(DEMO, 'docs', 'design.md')), { viewColumn: vscode.ViewColumn.Two, preserveFocus: true, preview: false });
    evidence.designDoc = design.document.lineAt(0).text;
    assert.deepStrictEqual(filmBeads(), [], 'asked nothing yet: nothing created');
    await b.held(HOLDS.plan);

    // --- The rest of the plan: the pieces as it says "smaller pieces", the [review] criterion and the question on
    // "require human review".
    clicks.mark('read');
    b = beat('read');
    await b.cue('full');
    const designTab = vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.input instanceof vscode.TabInputText && t.input.uri.fsPath === design.document.uri.fsPath);
    if (designTab) await vscode.window.tabGroups.close(designTab);
    await b.cue('pieces');
    for (let n = 2; n <= 1 + CHILDREN.length; n++) {
      stage(n);
      await shown(CHILDREN[n - 2]);
      await sleep(RECORD ? 450 : 50);
    }
    await b.cue('question');
    stage(stages.length);
    screen = await shown(QUESTION);
    evidence.plan = screen;
    const review = screen.split('\n').find((l) => /^\s*(\d+\.\s*)?\[review\]/.test(l));
    assert.ok(review, `the plan shows a criterion starting [review]:\n${screen}`);
    evidence.reviewCriterion = review.trim();
    assert.deepStrictEqual(filmBeads(), [], 'asked, not yet answered: nothing created');
    await b.held(HOLDS.read);

    // --- State (draft 1.3 section 4): `yes` on "Write the work down", the pieces created; the epic's bar on "read the
    // same page", two Ready and one Blocked; then the waiting piece's own bead panel, its purpose, criteria and
    // dependency lit in turn.
    clicks.mark('state');
    b = beat('state');
    await b.cue('yes');
    chat.show();
    await clicks.typed({ page: `document.querySelector('.xterm-screen')` }, 'yes', () => chat.sendText('yes'));
    await until(`${EPIC} and its children created`, () => [EPIC, ...CHILDREN].every((id) => beadIds().includes(id)), 60_000);
    await until('the read-back on screen', async () => (await terminalTexts()).some((t) => t.includes(`Created ${EPIC} (epic)`)), 30_000);
    await b.cue('page');
    await palette('Beadweaver: Open Dispatch');
    // The panel opens on its Now tab; the epic column is on the Graph tab.
    await until('the Dispatch panel', async () => (await inWebview<boolean>(DISPATCH, `!!${graphTab}`)) === true, 60_000);
    await sleep(RECORD ? 400 : 100);
    await clicks.around({ webview: DISPATCH, element: graphTab }, `${GRAPH_LABEL} tab`, () => inWebview<boolean>(DISPATCH, `(() => { ${graphTab}.click(); return true; })()`));
    // .2 waits on .1 (dale/seed.js): two Ready and one Blocked, none left needing planning.
    await until("the new epic's bar", async () => /\b2 ready, 1 blocked, 0 needs planning\b/.test((await bar()) ?? ''), 60_000).catch(async (err: Error) => {
      const shownPanel = await inWebview<string>(DISPATCH, `document.querySelectorAll('.epic-row').length + ' epic rows; ' + document.body.innerText.slice(0, 1500)`).catch((e: Error) => `(${e.message})`);
      throw new Error(`${err.message}; the panel shows: ${shownPanel}`);
    });
    evidence.bar = await bar();
    // The epic itself is open with no blockers, so bd ready lists it too; the pieces of work are its children.
    const ready = bdIds('ready', '--exclude-type', 'epic', '--limit', '0');
    const blocked = bdIds('blocked');
    evidence.bdReady = ready;
    evidence.bdBlocked = blocked;
    assert.deepStrictEqual(ready, [CHILDREN[0], CHILDREN[2]], `bd ready lists the two unblocked children: ${ready.join(', ')}`);
    assert.deepStrictEqual(blocked, [CHILDREN[1]], `bd blocked lists the one waiting on ${CHILDREN[0]}: ${blocked.join(', ')}`);
    const piece = CHILDREN[1];
    await b.cue('bead');
    await openBeadPanel(piece);
    await highlightField(piece, 'bf-description');
    evidence.purpose = await inWebview<string>(beadForm(piece), `document.getElementById('bf-description').value`);
    await b.cue('criteria');
    await highlightField(piece, 'bf-acceptanceCriteria');
    evidence.criteria = await inWebview<string>(beadForm(piece), `document.getElementById('bf-acceptanceCriteria').value`);
    assert.match(String(evidence.criteria), /^1\. /, `${piece} lists what done means`);
    await b.cue('dependsOn');
    await highlightField(piece, 'bf-dependencies');
    evidence.dependsOn = await inWebview<string[]>(beadForm(piece), `[...document.querySelectorAll('#bf-dependencies [data-dep-id]')].map((i) => i.value)`);
    assert.ok((evidence.dependsOn as string[]).includes(CHILDREN[0]), `${piece} shows it depends on ${CHILDREN[0]}: ${JSON.stringify(evidence.dependsOn)}`);
    await b.held(HOLDS.state);

    await finish(OUT, capture, DEMO, scenarioStart, [EPIC, ...CHILDREN]);
    // Every visible action of this take has a pointer target and a time in clicks.json (bw-ccnp; the list is scripts/demo/explainer/pointer-targets.js's).
    clicks.assertLogged([`Type >Beadweaver: Open Dispatch`, 'Beadweaver: Open Dispatch', 'Type yes', `${GRAPH_LABEL} tab`, `Open ${piece}`]);
    evidence.clicksFile = clicks.write(OUT, scenarioStart);
    evidence.lateCues = late;
    chat.dispose();
    fs.writeFileSync(path.join(OUT, 'sections23.json'), `${JSON.stringify(evidence, null, 2)}\n`);
  });
});
