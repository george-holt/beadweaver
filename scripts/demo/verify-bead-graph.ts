/**
 * Live-window verification of the v4 bead graph (bw-vczt.4): the lane canvas geometry, the ledger row
 * replacing the bar and strips, the single-epic arrow, Show done, critical path, keyboard navigation,
 * pan/zoom/Fit and epic reorder, against a real VS Code Extension Development Host window. Driven by
 * vscode-extension-tester (Selenium/ChromeDriver over Electron) -- the same mechanism capture-cockpit.ts
 * uses, but this one makes assertions against the rendered DOM rather than only taking screenshots: it
 * is a check, not a demo.
 *
 * Run via: npm run demo:verify-graph
 * Needs the complex bw-demo seed first: node scripts/seed-bw-demo.js --scenario complex
 * Screenshots (for a human to eyeball too): docs/demos/dispatch-cockpit/screenshots/graph-v4-*.png
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, WebElement, By, Key, InputBox } from 'vscode-extension-tester';
import { until } from 'selenium-webdriver';

const SCREENSHOTS_DIR = path.resolve(__dirname, '../../docs/demos/dispatch-cockpit/screenshots');
const SETTLE = 1500;
const LONG_SETTLE = 4000;
/** The complex seed's 24-bead chain epic, 6 of them closed: good coverage for Show-done's closed-closed edges. */
const EPIC_ID = 'demo-rel';
const RECT_TOLERANCE = 2;
/** rev-4 §2 "Canvas geometry": the column x of Ready, In flight, Next, Later; card size. */
const COLUMN_X = [16, 238, 524, 810];
const CARD_W = 208;
const CARD_H = 52;

function ensureDir(): void {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `graph-v4-${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: graph-v4-${name}.png`);
}

type Rect = { x: number; y: number; width: number; height: number };

/** The element's on-screen box. Selenium's getRect ignores CSS transforms, and the canvas is scaled and panned by one. */
async function rectOf(el: WebElement): Promise<Rect> {
  const r = await VSBrowser.instance.driver.executeScript<{ x: number; y: number; width: number; height: number }>(
    'const b = arguments[0].getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height };',
    el,
  );
  return r;
}

/** `a` fits inside `b`, both as Selenium `Rect`s, within a small pixel tolerance for sub-pixel rendering. */
function within(a: Rect, b: Rect): boolean {
  return (
    a.x >= b.x - RECT_TOLERANCE &&
    a.y >= b.y - RECT_TOLERANCE &&
    a.x + a.width <= b.x + b.width + RECT_TOLERANCE &&
    a.y + a.height <= b.y + b.height + RECT_TOLERANCE
  );
}

