/**
 * The Dale cut's sections 0 and 2 (bw-dbjw.5, section 2 restaged by bw-vjtr; docs/demos/flagship-dale/script.md
 * 0:00-0:20 and 1:15-2:10), one take in the Dale workspace with its store emptied (scripts/demo/dale/sections.js
 * seedSections02): the Beadweaver sidebar held for the cold open; then the planning chat in a terminal
 * (scripts/demo/dale/plan-chat.js, a stand-in for a /plan-epic session) showing the epic's Customer value and each
 * child's criteria, the [review] one among them, and its one question; `yes` typed; the epic and its three children
 * created; and the epic's 7-state bar on the Dispatch panel, two Ready and one Blocked. Driven by
 * scripts/demo/dale/sections.js (`npm run demo:dale -- --section 0,2`) through the promo rig.
 *
 * Every click is logged (clickLog.ts) for the film's pointer; typing `yes` is logged as a click on the terminal. Each
 * beat is held for its window in the script (BW_DALE_HOLDS, sections.js beatHolds) when recording; a dry run does not
 * wait.
 */

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ClickLog } from './clickLog';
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
const EPIC = process.env.BW_DALE_EPIC ?? '';
const CHILDREN = JSON.parse(process.env.BW_DALE_CHILDREN ?? '[]') as string[];
const REVIEW_BEAD = process.env.BW_DALE_REVIEW_BEAD ?? '';
const NODE = process.env.BW_DALE_NODE ?? '';
const PLAN_CHAT = process.env.BW_DALE_PLAN_CHAT ?? '';
const HOLDS = JSON.parse(process.env.BW_DALE_HOLDS ?? '{}') as Record<'coldOpen' | 'plan' | 'read' | 'confirm', number>;

const DISPATCH = `document_.querySelector('.tabs[role=tablist]')`;
const epicRow = `[...document.querySelectorAll('.epic-row')].find((r) => (r.querySelector('.id') || {}).textContent === ${JSON.stringify(EPIC)})`;
const dispatchTab = `[...document.querySelectorAll('button[role=tab]')].find((b) => b.textContent.trim() === 'Dispatch')`;
/** The planning chat's screen, as the DOM renderer draws it (sections.js turns GPU acceleration off), one string per terminal. */
const terminalTexts = (): Promise<string[]> =>
  inPage<string[]>(`[...document.querySelectorAll('.xterm-rows')].map((r) => [...r.children].map((c) => c.textContent).join('\\n'))`);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts a beat; the returned function waits out the rest of its `seconds` in the script when recording. */
function beat(): (seconds: number) => Promise<void> {
  const start = Date.now();
  return (seconds) => sleep(RECORD ? Math.max(0, seconds * 1000 - (Date.now() - start)) : 300);
}

const beadIds = (): string[] => (JSON.parse(execFileSync(BD, ['list', '--all', '--json', '--limit', '0'], { cwd: DEMO, encoding: 'utf8' })) as Array<{ id: string }>).map((b) => b.id);

