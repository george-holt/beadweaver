/**
 * The Dale cut's sections 0 and 2 (bw-dbjw.5; docs/demos/flagship-dale/script.md 0:00-0:20 and 1:15-2:10), one take
 * in the seeded Dale workspace (scripts/demo/dale/seed.js, the epic already approved off camera): the Beadweaver
 * sidebar held for the cold open; then Open Dispatch and the epic opened on its Customer value; Sling Next Eligible
 * Bead run from the Command Palette too early and its "Not slung" warning; the Drafts page with its three rows; the
 * [review] draft opened on its criteria; Approve clicked on each row; and the epic's 7-state bar back on the Dispatch
 * panel. Driven by scripts/demo/dale/sections.js (`npm run demo:dale -- --section 0,2`) through the promo rig.
 *
 * Every click is logged (clickLog.ts) for the film's pointer. Two of them stand in for a context-menu pick: Open Bead
 * is hidden from the palette and offered on a bead's right-click menu, which a scenario cannot drive, so the epic's
 * row and the draft's row are logged as clicked and `beadweaver.openBead` is run for them. Each beat is held for its
 * window in the script (BW_DALE_HOLDS, sections.js beatHolds) when recording; a dry run does not wait.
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

const DEMO = process.env.BW_DEMO_PATH ?? '';
const OUT = process.env.BW_DEMO_OUT ?? '';
const RECORD = process.env.BW_PROMO_RECORD === '1';
const EPIC = process.env.BW_DALE_EPIC ?? '';
const CHILDREN = JSON.parse(process.env.BW_DALE_CHILDREN ?? '[]') as string[];
const REVIEW_BEAD = process.env.BW_DALE_REVIEW_BEAD ?? '';
const HOLDS = JSON.parse(process.env.BW_DALE_HOLDS ?? '{}') as Record<'coldOpen' | 'epic' | 'sling' | 'drafts' | 'approve', number>;

const WARNING = 'Not slung: No eligible bead to sling';
const DISPATCH = `document_.querySelector('.tabs[role=tablist]')`;
const DRAFTS = `document_.title === 'Beadweaver Drafts'`;
const beadPanel = (id: string): string => `(() => { const h = document_.querySelector('header h1'); return !!h && h.textContent.startsWith(${JSON.stringify(`${id} `)}); })()`;
const epicRow = `[...document.querySelectorAll('.epic-row')].find((r) => (r.querySelector('.id') || {}).textContent === ${JSON.stringify(EPIC)})`;

const dispatchTab = `[...document.querySelectorAll('button[role=tab]')].find((b) => b.textContent.trim() === 'Dispatch')`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts a beat; the returned function waits out the rest of its `seconds` in the script when recording. */
function beat(): (seconds: number) => Promise<void> {
  const start = Date.now();
  return (seconds) => sleep(RECORD ? Math.max(0, seconds * 1000 - (Date.now() - start)) : 300);
}