suite('Bead graph v4: lanes, ledger row, Show done, critical path, keyboard, pan/zoom/Fit, epic reorder (bw-vczt.4)', function () {
  this.timeout(240_000);
  let view: WebView;

  const driver = () => VSBrowser.instance.driver;
  const surfaceRect = async (): Promise<Rect> => rectOf(await view.findWebElement(By.css('.canvas-surface')));
  /** Screen scale of the canvas surface: its on-screen width over its 1024 CSS px. */
  const scaleNow = async (): Promise<number> => (await surfaceRect()).width / 1024;
  const laneIds = async (): Promise<string[]> => {
    const lanes = await view.findWebElements(By.css('section.lane'));
    return Promise.all(lanes.map(async (l) => (await l.getAttribute('aria-label')) ?? ''));
  };

  suiteSetup(async function () {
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
    // The page posts "Reading beads..." until the first model arrives (bd shells out), so wait
    // rather than assume a fixed settle time is enough. Switch the centre column to the graph.
    const graphToggle = await driver().wait(
      until.elementLocated(By.xpath(".//div[@class='views']//button[normalize-space(text())='Graph']")),
      30_000,
    );
    await graphToggle.click();
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    await sleep(SETTLE);
  });

  suiteTeardown(async function () {
    if (view) {
      await view.switchBack();
    }
  });

  test('the ledger row replaces the bar, slot strip and held strip: seven legend chips, a Sessions count and Sling...', async function () {
    await screenshot('01-all-epics-canvas');
    const chips = await view.findWebElements(By.css('.ledger .legend-chip'));
    const texts = await Promise.all(chips.map((c) => c.getText()));
    const labels = ['Needs you', 'System working', 'Queued', 'Yours', 'Ready', 'Blocked', 'Needs planning'];
    labels.forEach((label, n) => assert.ok(texts[n].includes(label), `chip ${n} should name "${label}", got "${texts[n]}"`));
    assert.ok(/Sessions\s*\d+\/\d+/.test(texts[7].replace(/\s+/g, ' ')), `the eighth chip is the Sessions n/limit count, got "${texts[7]}"`);
    assert.strictEqual(chips.length, 8);
    const sling = await view.findWebElement(By.css('.ledger .sling'));
    assert.strictEqual((await sling.getText()).replace(/\s/g, ''), 'Sling…');
    for (const gone of ['header.top .bar', 'header.top .strip', 'header.top .slots', '.headline', '.subline']) {
      assert.strictEqual((await view.findWebElements(By.css(gone))).length, 0, `${gone} is gone from the top of the panel`);
    }
    // The chips' counts add up to the open beads drawn on the canvas, each exactly once.
    const counts = await Promise.all(chips.slice(0, 7).map(async (c) => Number((await c.findElement(By.css('b')).getText()).trim())));
    const total = counts.reduce((a, b) => a + b, 0);
    const drawn = await view.findWebElements(By.css('.card:not(.state-closed)'));
    assert.strictEqual(drawn.length, total, `${drawn.length} cards on the canvas, the chips count ${total}`);
    const ids = await Promise.all(drawn.map(async (c) => (await c.getAttribute('aria-label')) ?? ''));
    assert.strictEqual(new Set(ids).size, ids.length, 'no bead is drawn twice');
  });

  test('the canvas bottom aligns with the epic list bottom, so no gap above the rule (bw-msjk)', async function () {
    const vp = await rectOf(await view.findWebElement(By.css('.tree-viewport')));
    const ls = await rectOf(await view.findWebElement(By.css('ul.epic-list')));
    console.log('  viewport', JSON.stringify(vp), 'epic list', JSON.stringify(ls));
    await screenshot('msjk-aligned');
    const gap = vp.y + vp.height - (ls.y + ls.height);
    assert.ok(Math.abs(gap) <= RECT_TOLERANCE + 6, `canvas bottom is ${gap}px from the epic list bottom`);
  });

  test('geometry: cards are 208x52 at the README column x; lanes in epic order, then No epic', async function () {
    const surface = await surfaceRect();
    const s = surface.width / 1024;
    const cards = await view.findWebElements(By.css('.card'));
    assert.ok(cards.length > 20, `the complex seed draws many cards, found ${cards.length}`);
    let ready = 0;
    let flight = 0;
    for (const card of cards.slice(0, 80)) {
      const r = await rectOf(card);
      assert.ok(Math.abs(r.width - CARD_W * s) < 1.5 && Math.abs(r.height - CARD_H * s) < 1.5, `card is ${CARD_W}x${CARD_H} at scale ${s}`);
      const x = (r.x - surface.x) / s;
      assert.ok(COLUMN_X.some((cx) => Math.abs(x - cx) < 1.5), `card x ${x.toFixed(1)} is one of ${COLUMN_X}`);
      const cls = (await card.getAttribute('class')) ?? '';
      if (cls.includes('grp-ready') && !cls.includes('grp-plan')) {
        // A ready card sits in the Ready column unless it is in a band (bands hold gated and draft only).
        assert.ok(Math.abs(x - COLUMN_X[0]) < 1.5, `a Ready card is in the Ready column, x=${x}`);
        ready++;
      }
      if (cls.includes('grp-system')) {
        assert.ok(Math.abs(x - COLUMN_X[1]) < 1.5, `a System working card is in the In flight column, x=${x}`);
        flight++;
      }
    }
    assert.ok(ready > 0 && flight >= 0, 'saw Ready cards');
    const lanes = await laneIds();
    assert.ok(lanes.length >= 3, `lanes: ${lanes}`);
    assert.strictEqual(lanes[lanes.length - 1], 'No epic', `No epic is the last lane: ${lanes}`);
    const heads = await view.findWebElements(By.css('.col-head'));
    const headTexts = await Promise.all(heads.map((h) => h.getText()));
    assert.deepStrictEqual(
      headTexts.map((t) => t.split(/\s+/)[0]),
      ['Ready', 'In', 'Next', 'Later'],
    );
  });

  test('a Needs planning band holds gated and draft beads in the same column x', async function () {
    const bands = await view.findWebElements(By.css('.band'));
    assert.ok(bands.length > 0, 'the complex seed has gated and draft beads, so at least one lane has a band');
    const plan = await view.findWebElements(By.css('.card.grp-plan'));
    assert.ok(plan.length > 0, 'band cards exist');
    const surface = await surfaceRect();
    const s = surface.width / 1024;
    for (const card of plan.slice(0, 20)) {
      const x = ((await rectOf(card)).x - surface.x) / s;
      assert.ok(COLUMN_X.some((cx) => Math.abs(x - cx) < 1.5), `band card x ${x.toFixed(1)} is a column x`);
    }
    await screenshot('02-needs-planning-band');
  });

  test('the epic row arrow opens the single-epic view and returns; Show done draws real closed cards', async function () {
    const before = (await laneIds()).length;
    const arrow = await driver().wait(until.elementLocated(By.css(`button.epic-open[aria-label="Open ${EPIC_ID} on its own"]`)), 10_000);
    await arrow.click();
    await sleep(SETTLE);
    assert.deepStrictEqual((await laneIds()).length, 1, 'one lane in the single-epic view');
    await screenshot('03-single-epic-view');

    assert.strictEqual((await view.findWebElements(By.css('.card.state-closed'))).length, 0, 'no closed cards while Show done is off');
    const checkbox = await view.findWebElement(By.css('.show-done input[type="checkbox"]'));
    await checkbox.click();
    await sleep(SETTLE);
    await screenshot('04-show-done-on');
    const closed = await view.findWebElements(By.css('.card.state-closed'));
    assert.strictEqual(closed.length, 6, `expected 6 closed cards (demo-rel01..06 are closed in the complex seed), found ${closed.length}`);
    await checkbox.click();
    await sleep(SETTLE);

    const back = await view.findWebElement(By.css(`button.epic-open[aria-label="Back to all epics from ${EPIC_ID}"]`));
    await back.click();
    await sleep(SETTLE);
    assert.strictEqual((await laneIds()).length, before, 'all lanes are back');
  });

  test('critical path: the toggle outlines the longest chain', async function () {
    const arrow = await view.findWebElement(By.css(`button.epic-open[aria-label="Open ${EPIC_ID} on its own"]`));
    await arrow.click();
    await sleep(SETTLE);
    const toggle = await view.findWebElement(By.css('.critical-toggle'));
    assert.strictEqual((await view.findWebElements(By.css('.card.critical'))).length, 0, 'nothing is outlined while it is off');
    await toggle.click();
    await sleep(SETTLE);
    const critical = await view.findWebElements(By.css('.card.critical'));
    assert.ok(critical.length >= 2, `the chain epic has a critical path, outlined ${critical.length} cards`);
    assert.ok((await view.findWebElements(By.css('path.edge.critical'))).length >= 1, 'and its edges');
    await screenshot('05-critical-path');
    await toggle.click();
    await sleep(SETTLE);
    const back = await view.findWebElement(By.css(`button.epic-open[aria-label="Back to all epics from ${EPIC_ID}"]`));
    await back.click();
    await sleep(SETTLE);
  });

  test('keyboard: arrow keys move the roving tabindex, Enter selects, Escape blurs', async function () {
    const cards = await view.findWebElements(By.css('.card'));
    assert.ok(cards.length > 1, 'need at least two cards to prove arrow-key movement');
    await cards[0].click(); // focuses and selects the first card
    await sleep(SETTLE);
    const active = async () => driver().switchTo().activeElement();
    const labelBefore = await (await active()).getAttribute('aria-label');
    await driver().actions().sendKeys(Key.ARROW_RIGHT).perform();
    await sleep(SETTLE);
    let labelAfter = await (await active()).getAttribute('aria-label');
    if (labelAfter === labelBefore) {
      await driver().actions().sendKeys(Key.ARROW_DOWN).perform();
      await sleep(SETTLE);
      labelAfter = await (await active()).getAttribute('aria-label');
    }
    assert.ok(labelAfter !== labelBefore, `an arrow key did not move focus off "${labelBefore}"`);
    const cls = await (await active()).getAttribute('class');
    assert.ok(cls?.includes('card'), `focus landed on "${cls}", not a card`);
    await screenshot('06-keyboard-focus');
    await driver().actions().sendKeys(Key.ESCAPE).perform();
    await sleep(SETTLE);
    const blurredTag = await (await active()).getTagName();
    assert.strictEqual(blurredTag.toLowerCase(), 'body', 'Escape should blur the card back to the page');
  });

  test('pan, zoom and Fit: dragging pans, the wheel zooms, Fit brings the canvas back inside the viewport', async function () {
    const viewport = await view.findWebElement(By.css('.tree-viewport'));
    const fit = await view.findWebElement(By.css('.tree-toolbar .fit'));
    await fit.click();
    await sleep(SETTLE);
    const fitted = await surfaceRect();
    const vRect = await rectOf(viewport);

    // Zoom: scroll the wheel up over the viewport; the scale grows.
    await driver().executeScript(
      'const r = arguments[0].getBoundingClientRect(); arguments[0].dispatchEvent(new WheelEvent("wheel", { deltaY: -400, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));',
      viewport,
    );
    await sleep(SETTLE);
    const zoomed = await surfaceRect();
    assert.ok(zoomed.width > fitted.width + 5, `the wheel zoomed in (${fitted.width} -> ${zoomed.width})`);
    await screenshot('07-zoomed');

    // Pan: drag an empty spot; the surface moves.
    const before = await surfaceRect();
    await driver()
      .actions()
      .move({ x: Math.round(vRect.x + vRect.width - 8), y: Math.round(vRect.y + vRect.height - 8) })
      .press()
      .move({ x: Math.round(vRect.x + vRect.width - 88), y: Math.round(vRect.y + vRect.height - 68) })
      .release()
      .perform();
    await sleep(SETTLE);
    const panned = await surfaceRect();
    assert.ok(Math.abs(panned.x - before.x) > 20 || Math.abs(panned.y - before.y) > 20, `dragging moved the surface (${before.x},${before.y} -> ${panned.x},${panned.y})`);

    await fit.click();
    await sleep(SETTLE);
    const refit = await surfaceRect();
    const vAfter = await rectOf(viewport);
    assert.ok(
      refit.width <= vAfter.width + RECT_TOLERANCE && Math.abs(refit.width - fitted.width) < 2,
      `Fit returns the canvas to the viewport width (${refit.width} vs ${vAfter.width})`,
    );
    await screenshot('08-after-fit');
    assert.ok((await scaleNow()) > 0);

    // A selection stays visible: click the last card.
    const cards = await view.findWebElements(By.css('.card'));
    // A scripted click: Selenium will not click a card that is scrolled far off the viewport, and it is the page's own handler that selects.
    await driver().executeScript('arguments[0].click()', cards[cards.length - 1]);
    await sleep(SETTLE);
    const selected = await view.findWebElement(By.css('.card.selected'));
    assert.ok(within(await rectOf(selected), await rectOf(viewport)), 'the selected card is fully inside the viewport after selection');
  });

  test('epic list reorder controls: up/down at the ends are disabled, a move is accepted without error, Reset to suggested is wired', async function () {
    // The seed's epics are all one priority, and epic order is derived (priority, created_at, id): a move inside one
    // priority band writes nothing (docs/decisions/product.md, bw-bhmc.6). So this checks the controls and their wiring,
    // not a visible reorder; the write path itself is unit-tested (dispatchActions tests).
    const rows = async () => {
      const rs = await view.findWebElements(By.css('ul.epic-list li.epic-row'));
      return Promise.all(rs.map(async (r) => (await r.findElement(By.css('.id')).getText()).trim()));
    };
    const before = await rows();
    assert.ok(before.length >= 3, `epics: ${before}`);
    const up = await view.findWebElement(By.css(`button[aria-label="Move ${before[0]} up"]`));
    const downLast = await view.findWebElement(By.css(`button[aria-label="Move ${before[before.length - 1]} down"]`));
    assert.strictEqual(await up.isEnabled(), false, 'the first epic cannot move up');
    assert.strictEqual(await downLast.isEnabled(), false, 'the last epic cannot move down');
    const down = await view.findWebElement(By.css(`button[aria-label="Move ${before[0]} down"]`));
    assert.strictEqual(await down.isEnabled(), true);
    await down.click();
    await sleep(SETTLE * 2);
    assert.strictEqual((await rows()).length, before.length, 'the list is intact after a move');
    await screenshot('09-epic-reorder-controls');
    const reset = await view.findWebElement(By.css('.reset-order'));
    await reset.click();
    await sleep(SETTLE);
    assert.deepStrictEqual(await rows(), before, 'Reset to suggested leaves the suggested order');
  });

  test('theme: the codicons render in Light Modern and Dark Modern', async function () {
    await view.switchBack();
    const setTheme = async (name: string) => {
      await new Workbench().executeCommand('Preferences: Color Theme');
      const input = await InputBox.create();
      await input.setText(name);
      await input.confirm();
      await sleep(LONG_SETTLE);
    };
    for (const [file, name] of [
      ['10-light-modern', 'Light Modern'],
      ['11-dark-modern', 'Dark Modern'],
    ]) {
      await setTheme(name);
      view = new WebView();
      await view.switchToFrame(20_000);
      const icon = await driver().wait(until.elementLocated(By.css('.ledger .codicon')), 10_000);
      const family = await icon.getCssValue('font-family');
      assert.ok(family.includes('codicon'), `the ledger icon uses the codicon font in ${name}, got "${family}"`);
      const content = await driver().executeScript<string>('return getComputedStyle(arguments[0], "::before").content;', icon);
      assert.ok(content && content !== 'none' && content !== 'normal', `the codicon glyph is generated in ${name}`);
      await screenshot(file);
      await view.switchBack();
    }
    view = new WebView();
    await view.switchToFrame(20_000);
  });
});
