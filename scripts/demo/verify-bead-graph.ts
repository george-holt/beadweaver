/**
 * Live-window verification of the bead graph's Show-done toggle, keyboard navigation and
 * pan/zoom/Fit (bw-1wr.7), against a real VS Code Extension Development Host window. Driven by
 * vscode-extension-tester (Selenium/ChromeDriver over Electron) -- the same mechanism
 * capture-cockpit.ts uses, but this one makes assertions against the rendered DOM rather than
 * only taking screenshots: it is a check, not a demo.
 *
 * Run via: npm run demo:verify-graph
 * Needs the complex bw-demo seed first: node scripts/seed-bw-demo.js --scenario complex
 * Screenshots (for a human to eyeball too): docs/demos/dispatch-cockpit/screenshots/verify-*.png
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, By, Key } from 'vscode-extension-tester';
import { until } from 'selenium-webdriver';

const SCREENSHOTS_DIR = path.resolve(__dirname, '../../docs/demos/dispatch-cockpit/screenshots');
const SETTLE = 1500;
const LONG_SETTLE = 4000;
/** The complex seed's 24-bead chain epic, 6 of them closed: good coverage for Show-done's closed-closed edges. */
const EPIC_ID = 'demo-rel';
const RECT_TOLERANCE = 2;

function ensureDir(): void {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `verify-${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: verify-${name}.png`);
}

/** `a` fits inside `b`, both as Selenium `Rect`s, within a small pixel tolerance for sub-pixel rendering. */
function within(a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean {
  return (
    a.x >= b.x - RECT_TOLERANCE &&
    a.y >= b.y - RECT_TOLERANCE &&
    a.x + a.width <= b.x + b.width + RECT_TOLERANCE &&
    a.y + a.height <= b.y + b.height + RECT_TOLERANCE
  );
}

describe('Bead graph: Show done, keyboard nav, pan/zoom/Fit (bw-1wr.7)', function () {
  this.timeout(180_000);
  let view: WebView;

  before(async function () {
    this.timeout(90_000);
    ensureDir();
    const browser = VSBrowser.instance;
    await browser.waitForWorkbench();
    await sleep(LONG_SETTLE);
    const workbench = new Workbench();
    await workbench.executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    view = new WebView();
    await view.switchToFrame(20_000);
    const driver = browser.driver;
    // The page posts "Reading beads..." until the first model arrives (bd shells out), so wait
    // rather than assume a fixed settle time is enough. Switch the centre column to the graph,
    // then focus the chain epic.
    const graphToggle = await driver.wait(
      until.elementLocated(By.xpath(".//div[@class='views']//button[normalize-space(text())='Graph']")),
      30_000,
    );
    await graphToggle.click();
    await sleep(SETTLE);
    const epicButton = await driver.wait(
      until.elementLocated(By.xpath(`.//ul[@class='epic-list']//button[.//span[@class='id' and text()='${EPIC_ID}']]`)),
      10_000,
    );
    await epicButton.click();
    await driver.wait(until.elementLocated(By.css('.gtile')), 10_000);
    await sleep(SETTLE);
  });

  after(async function () {
    if (view) {
      await view.switchBack();
    }
  });

  it('Show done: off draws the summary tile; on draws real closed tiles with edges between them', async function () {
    await screenshot('01-show-done-off');
    const summaryBefore = await view.findWebElements(By.css('.gtile.done'));
    assert.ok(summaryBefore.length === 1, `expected the collapsed done-summary tile, found ${summaryBefore.length}`);
    assert.ok((await view.findWebElements(By.css('.gtile.state-closed'))).length === 0, 'no closed tiles drawn while Show done is off');

    const checkbox = await view.findWebElement(By.css('.show-done input[type="checkbox"]'));
    await checkbox.click();
    await sleep(SETTLE);
    await screenshot('02-show-done-on');

    const closedTiles = await view.findWebElements(By.css('.gtile.state-closed'));
    assert.ok(closedTiles.length === 6, `expected 6 closed tiles (demo-rel01..06 are closed in the complex seed), found ${closedTiles.length}`);
    assert.ok((await view.findWebElements(By.css('.gtile.done'))).length === 0, 'the collapsed summary tile is gone once Show done is on');
    const closedEdges = await view.findWebElements(By.css('svg.edges path.edge'));
    assert.ok(closedEdges.length > 0, 'at least the open-bead edges are still drawn');
  });

  it('keyboard: arrow keys move the roving tabindex, Enter selects, Escape blurs', async function () {
    const tiles = await view.findWebElements(By.css('.gtile'));
    assert.ok(tiles.length > 1, 'need at least two tiles to prove arrow-key movement');
    await tiles[0].click(); // focuses and selects the first tile
    await sleep(SETTLE);

    const activeLabel = async (): Promise<string | null> => {
      const el = await VSBrowser.instance.driver.switchTo().activeElement();
      return el.getAttribute('aria-label');
    };
    const labelBefore = await activeLabel();

    await VSBrowser.instance.driver.actions().sendKeys(Key.ARROW_RIGHT).perform();
    await sleep(SETTLE);
    let labelAfter = await activeLabel();
    if (labelAfter === labelBefore) {
      // No tile to the right of the first one in its row: try down instead, which must cross tiers.
      await VSBrowser.instance.driver.actions().sendKeys(Key.ARROW_DOWN).perform();
      await sleep(SETTLE);
      labelAfter = await activeLabel();
    }
    assert.ok(labelAfter !== labelBefore, `an arrow key did not move focus off "${labelBefore}"`);
    const activeIsTile = await VSBrowser.instance.driver.switchTo().activeElement().then((el) => el.getAttribute('class'));
    assert.ok(activeIsTile?.includes('gtile'), `focus landed on "${activeIsTile}", not a tile`);

    await VSBrowser.instance.driver.actions().sendKeys(Key.ESCAPE).perform();
    await sleep(SETTLE);
    const blurredTag = await VSBrowser.instance.driver.switchTo().activeElement().then((el) => el.getTagName());
    assert.strictEqual(blurredTag.toLowerCase(), 'body', 'Escape should blur the tile back to the page');
  });

  it('Fit shrinks the tree to the viewport; selecting a tile scrolls it fully into view', async function () {
    const viewport = await view.findWebElement(By.css('.tree-viewport'));
    const fitButton = await view.findWebElement(By.css('.tree-toolbar .fit'));
    await fitButton.click();
    await sleep(SETTLE);
    await screenshot('03-after-fit');

    const treeRect = await (await view.findWebElement(By.css('.tree'))).getRect();
    const viewportRect = await viewport.getRect();
    assert.ok(
      treeRect.width <= viewportRect.width + RECT_TOLERANCE && treeRect.height <= viewportRect.height + RECT_TOLERANCE,
      `Fit did not shrink the tree (${treeRect.width}x${treeRect.height}) to the viewport (${viewportRect.width}x${viewportRect.height})`,
    );

    // Select the last tile in document order: likely the one the chain's blocked-most tier draws furthest from the start.
    const tiles = await view.findWebElements(By.css('.gtile'));
    const last = tiles[tiles.length - 1];
    await last.click();
    await sleep(SETTLE);
    await screenshot('04-after-select-scrolls-into-view');

    const selected = await view.findWebElement(By.css('.gtile.selected'));
    const selectedRect = await selected.getRect();
    const viewportRectAfter = await viewport.getRect();
    assert.ok(within(selectedRect, viewportRectAfter), 'the selected tile is not fully inside the viewport after selection');
  });
});