suite("Dale cut, sections 0 and 2: the cold open's sidebar, then the plan (bw-dbjw.5, bw-vjtr)", function () {
  this.timeout(10 * 60_000);

  test('the plan shows its Customer value and a [review] criterion, nothing exists until yes, then the bar shows two Ready and one Blocked', async () => {
    assert.ok(DEMO && OUT && EPIC && CHILDREN.length === 3 && REVIEW_BEAD && NODE && PLAN_CHAT && HOLDS.coldOpen, 'run through scripts/demo/dale/sections.js --section 0,2');
    const scenarioStart = new Date().toISOString();
    const clicks = new ClickLog();
    const evidence: Record<string, unknown> = {};

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();

    /** Runs `title` from the Command Palette: typed, the matching row logged as clicked, then accepted. */
    const palette = async (title: string): Promise<void> => {
      await vscode.commands.executeCommand('workbench.action.quickOpen', `>${title}`);
      const row = `document.querySelector('.quick-input-widget .monaco-list-row.focused')`;
      // The row is in the DOM a moment before it is laid out: wait until it has a size, so its click can be placed.
      const offered = `(() => { const r = ${row}; if (!r) return null; const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? r.textContent : null; })()`;
      await until(`the palette offering ${title}`, async () => (await inPage<string | null>(offered))?.includes(title) === true, 30_000);
      await sleep(RECORD ? 900 : 100); // typed, on screen, before the pick
      await clicks.around({ page: row }, title, () => vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'));
    };

    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await vscode.commands.executeCommand('workbench.view.extension.beadweaver');
    await sleep(2000);
    assert.deepStrictEqual(beadIds(), [], 'the take starts from an empty store: the beads exist only once the plan is confirmed');

    const capture = maybeStartCapture(OUT);

    // --- Section 0, the cold open (0:00-0:20): the sidebar, nothing running.
    // Each beat's start is marked for the film (beats.json), which cuts the take there.
    clicks.mark('cold-open');
    let held = beat();
    await held(HOLDS.coldOpen);

    // --- Section 2, 1:15: the planning chat, in the editor area so the whole plan fits, ending on its one question.
    clicks.mark('plan');
    held = beat();
    const chat = vscode.window.createTerminal({ name: 'claude', shellPath: NODE, shellArgs: [PLAN_CHAT, DEMO], cwd: DEMO, location: { viewColumn: vscode.ViewColumn.One } });
    await chat.processId;
    let screen = '';
    await until('the plan and its question on screen', async () => {
      screen = (await terminalTexts()).find((t) => t.includes(QUESTION)) ?? '';
      return screen !== '';
    }, 60_000);
    assert.match(screen, /Customer value: /, `the plan opens the epic on its Customer value:\n${screen}`);
    evidence.plan = screen;
    assert.deepStrictEqual(beadIds(), [], 'asked, not yet answered: nothing created');
    await held(HOLDS.plan);

    // --- 1:38: the [review] criterion, read in the plan; still nothing created.
    clicks.mark('read');
    held = beat();
    const review = screen.split('\n').find((l) => /^\s*(\d+\.\s*)?\[review\]/.test(l));
    assert.ok(review, `the plan shows a [review] criterion:\n${screen}`);
    evidence.reviewCriterion = review.trim();
    await held(HOLDS.read);

    // --- 1:52: `yes`; the epic and its children created; the epic's 7-state bar on the Dispatch panel.
    clicks.mark('confirm');
    held = beat();
    chat.show();
    await clicks.around({ page: `document.querySelector('.xterm-screen')` }, 'yes', () => chat.sendText('yes'));
    await until(`${EPIC} and its children created`, () => [EPIC, ...CHILDREN].every((id) => beadIds().includes(id)), 60_000);
    await until('the read-back on screen', async () => (await terminalTexts()).some((t) => t.includes(`Created ${EPIC} (epic)`)), 30_000);
    await sleep(RECORD ? 2000 : 100);
    await palette('Beadweaver: Open Dispatch');
    // The panel opens on its Now tab; the epic list is on the Dispatch tab, which the panel keeps once chosen.
    await until('the Dispatch panel', async () => (await inWebview<boolean>(DISPATCH, `!!${dispatchTab}`)) === true, 60_000);
    await sleep(RECORD ? 1200 : 100);
    await clicks.around({ webview: DISPATCH, element: dispatchTab }, 'Dispatch tab', () => inWebview<boolean>(DISPATCH, `(() => { ${dispatchTab}.click(); return true; })()`));
    const bar = (): Promise<string | null> => inDispatchPanel<string | null>(`(() => { const r = ${epicRow}; const b = r && r.querySelector('.state-bar'); return b && b.getAttribute('aria-label'); })()`);
    // .2 waits on .1 (seed.js): two Ready and one Blocked, none left needing planning.
    await until("the new epic's bar", async () => /\b2 ready, 1 blocked, 0 needs planning\b/.test((await bar()) ?? ''), 60_000).catch(async (err: Error) => {
      const shown = await inWebview<string>(DISPATCH, `document.querySelectorAll('.epic-row').length + ' epic rows; ' + document.body.innerText.slice(0, 1500)`).catch((e: Error) => `(${e.message})`);
      throw new Error(`${err.message}; the panel shows: ${shown}`);
    });
    evidence.bar = await bar();

    const ready = (JSON.parse(execFileSync(BD, ['ready', '--json', '--limit', '0'], { cwd: DEMO, encoding: 'utf8' })) as Array<{ id: string }>).map((b) => b.id).sort();
    evidence.bdReady = ready;
    assert.deepStrictEqual(
      ready.filter((id) => CHILDREN.includes(id)),
      [CHILDREN[0], CHILDREN[2]],
      `bd ready lists the two unblocked children: ${ready.join(', ')}`,
    );
    await held(HOLDS.confirm);

    await finish(OUT, capture, DEMO, scenarioStart, [EPIC, ...CHILDREN]);
    evidence.clicksFile = clicks.write(OUT, scenarioStart);
    chat.dispose();
    fs.writeFileSync(path.join(OUT, 'sections02.json'), `${JSON.stringify(evidence, null, 2)}\n`);
  });
});
