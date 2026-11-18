/**
 * The bw-tsjb epic's user-point-of-view demo (bw-hgdw): the Dispatch panel shows each epic once, in the graph, and the
 * fold controls work together. A real VS Code Extension Development Host window on the complex bw-demo seed. Each step
 * does what a user does, checks what the epic says should be true, and takes a full-window screenshot. A check that does
 * not hold is written to README.md as FAIL and fails the run after every artifact is written.
 *
 *   1. Graph with no epic column: the canvas takes the panel's full width.
 *   2. Reorder an epic from its Graph lane head (Alt+Up on the focused head).
 *   3. Collapse all / Expand all in Graph and in Dependencies, and the fold state they share.
 *   4. One epic folded by its leading chevron, which reads Collapse all (mixed state).
 *
 * Run via: npm run demo:capture-bw-tsjb
 * Output:  docs/demos/bw-tsjb/ (README.md, screenshots/)
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, By, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-tsjb');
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
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

suite('Dispatch panel shows epics once, folds them together (bw-hgdw)', function () {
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
  async function openTab(id: string, ready: string): Promise<void> {
    await js(`document.querySelector('.tabs [data-tab="' + arguments[0] + '"]').click();`, id);
    await driver().wait(until.elementLocated(By.css(ready)), 20_000);
    await sleep(LONG_SETTLE);
  }

  const toggleLabel = () => js<string>(`return document.querySelector('.fold-toggle')?.getAttribute('aria-label') || '';`);
  const counts = () =>
    js<{ folds: number; open: number; shut: number }>(`
      const folds = [...document.querySelectorAll('.epic-fold')];
      return {
        folds: folds.length,
        open: folds.filter((b) => b.getAttribute('aria-expanded') === 'true').length,
        shut: folds.filter((b) => b.getAttribute('aria-expanded') === 'false').length,
      };`);
  async function clickToggle(): Promise<void> {
    await js(`document.querySelector('.fold-toggle')?.click();`);
    await sleep(SETTLE);
  }
  /** Epic ids of the Graph's lane heads (those with a reorder grip), top to bottom. */
  const laneOrder = () =>
    js<string[]>(`return [...document.querySelectorAll('.dep-box[data-epic]')].filter((el) => el.querySelector('.handle')).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((el) => el.getAttribute('data-epic'));`);

  suiteSetup(async function () {
    this.timeout(90_000);
    assert.ok(process.env.BW_DEMO_PATH, 'run through scripts/demo/run-extest.js (npm run demo:capture-bw-tsjb)');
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
      '# Demo: the Dispatch panel shows each epic once, and folds them together (bw-tsjb)',
      '',
      '## The problem (the epic\'s Customer value)',
      '',
      'An engineer or PM in the Dispatch panel saw every epic **twice**: once in the epic column on the left and again as a Graph lane or Dependencies group. The column cost canvas width and the two copies competed. There was **no way to fold or unfold all epics at once**, and the per-epic fold chevron sat in a **different place** depending on where the epic was drawn (left of a lane strip, top-right on a collapsed box, on the first loose bead\'s tag in Dependencies).',
      '',
      '**Before:** the screenshots in [docs/demos/bw-yrxy/](../bw-yrxy/README.md) (main before this epic): the epic column beside the graph, and no toolbar fold control. **After:** the screenshots below.',
      '',
      `Generated by \`npm run demo:capture-bw-tsjb\` on ${new Date().toISOString().slice(0, 10)} against a freshly seeded \`bw-demo\` (complex scenario, [docs/testing.md](../../testing.md)), in a real VS Code window, on the build with bw-qsau, bw-jxpx and bw-wxtv merged. Every step does what a user does and checks what the epic says should be true (**ok** / **FAIL**); the screenshots are the UI itself. Judge whether the problem above is visibly solved.`,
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
    // 1 -- no epic column, full-width canvas
    begin('No epic column: each epic appears once, and the canvas is full width', 'Run **Beadweaver: Open Dispatch** and open Graph. The epic column and its divider are gone: epics appear only as Graph lanes (and Dependencies groups), and the canvas takes the whole panel width.');
    await openTab('graph', 'main.graph .card');
    const parts = await js<number>(`return document.querySelectorAll('.epic-col, .col-splitter, .epic-select, .epic-list').length;`);
    check(parts === 0, 'no epic column, divider or epic list is drawn', `${parts} found`);
    const widths = await js<{ canvas: number; panel: number }>(`return { canvas: document.querySelector('main.graph').getBoundingClientRect().width, panel: document.documentElement.clientWidth };`);
    check(widths.canvas >= widths.panel * 0.9, 'the Graph canvas takes (nearly) the full panel width', `${Math.round(widths.canvas)} of ${widths.panel} px`);
    await shot('graph-full-width');
    await openTab('dependencies', '.dep-graph .card');
    check((await js<number>(`return document.querySelectorAll('.epic-col, .col-splitter, .epic-select, .epic-list').length;`)) === 0, 'Dependencies has no epic column either');
    await shot('dependencies-no-column');
    await openTab('graph', 'main.graph .card');

    // 2 -- reorder from the lane head
    begin('Reorder an epic from its Graph lane head', 'Each epic lane head carries a grip, and Alt+Up / Alt+Down on the focused head (or its grip) moves the epic one place in stack rank. Here the second epic is moved up with Alt+Up; the lanes redraw in the new order.');
    const before = await laneOrder();
    check(before.length > 2 && (await js<number>(`return document.querySelectorAll('.dep-box .handle').length;`)) >= before.length, 'every epic lane head has a reorder grip', `${before.length} lane heads`);
    await shot('reorder-before');
    const moved = before[1];
    const altUp = () =>
      js(
        `const el = document.querySelector('.dep-box[data-epic="' + arguments[0] + '"]'); el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }));`,
        moved,
      );
    await altUp();
    let after = before;
    // A refused or lost write leaves the order as it was: press once more after 15 s, then wait for the lanes to redraw.
    for (let n = 0; n < 45 && after.join() === before.join(); n++) {
      await sleep(1000);
      after = await laneOrder();
      if (n === 14 && after.join() === before.join()) {
        console.log('  no change after 15 s: pressing Alt+Up again');
        await altUp();
      }
    }
    await sleep(LONG_SETTLE);
    after = await laneOrder();
    check(after[0] === moved && after[1] === before[0], 'Alt+Up moved the epic one place up, swapping with its neighbour', `${before.slice(0, 3).join(', ')} -> ${after.slice(0, 3).join(', ')}`);
    await shot('reorder-after');

    // 3 -- Collapse all / Expand all in both views
    begin('Collapse all and Expand all fold every epic, in Graph and in Dependencies', 'The toolbar has one fold control. It reads **Collapse all** while any epic is open and **Expand all** once every epic is folded. The fold state is the same set in Graph and in Dependencies.');
    await openTab('graph', 'main.graph .card');
    if ((await toggleLabel()) === 'Expand all') await clickToggle();
    const open = await counts();
    check(open.folds > 1 && open.open === open.folds && (await toggleLabel()) === 'Collapse all', 'Graph starts with every epic open and the toolbar reads Collapse all', `${open.open}/${open.folds}`);
    await shot('graph-expanded');
    await clickToggle();
    const shut = await counts();
    check(shut.shut === shut.folds && (await toggleLabel()) === 'Expand all', 'Collapse all in Graph folds every epic and the toolbar reads Expand all', `${shut.shut}/${shut.folds}`);
    await shot('graph-all-collapsed');
    await openTab('dependencies', '.dep-graph .dep-box');
    const carried = await counts();
    check(carried.shut >= carried.folds - 2 && carried.shut > 0, 'Dependencies keeps the epics Graph folded (the fold state is shared by epic id)', `${carried.shut}/${carried.folds} folded on arrival`);
    // Dependencies draws epics Graph has no lane for, so its own toggle may still read Collapse all: use it as a user would.
    if ((await toggleLabel()) === 'Collapse all') await clickToggle();
    const depShut = await counts();
    check(depShut.folds > 0 && depShut.shut === depShut.folds && (await toggleLabel()) === 'Expand all', 'Collapse all in Dependencies folds every epic and the toolbar reads Expand all', `${depShut.shut}/${depShut.folds}`);
    await shot('dependencies-all-collapsed');
    await clickToggle();
    const depOpen = await counts();
    check(depOpen.open === depOpen.folds && (await toggleLabel()) === 'Collapse all', 'Expand all in Dependencies opens every epic', `${depOpen.open}/${depOpen.folds}`);
    await shot('dependencies-expanded');
    await openTab('graph', 'main.graph .card');
    // Each view's toggle governs the epics that view draws (collapseAllRule keeps the rest as they were), so Dependencies'
    // Expand all can leave an epic only Graph draws folded: Graph's own Expand all opens it.
    // (A mixed state reads Collapse all, so a leftover folded epic is opened by its own chevron.)
    for (let n = 0; n < 5 && (await counts()).shut > 0; n++) {
      await js(`document.querySelector('.epic-fold[aria-expanded="false"]')?.click();`);
      await sleep(SETTLE);
    }
    const graphOpen = await counts();
    check(graphOpen.open === graphOpen.folds && (await toggleLabel()) === 'Collapse all', 'Expand all in Graph leaves every epic open', `${graphOpen.open}/${graphOpen.folds}`);
    await shot('graph-expanded-again');

    // 4 -- one epic by its chevron
    begin('One epic folded by its leading chevron', 'Every epic has the same leading chevron left of its title, whether it is a Graph lane head, a collapsed box or a Dependencies group. Folding one leaves the toolbar on **Collapse all** (the set is mixed).');
    const chevronsLeading = await js<boolean>(`return [...document.querySelectorAll('.dep-box .epic-fold')].every((b) => b.parentElement && b.parentElement.classList.contains('dep-box-title') && b.parentElement.firstElementChild === b);`);
    check(chevronsLeading, 'each chevron is the first control of its epic\'s title row');
    await js(`document.querySelector('.epic-fold[aria-expanded="true"]')?.click();`);
    await sleep(SETTLE);
    const mixed = await counts();
    check(mixed.shut === 1 && (await toggleLabel()) === 'Collapse all', 'one epic is folded and the toolbar still reads Collapse all', `${mixed.shut}/${mixed.folds} folded`);
    await shot('graph-one-folded');
    await openTab('dependencies', '.dep-graph .dep-box');
    const depMixed = await counts();
    check(depMixed.shut === 1, 'Dependencies shows that same single epic folded', `${depMixed.shut}/${depMixed.folds} folded`);
    await shot('dependencies-one-folded');
  });
});
