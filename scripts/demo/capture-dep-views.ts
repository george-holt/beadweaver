/**
 * Screenshot capture for the Dispatch centre toggle's new views (bw-uczr.3): light and dark PNGs of
 * whichever view `--view` asks for, against a real VS Code Extension Development Host window (the
 * same mechanism verify-bead-graph.ts and verify-graph-head-theme.ts use). Dependencies, Focus and
 * Matrix are placeholders until their own bead lands (bw-uczr.4/.5, .7, .10); this script's CLI and
 * output shape are the contract those beads' own `[review]` criteria point at, so it does not change
 * once they add real content.
 *
 * Run via: npm run demo:dep-views -- --view <graph|dependencies|focus|matrix|beads> [--level epics|beads] [--bead <id>] [--minimap map|list]
 * (scripts/demo/run-dep-views-demo.js parses the CLI and seeds the complex bw-demo scenario.)
 * Writes docs/demos/dep-views/screenshots/<view>-<light|dark>.png, or <view>-<minimap>-<light|dark>.png
 * when `--minimap` is given (bw-uczr.9), so a map run and a list run never overwrite each other. `--layout
 * current|own|shared` (bw-uczr.18) captures the Dependencies view's beads level in that layout mode instead, as
 * dependencies-beads-<layout>-<light|dark>.png plus a -end.png scrolled to the canvas bottom.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, By, InputBox, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/dep-views/screenshots');
const VIEW = process.env.BW_DEP_VIEW ?? 'dependencies';
// Accepted now, for the views that add them (bw-uczr.7's bead, bw-uczr.9's minimap); unused by a placeholder.
const BEAD = process.env.BW_DEP_BEAD;
/** The Dependencies view's own level (bw-uczr.5): 'epics' (the default) or 'beads'. */
const LEVEL = process.env.BW_DEP_LEVEL;
// Focus only (bw-uczr.9): clicks the mini-map's own Map/List toggle before the screenshot.
const MINIMAP = process.env.BW_DEP_MINIMAP;
// bw-uczr.18: the beads level's layout mode (current|own|shared). Set, it always captures the Dependencies view's
// beads level in that mode, whatever VIEW is.
const LAYOUT = process.env.BW_DEP_LAYOUT;
/** The beads level's layout toggle's button label for each mode (depGraph.tsx's BEADS_LAYOUT_MODES). */
const LAYOUT_LABEL: Record<string, string> = { current: 'Current', own: 'Own epic', shared: 'Shared' };
const SETTLE = 1000;
const LONG_SETTLE = 3500;

/** The toggle's button label for each centre id (webview/dispatch/index.tsx's `CENTRE_VIEWS`). */
const VIEW_LABEL: Record<string, string> = {
  graph: 'Graph',
  dependencies: 'Dependencies',
  focus: 'Focus',
  matrix: 'Matrix',
  beads: 'Beads',
};