suite("Dale cut, sections 0 and 2: the cold open's sidebar, then the drafts (bw-dbjw.5)", function () {
  this.timeout(10 * 60_000);

  test('the epic shows its Customer value, the early Sling warns, three drafts are read and approved, and the bar shows them Ready', async () => {
    assert.ok(DEMO && OUT && EPIC && CHILDREN.length === 3 && REVIEW_BEAD && HOLDS.coldOpen, 'run through scripts/demo/dale/sections.js --section 0,2');
    const scenarioStart = new Date().toISOString();
    const clicks = new ClickLog();
    const evidence: Record<string, unknown> = {};

    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    autoAcceptDispatchPolicy();
    // The early Sling's warning stays on screen (it is the beat); every warning is also kept, to assert on.
    const warnings: string[] = [];
    const win = vscode.window as unknown as { showWarningMessage: (...a: unknown[]) => Thenable<unknown> };
    const warn = win.showWarningMessage.bind(vscode.window);
    win.showWarningMessage = (message: unknown, ...rest: unknown[]) => {
      warnings.push(String(message));
      return warn(message, ...rest);
    };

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

    const capture = maybeStartCapture(OUT);

    // --- Section 0, the cold open (0:00-0:20): the sidebar, nothing running.
    // Each beat's start is marked for the film (beats.json), which cuts the take there.
    clicks.mark('cold-open');
    let held = beat();
    await held(HOLDS.coldOpen);

    // --- Section 2, 1:15: the Dispatch panel, the epic's row, the epic opened on its Customer value.
    clicks.mark('epic');
    held = beat();
    await palette('Beadweaver: Open Dispatch');
    // The panel opens on its Now tab; the epic list is on the Dispatch tab, which the panel keeps once chosen.
    await until('the Dispatch panel', async () => (await inWebview<boolean>(DISPATCH, `!!${dispatchTab}`)) === true, 60_000);
    await sleep(RECORD ? 1200 : 100);
    await clicks.around({ webview: DISPATCH, element: dispatchTab }, 'Dispatch tab', () => inWebview<boolean>(DISPATCH, `(() => { ${dispatchTab}.click(); return true; })()`));
    await until("the epic's row", async () => (await inWebview<boolean>(DISPATCH, `!!(${epicRow})`)) === true, 60_000).catch(async (err: Error) => {
      const shown = await inWebview<string>(DISPATCH, `document.querySelectorAll('.epic-row').length + ' epic rows; ' + document.body.innerText.slice(0, 1500)`).catch((e: Error) => `(${e.message})`);
      throw new Error(`${err.message}; the panel shows: ${shown}`);
    });
    evidence.barBefore = await inDispatchPanel<string | null>(`(() => { const b = ${epicRow}.querySelector('.state-bar'); return b && b.getAttribute('aria-label'); })()`);
    await sleep(RECORD ? 1500 : 100);
    await clicks.around({ webview: DISPATCH, element: `${epicRow}.querySelector('button.epic')` }, `Open Bead ${EPIC}`, () => vscode.commands.executeCommand('beadweaver.openBead', EPIC));
    await until(`${EPIC}'s bead panel`, async () => (await inWebview<boolean>(beadPanel(EPIC), 'true')) === true, 60_000);
    const description = await inWebview<string>(beadPanel(EPIC), `document.getElementById('bf-description').value`);
    assert.match(description, /^Customer value: /, `the epic's description opens on its Customer value:\n${description}`);
    evidence.customerValue = description.split('\n')[0];
    await held(HOLDS.epic);

    // --- 1:28: Sling Next Eligible Bead, too early. Every child is still a draft, so nothing launches.
    clicks.mark('sling');
    held = beat();
    await palette('Beadweaver: Sling Next Eligible Bead');
    await until(`the "${WARNING}" warning`, () => warnings.includes(WARNING), 30_000);
    await until('the warning on screen', async () => (await inPage<string[]>(`[...document.querySelectorAll('.notification-list-item-message')].map((m) => m.textContent.trim())`)).includes(WARNING), 30_000);
    assert.strictEqual(vscode.window.terminals.length, 0, 'nothing launched');
    evidence.warning = WARNING;
    await held(HOLDS.sling);

    // --- 1:38: the Drafts page, three rows; the [review] draft opened on its criteria.
    clicks.mark('drafts');
    held = beat();
    await vscode.commands.executeCommand('notifications.clearAll');
    await palette('Beadweaver: Open Drafts');
    await until('the Drafts page', async () => (await inWebview<number>(DRAFTS, `document.querySelectorAll('button[data-approve]').length`)) === CHILDREN.length, 60_000);
    const heading = await inWebview<string>(DRAFTS, `document.querySelector('h1').textContent`);
    assert.strictEqual(heading, 'Drafts (3)');
    evidence.draftsHeading = heading;
    evidence.draftRows = await inWebview<string[]>(DRAFTS, `[...document.querySelectorAll('li')].map((l) => l.innerText.replace(/\\s*Approve$/, ''))`);
    await sleep(RECORD ? 2500 : 100);
    await clicks.around({ webview: DRAFTS, element: `[...document.querySelectorAll('li')].find((l) => l.querySelector('code').textContent === ${JSON.stringify(REVIEW_BEAD)}).querySelector('code')` }, `Open Bead ${REVIEW_BEAD}`, () =>
      vscode.commands.executeCommand('beadweaver.openBead', REVIEW_BEAD),
    );
    await until(`${REVIEW_BEAD}'s bead panel`, async () => (await inWebview<boolean>(beadPanel(REVIEW_BEAD), 'true')) === true, 60_000);
    const criteria = await inWebview<string>(beadPanel(REVIEW_BEAD), `document.getElementById('bf-acceptanceCriteria').value`);
    const review = criteria.split('\n').find((l) => /^\s*(\d+\.\s*)?\[review\]/.test(l));
    assert.ok(review, `${REVIEW_BEAD}'s criteria include a [review] line:\n${criteria}`);
    evidence.reviewCriterion = review;
    await held(HOLDS.drafts);

    // --- 1:52: Approve on each row; each leaves the list. Then the epic's 7-state bar on the Dispatch panel.
    clicks.mark('approve');
    held = beat();
    await vscode.commands.executeCommand('beadweaver.openDrafts');
    await until('the Drafts page again', async () => (await inWebview<string>(DRAFTS, `document.querySelector('h1').textContent`)) === 'Drafts (3)', 30_000);
    await sleep(RECORD ? 1000 : 100);
    const approvePresses: Array<{ id: string; presses: number }> = [];
    evidence.approvePresses = approvePresses;
    for (const [n, id] of CHILDREN.entries()) {
      const button = `document.querySelector('button[data-approve=${JSON.stringify(id)}]')`;
      const press = () => inWebview<boolean>(DRAFTS, `(() => { const b = ${button}; if (b) b.click(); return !!b; })()`);
      await clicks.around({ webview: DRAFTS, element: button }, `Approve ${id}`, press);
      // The page is replaced on every store change (DraftsPanel.render, twice per approval), so a click can land on a
      // page being swapped out: press again, unlogged, until the row has left, and count the presses as evidence.
      const left = `Drafts (${CHILDREN.length - n - 1})`;
      let presses = 1;
      let lastPress = Date.now();
      await until(
        `${id} approved (${left})`,
        async () => {
          if ((await inWebview<string>(DRAFTS, `document.querySelector('h1').textContent`)) === left) {
            return true;
          }
          if (Date.now() - lastPress > 4000) {
            lastPress = Date.now();
            presses += (await press()) ? 1 : 0;
          }
          return false;
        },
        60_000,
      );
      approvePresses.push({ id, presses });
      await sleep(RECORD ? 1800 : 100);
    }
    await palette('Beadweaver: Open Dispatch');
    const bar = (): Promise<string | null> => inDispatchPanel<string | null>(`(() => { const r = ${epicRow}; const b = r && r.querySelector('.state-bar'); return b && b.getAttribute('aria-label'); })()`);
    // .2 waits on .1 (seed.js): two Ready and one Blocked, none left needing planning.
    await until("the epic's bar with every bead approved", async () => /\b2 ready, 1 blocked, 0 needs planning\b/.test((await bar()) ?? ''), 60_000);
    evidence.barAfter = await bar();

    const ready = (JSON.parse(execFileSync(BD, ['ready', '--json', '--limit', '0'], { cwd: DEMO, encoding: 'utf8' })) as Array<{ id: string }>).map((b) => b.id).sort();
    evidence.bdReady = ready;
    assert.deepStrictEqual(
      ready.filter((id) => CHILDREN.includes(id)),
      [CHILDREN[0], CHILDREN[2]],
      `bd ready lists the two unblocked children: ${ready.join(', ')}`,
    );
    await held(HOLDS.approve);

    await finish(OUT, capture, DEMO, scenarioStart, [EPIC, ...CHILDREN]);
    evidence.clicksFile = clicks.write(OUT, scenarioStart);
    fs.writeFileSync(path.join(OUT, 'sections02.json'), `${JSON.stringify({ ...evidence, warnings }, null, 2)}\n`);
  });
});
