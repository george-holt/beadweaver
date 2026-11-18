/**
 * The bw-yrxy epic's user-point-of-view demo (bw-yrxy.1): the refreshed Dispatch panel, in a real VS Code Extension
 * Development Host window on the complex bw-demo seed. Each step does what a user does, checks what the epic says
 * should be true, and takes a full-window screenshot. A check that does not hold is written to README.md as FAIL and
 * fails the run after every artifact is written -- the demo never papers over a defect.
 *
 *   1. One tab bar: Now | Graph | Dependencies | Focus | Matrix | Beads, no Dispatch tab, no Epic map, no second toggle.
 *   2. Graph: collapse one epic, then every epic (one box each, lines summed with a count), then expand them again.
 *   3. Dependencies: opens at the beads level only (no Epics/Beads level toggle); the same collapse and expand.
 *   4. The epic column: drag its divider fully left to fold it, drag it back to reopen it at its kept width.
 *
 * Run via: npm run demo:capture-bw-yrxy
 * Output:  docs/demos/bw-yrxy/ (README.md, screenshots/)
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, WebElement, By, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-yrxy');
const SETTLE = 1500;
const LONG_SETTLE = 3500;

interface Check {
  ok: boolean;
  what: string;
  detail: string;
}
interface Step {
  title: string;
  body: string;
  shots: string[];
  checks: Check[];
}
const steps: Step[] = [];
// selenium's Origin.POINTER: offsets relative to where the pointer is now.
const POINTER = 'pointer' as unknown as WebElement;
const sleep =(ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

suite('Refreshed Dispatch panel from the user point of view (bw-yrxy.1)', function () {
  this.timeout(15 * 60_000);
  let view: WebView | undefined;
  let current: Step;
  const driver = () => VSBrowser.instance.driver;
  const js = <T>(script: string, ...args: unknown[]): Promise<T> => driver().executeScript<T>(script, ...args);

  function begin(title: string, body: string): void {
    current = { title, body, shots: [], checks: [] };
    steps.push(current);
  }
  function check(ok: boolean, what: string, detail = ''): void {
    current.checks.push({ ok, what, detail });
    console.log(`  [${ok ? 'ok' : 'FAIL'}] ${what}${detail ? ` (${detail})` : ''}`);
  }
  async function shot(name: string): Promise<void> {
    await sleep(500);
    const file = `screenshots/${String(steps.length).padStart(2, '0')}-${name}.png`;
    fs.writeFileSync(path.join(OUT, file), Buffer.from(await driver().takeScreenshot(), 'base64'));
    current.shots.push(file);
    console.log(`  Captured: ${file}`);
  }
  async function enterPanel(): Promise<void> {
    const v = new WebView();
    await v.switchToFrame(20_000);
    await driver().wait(until.elementLocated(By.css('.tabs')), 20_000);
    view = v;
  }
  async function openTab(id: string): Promise<void> {
    await js(`document.querySelector('.tabs [data-tab="' + arguments[0] + '"]').click();`, id);
    await sleep(LONG_SETTLE);
  }

  /** Fold state of the open view: fold buttons, drawn cards, collapsed boxes and the summed-line counts. */
  const STATE = `
    const folds = [...document.querySelectorAll('.epic-fold')];
    return {
      folds: folds.length,
      open: folds.filter((b) => b.getAttribute('aria-expanded') === 'true').length,
      shut: folds.filter((b) => b.getAttribute('aria-expanded') === 'false').length,
      cards: document.querySelectorAll(arguments[0]).length,
      boxes: document.querySelectorAll('.dep-box[data-collapsed="true"]').length,
      counts: [...document.querySelectorAll('g.dep-edge-group[data-count]')].map((g) => ({ shown: (g.querySelector('.dep-edge-count')?.textContent || '').trim(), attr: g.getAttribute('data-count') || '' })),
    };`;
  interface FoldState {
    folds: number;
    open: number;
    shut: number;
    cards: number;
    boxes: number;
    counts: Array<{ shown: string; attr: string }>;
  }

  async function collapseAndExpand(cardSel: string, name: string): Promise<void> {
    const state = () => js<FoldState>(STATE, cardSel);
    const before = await state();
    check(before.folds > 1 && before.open === before.folds, 'every epic starts expanded, each with a fold control', `${before.open}/${before.folds} expanded, ${before.cards} bead cards`);
    await shot(`${name}-expanded`);

    await js(`document.querySelector('.epic-fold[aria-expanded="true"]')?.click();`);
    await sleep(SETTLE);
    const one = await state();
    check(one.shut === 1 && one.cards < before.cards, 'collapsing one epic folds just that epic to a box', `${one.shut} collapsed, ${before.cards} -> ${one.cards} cards`);
    await shot(`${name}-one-collapsed`);

    for (let n = 1; n < before.folds; n++) {
      await js(`document.querySelector('.epic-fold[aria-expanded="true"]')?.click();`);
      await sleep(SETTLE);
    }
    const all = await state();
    check(all.cards === 0 && all.shut === all.folds, 'collapsing every epic leaves one box per epic and no bead card', `${all.shut}/${all.folds} collapsed, ${all.cards} cards`);
    check(all.counts.length > 0 && all.counts.every((c) => /^[1-9]\d*$/.test(c.shown) && c.shown === c.attr), 'the lines between collapsed epics are summed and carry a count', JSON.stringify(all.counts));
    await shot(`${name}-all-collapsed`);

    for (let n = 0; n < before.folds; n++) {
      await js(`document.querySelector('.epic-fold[aria-expanded="false"]')?.click();`);
      await sleep(SETTLE);
    }
    const after = await state();
    check(after.cards === before.cards && after.open === after.folds, 'expanding every epic brings back the same beads', `${after.cards} cards, ${after.open}/${after.folds} expanded`);
    await shot(`${name}-expanded-again`);
  }

  /** A real pointer drag of `el` by `dx` px in 40 px steps, each relative to where the pointer is (the divider moves under it). */
  async function drag(el: WebElement, dx: number): Promise<void> {
    await driver().actions({ async: true }).move({ origin: el }).press().perform();
    const sign = Math.sign(dx);
    for (let moved = 0; moved < Math.abs(dx); moved += 40) {
      await driver().actions({ async: true }).move({ origin: POINTER, x: sign * 40, y: 0 }).perform();
      await sleep(100);
    }
    await driver().actions({ async: true }).release().perform();
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    assert.ok(process.env.BW_DEMO_PATH, 'run through scripts/demo/run-extest.js (npm run demo:capture-bw-yrxy)');
    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await enterPanel();
  });

  suiteTeardown(async function () {
    try {
      await view?.switchBack();
    } catch {
      // window already gone
    }
    const failed = steps.flatMap((s) => s.checks.filter((c) => !c.ok).map((c) => `${s.title}: ${c.what}${c.detail ? ` (${c.detail})` : ''}`));
    const lines = [
      '# Demo: the refreshed Dispatch panel (bw-yrxy)',
      '',
      `Generated by \`npm run demo:capture-bw-yrxy\` on ${new Date().toISOString().slice(0, 10)} against a freshly seeded \`bw-demo\` (complex scenario, [docs/testing.md](../../testing.md)), in a real VS Code window, on the build with all five sibling beads merged (bw-fxgb, bw-zcgp, bw-rdad, bw-tujc, bw-peny). Every step below does what a user does and checks what the epic says should be true (**ok** / **FAIL**); the screenshots are the UI itself.`,
      '',
    ];
    for (const s of steps) {
      lines.push(`## ${s.title}`, '', s.body, '');
      for (const c of s.checks) lines.push(`- **${c.ok ? 'ok' : 'FAIL'}** ${c.what}${c.detail ? ` -- ${c.detail}` : ''}`);
      if (s.checks.length) lines.push('');
      for (const f of s.shots) lines.push(`![${s.title}](${f})`, '');
    }
    lines.push('## Summary', '', failed.length === 0 ? 'Every check held in the live window.' : `${failed.length} check(s) FAILED in the live window:`, '');
    for (const f of failed) lines.push(`- ${f}`);
    fs.writeFileSync(path.join(OUT, 'README.md'), lines.join('\n') + '\n');
    if (failed.length) throw new Error(`${failed.length} check(s) FAILED:\n  - ${failed.join('\n  - ')}`);
  });

  test('walkthrough', async function () {
    // 1 -- one tab bar
    begin('One tab bar, no Epic map', 'Run **Beadweaver: Open Dispatch**. The panel has a single row of tabs: Now, Graph, Dependencies, Focus, Matrix, Beads. There is no Dispatch tab, no Epic map tab and no second view switch under it.');
    const labels = (await js<string[]>(`return [...document.querySelectorAll('.tabs [role="tab"]')].map((b) => b.textContent.trim());`));
    check(labels.join('|') === 'Now|Graph|Dependencies|Focus|Matrix|Beads', 'the tab bar reads Now, Graph, Dependencies, Focus, Matrix, Beads', labels.join(' | '));
    check(!labels.some((l) => /epic map|dispatch/i.test(l)), 'no Epic map tab and no Dispatch tab');
    check((await js<number>(`return document.querySelectorAll('.views').length;`)) === 0, 'no second centre toggle (.views) anywhere in the panel');
    check((await js<string>(`return document.querySelector('.tabs [aria-selected="true"]').textContent.trim();`)) === 'Now', 'the panel opens on Now');
    await shot('tab-bar-now');
    await openTab('graph');
    check((await js<string>(`return document.querySelector('.tabs [aria-selected="true"]').textContent.trim();`)) === 'Graph', 'one click on Graph shows the graph');
    await shot('tab-bar-graph');

    // 2 -- Graph: collapse and expand epics
    begin('Graph: collapse and expand an epic', 'Each epic group in the Graph has a fold button in its header. Collapsing one leaves a single epic box (title, open and done counts); collapsing all leaves one box per epic, and the dependency lines between them are summed into one line per pair of boxes with a count. Expanding restores every bead.');
    await js(`document.querySelector('.page-scroll')?.scrollTo(0, 0);`);
    await driver().wait(until.elementLocated(By.css('main.graph .card')), 20_000);
    await collapseAndExpand('main.graph .card', 'graph');

    // 3 -- Dependencies: beads level only, collapse and expand
    begin('Dependencies: opens at the beads level, with collapsible epics', 'Dependencies opens straight at the beads level: no Epics/Beads level switch, no epics-level graph. The same fold buttons collapse an epic to a box, with aggregated lines between boxes.');
    await openTab('dependencies');
    await driver().wait(until.elementLocated(By.css('.dep-graph .card')), 20_000);
    await sleep(SETTLE);
    check((await js<number>(`return document.querySelectorAll('.dep-level-toggle').length;`)) === 0, 'there is no Epics/Beads level toggle');
    check((await js<number>(`return document.querySelectorAll('.dep-graph .card').length;`)) > 0, 'the beads level is what is drawn: bead cards on the canvas');
    await collapseAndExpand('.dep-graph .card', 'dependencies');

    // 4 -- epic column: removed (bw-qsau), so there is no divider to drag
    begin('Epic column: removed', 'The epic column and its divider no longer exist (bw-qsau); epics show only as graph lanes and groups.');
    await openTab('graph');
    const parts = await js<number>(`return document.querySelectorAll('.epic-col, .col-splitter, .epic-select, .epic-list').length;`);
    check(parts === 0, 'no epic column or divider is drawn', `${parts} found`);
    await shot('epic-column-removed');
  });
});