function ensureDir(): void {
  fs.mkdirSync(OUT, { recursive: true });
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite(`Dependency views screenshot capture: ${VIEW} (bw-uczr.3)`, function () {
  this.timeout(10 * 60_000);
  let view: WebView;
  const driver = () => VSBrowser.instance.driver;

  async function shot(themeKey: string, suffix = ''): Promise<void> {
    await sleep(500);
    const img = await driver().takeScreenshot();
    const name = LAYOUT
      ? `dependencies-beads-${LAYOUT}-${themeKey}${suffix}.png`
      : VIEW === 'focus' && MINIMAP
        ? `${VIEW}-${MINIMAP}-${themeKey}.png`
        : `${VIEW}-${themeKey}.png`;
    fs.writeFileSync(path.join(OUT, name), Buffer.from(img, 'base64'));
    console.log(`  Captured: ${name}`);
  }

  async function clickToggle(label: string): Promise<void> {
    // The panel opens on its Now tab (bw-vkgh.2); the centre toggle lives on the Dispatch tab.
    const tab = await driver().wait(until.elementLocated(By.xpath(".//button[@role='tab'][normalize-space(text())='Dispatch']")), 20_000);
    if ((await tab.getAttribute('aria-selected')) !== 'true') {
      await tab.click();
      await sleep(SETTLE);
    }
    const toggle = await driver().wait(until.elementLocated(By.xpath(`.//div[@class='views']//button[normalize-space(text())='${label}']`)), 20_000);
    await toggle.click();
  }

  async function clickBeadRow(bead: string): Promise<void> {
    const rows = await view.findWebElements(By.xpath(`.//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${bead}')]]`));
    if (rows.length > 0) {
      await rows[0].click();
    }
  }

  // Finds .dep-canvas's nearest ancestor that actually scrolls (computed overflow-x: auto/scroll --
  // .dep-canvas and .dep-graph both report a wider scrollWidth than clientWidth too, since they size to
  // their absolutely-positioned content without clipping it; the real scroll container is further up,
  // ".page-scroll") and sets its scrollLeft, in-page (no Selenium scrollIntoView, which also moves the
  // vertical scroll and can carry a sticky header out from under its own xpath-computed click point on
  // a later call).
  const SCROLL_CANVAS = `
    const canvas = document.querySelector('.dep-canvas');
    if (!canvas) return;
    let el = canvas.parentElement;
    while (el && !['auto', 'scroll'].includes(getComputedStyle(el).overflowX)) el = el.parentElement;
    if (el) el.scrollLeft = arguments[0] === 'end' ? el.scrollWidth : 0;
  `;

  /** The Dependencies view's beads level draws every group left to right in dependency order, at
   * whatever total width that comes to (`depGraph.tsx`'s own comment), and opens scrolled to the left
   * edge. Scrolled fully right so the screenshot actually shows the last group -- on the complex
   * bw-demo fixture, the Release ladder (bw-uczr.6's own folded chain). */
  async function scrollCanvasToEnd(): Promise<void> {
    // ELK lays the beads level out asynchronously: scroll only once it is drawn, not on "Laying out the beads…".
    await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-chain')), 20_000);
    await driver().executeScript(SCROLL_CANVAS, 'end');
    // Scrolling right alone can land on empty canvas once the layout is taller than the viewport (bw-uczr.13's
    // bigger cards): also centre the longest folded chain (the Release ladder), in-page, on both axes.
    await driver().executeScript(
      `const steps = (el) => parseInt(el.getAttribute('aria-label'), 10) || 0;
       const longest = [...document.querySelectorAll('.dep-chain')].sort((a, b) => steps(b) - steps(a))[0];
       longest?.scrollIntoView({ block: 'center', inline: 'center' });`,
    );
  }

  /** Undoes `scrollCanvasToEnd` -- a theme change reopens the same webview rather than reloading it, so
   * a scroll position from a prior `openView()` can otherwise persist into the next one. */
  async function scrollCanvasToStart(): Promise<void> {
    await driver().executeScript(SCROLL_CANVAS, 'start');
    // And back to the top: scrollCanvasToEnd's centring scrolls the page pane vertically too.
    await driver().executeScript(`document.querySelector('.page-scroll')?.scrollTo(0, 0);`);
  }

  /** The mini-map's own Map/List toggle (bw-uczr.9), beside the Focus board. */
  async function clickMinimapMode(label: 'Map' | 'List'): Promise<void> {
    const tab = await driver().wait(until.elementLocated(By.xpath(`.//div[@class='minimap-toggle']//button[normalize-space(text())='${label}']`)), 20_000);
    await tab.click();
  }

  /** The Dependencies view's own Epics|Beads toggle (bw-uczr.5), beside its level head. */
  async function clickLevel(label: 'Epics' | 'Beads'): Promise<void> {
    const level = await driver().wait(until.elementLocated(By.xpath(`.//div[contains(@class,'dep-level-toggle')]//button[normalize-space(text())='${label}']`)), 20_000);
    await level.click();
  }

  /** The beads level's layout toggle (bw-uczr.18), beside the level toggle. */
  async function clickLayout(label: string): Promise<void> {
    const button = await driver().wait(until.elementLocated(By.xpath(`.//div[contains(@class,'dep-layout-toggle')]//button[normalize-space(text())='${label}']`)), 20_000);
    await button.click();
  }

  /** Scrolls the page pane to the bottom of the canvas, so a tall row layout's last epics are in the shot too. */
  async function scrollCanvasToBottom(): Promise<void> {
    await driver().executeScript(`const el = document.querySelector('.page-scroll'); if (el) el.scrollTop = el.scrollHeight;`);
  }

  async function openView(): Promise<void> {
    view = new WebView();
    await view.switchToFrame(20_000);
    await scrollCanvasToStart();
    if (LAYOUT) {
      await clickToggle('Dependencies');
      await sleep(SETTLE);
      await clickLevel('Beads');
      await sleep(SETTLE);
      await clickLayout(LAYOUT_LABEL[LAYOUT]);
      // ELK lays the beads level out asynchronously: wait until a group is drawn, not "Laying out the beads…".
      await driver().wait(until.elementLocated(By.css('.dep-canvas .dep-bead-group')), 20_000);
      await sleep(LONG_SETTLE);
      await scrollCanvasToStart();
      return;
    }
    if (VIEW === 'focus' && BEAD) {
      // Focus (bw-uczr.7) draws nothing until a bead is already the shared selection (bw-uczr.3) --
      // there is no row to click in an empty Focus view. Pick BEAD from Beads first, which does list
      // every row, then switch to Focus: it opens already centred on the selection it shares.
      await clickToggle('Beads');
      await sleep(SETTLE);
      await clickBeadRow(BEAD);
      await sleep(SETTLE);
      await clickToggle('Focus');
      await sleep(SETTLE);
      if (MINIMAP === 'map' || MINIMAP === 'list') {
        await clickMinimapMode(MINIMAP === 'map' ? 'Map' : 'List');
        await sleep(SETTLE);
      }
      return;
    }
    await clickToggle(VIEW_LABEL[VIEW] ?? 'Graph');
    await sleep(SETTLE);
    if (VIEW === 'dependencies' && LEVEL === 'beads') {
      await clickLevel('Beads');
      await sleep(LONG_SETTLE);
      await scrollCanvasToEnd();
      await sleep(SETTLE);
    }
    if (BEAD) {
      await clickBeadRow(BEAD);
      await sleep(SETTLE);
    }
  }

  async function setTheme(name: string): Promise<void> {
    await view.switchBack();
    await new Workbench().executeCommand('Preferences: Color Theme');
    const input = await InputBox.create();
    await input.setText(name);
    await input.confirm();
    await sleep(LONG_SETTLE);
    await openView();
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    ensureDir();
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await openView();
  });

  suiteTeardown(async function () {
    if (view) {
      await view.switchBack();
    }
  });

  const THEMES: Array<{ name: string; key: string }> = [
    { name: 'Light Modern', key: 'light' },
    { name: 'Dark Modern', key: 'dark' },
  ];

  /**
   * The matrix's layout, measured in the rendered webview (bw-uczr.12): every bead column the same width,
   * the row-label column one fixed width on every row, and no row label running over the cells beside it.
   * A long title is written into one row's label first (restored afterwards), so the wrap is checked even
   * if no seeded title happens to exceed the column. Returns the problems found, empty when the grid is sound.
   */
  const MATRIX_LAYOUT = `
    const problems = [];
    const near = (a, b) => Math.abs(a - b) < 0.5;
    const grid = document.querySelector('.matrix-grid');
    if (!grid) return ['no .matrix-grid rendered'];
    const title = grid.querySelector('tbody .row-head .row-title');
    const original = title ? title.textContent : null;
    if (title) title.textContent = 'A deliberately long bead title that cannot fit on one line of the row-label column';
    try {
      const colWidths = [...grid.querySelectorAll('thead .col-head')].map((e) => e.getBoundingClientRect().width);
      if (colWidths.length === 0) problems.push('no bead columns');
      const colMin = Math.min(...colWidths), colMax = Math.max(...colWidths);
      if (!near(colMin, colMax)) problems.push('bead columns differ in width: ' + colMin.toFixed(1) + 'px to ' + colMax.toFixed(1) + 'px');
      const heads = [...grid.querySelectorAll('tbody .row-head')];
      const headWidths = heads.map((h) => h.getBoundingClientRect().width);
      const headMin = Math.min(...headWidths), headMax = Math.max(...headWidths);
      if (!near(headMin, headMax)) problems.push('row-label column differs in width: ' + headMin.toFixed(1) + 'px to ' + headMax.toFixed(1) + 'px');
      if (!near(headMax, Number(arguments[0]))) problems.push('row-label column is ' + headMax.toFixed(1) + 'px, expected ' + arguments[0] + 'px');
      for (const h of heads) {
        const id = h.querySelector('.row-id')?.textContent ?? '?';
        const box = h.getBoundingClientRect();
        const cell = h.nextElementSibling;
        if (cell && cell.getBoundingClientRect().left < box.right - 0.5) problems.push(id + ': first cell starts inside the row label');
        const right = Math.max(...[...h.children].flatMap((c) => [...c.getClientRects()].map((r) => r.right)));
        if (right > box.right + 0.5) problems.push(id + ': label overflows its column by ' + (right - box.right).toFixed(1) + 'px');
      }
      if (title) {
        const lines = new Set([...title.getClientRects()].map((r) => Math.round(r.top))).size;
        if (lines < 2) problems.push('a title longer than the label column does not wrap (' + lines + ' line)');
      }
    } finally {
      if (title) title.textContent = original;
    }
    return problems;
  `;
  /** The row-label column's width, matching matrix.css's --matrix-row-col. */
  const MATRIX_ROW_COL_PX = 300;

  for (const theme of THEMES) {
    test(`${VIEW} view: ${theme.name}`, async function () {
      await setTheme(theme.name);
      await shot(theme.key);
      if (LAYOUT) {
        await scrollCanvasToBottom();
        await shot(theme.key, '-end');
      }
      if (VIEW === 'matrix') {
        const problems = await driver().executeScript<string[]>(MATRIX_LAYOUT, MATRIX_ROW_COL_PX);
        assert.deepStrictEqual(problems, [], `matrix layout (${theme.name}):\n  ${problems.join('\n  ')}`);
      }
    });
  }
});
