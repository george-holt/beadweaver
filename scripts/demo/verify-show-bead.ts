/**
 * Live-window check of Show Bead… landing on the bead's card in the Dispatch graph (bw-twjg), against a real VS Code
 * Extension Development Host over an isolated bw-demo, driven like verify-bead-graph.ts. It checks what no unit test
 * reaches: the page switches from the Beads list to the graph, a graph focused on another epic moves to the bead's epic, the
 * card ends up selected, focused and inside the viewport, Peek stays closed, no record tab opens, and showing the
 * already-selected bead again after panning away scrolls back to it.
 *
 * Run via: npm run demo:verify-show-bead
 * Screenshots: $BW_DEMO_OUT/screenshots/show-bead-*.png (BW_DEMO_OUT is set by run-extest.js).
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { By, EditorView, InputBox, VSBrowser, WebElement, WebView, Workbench } from 'vscode-extension-tester';
import { until } from 'selenium-webdriver';

const SCREENSHOTS_DIR = path.join(process.env.BW_DEMO_OUT ?? path.join(os.tmpdir(), 'bw-show-bead'), 'screenshots');
const SETTLE = 1500;
const LONG_SETTLE = 4000;
const RECT_TOLERANCE = 2;

type Rect = { x: number; y: number; width: number; height: number };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const driver = () => VSBrowser.instance.driver;

async function screenshot(name: string): Promise<void> {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `show-bead-${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
}

/** On-screen box; Selenium's getRect ignores the canvas's CSS transform. */
async function rectOf(el: WebElement): Promise<Rect> {
  return driver().executeScript<Rect>('const b = arguments[0].getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height };', el);
}

/** What of the graph is on screen: the graph box, inside the pane's scroll area, below the frozen graph header (bw-gptn). */
async function visibleRect(): Promise<Rect> {
  return driver().executeScript<Rect>(`
    const v = document.querySelector('.tree-viewport').getBoundingClientRect();
    const s = document.querySelector('.page-scroll').getBoundingClientRect();
    const top = Math.max(v.top, s.top, document.querySelector('.graph-sticky').getBoundingClientRect().bottom);
    const left = Math.max(v.left, s.left), right = Math.min(v.right, s.right), bottom = Math.min(v.bottom, s.bottom);
    return { x: left, y: top, width: right - left, height: bottom - top };`);
}

function within(a: Rect, b: Rect): boolean {
  return a.x >= b.x - RECT_TOLERANCE && a.y >= b.y - RECT_TOLERANCE && a.x + a.width <= b.x + b.width + RECT_TOLERANCE && a.y + a.height <= b.y + b.height + RECT_TOLERANCE;
}

suite('Show Bead… lands on the bead in the Dispatch graph (bw-twjg)', function () {
  this.timeout(240_000);
  let view: WebView;
  /** The epic the graph is focused on first, and a bead in another epic's lane, drawn far down that lane. */
  let focusEpic: string;
  let target: string;
  let targetEpic: string;

  /** Run Show Bead… from the palette and pick `id`; leaves the driver in the Dispatch page's frame. */
  async function showBead(id: string): Promise<void> {
    await view.switchBack();
    await new Workbench().executeCommand('Beadweaver: Show Bead…');
    const input = await InputBox.create();
    await input.setText(id);
    await sleep(SETTLE);
    await input.confirm();
    await sleep(LONG_SETTLE);
    view = new WebView();
    await view.switchToFrame(20_000);
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    view = new WebView();
    await view.switchToFrame(20_000);
    const graphToggle = await driver().wait(until.elementLocated(By.xpath(".//div[@class='views']//button[normalize-space(text())='Graph']")), 30_000);
    await graphToggle.click();
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    await sleep(SETTLE);
    // Each epic lane, with its open cards (by their y inside the lane); pick two epics that both have cards.
    const lanes = await driver().executeScript<Array<{ epic: string | null; cards: string[] }>>(`
      const cards = [...document.querySelectorAll('.card')].map((c) => ({ id: c.dataset.id, top: parseFloat(c.style.top) }));
      return [...document.querySelectorAll('section.lane')].map((s) => {
        const top = parseFloat(s.style.top), h = parseFloat(s.style.height);
        const head = s.querySelector('.lane-head[data-vscode-context]');
        return {
          epic: head ? JSON.parse(head.getAttribute('data-vscode-context')).id : null,
          cards: cards.filter((c) => c.top >= top && c.top < top + h).sort((a, b) => a.top - b.top).map((c) => c.id),
        };
      });`);
    const withCards = lanes.filter((l) => l.epic !== null && l.cards.length > 0);
    assert.ok(withCards.length >= 2, `the demo has two epics with open beads (${JSON.stringify(lanes.map((l) => [l.epic, l.cards.length]))})`);
    focusEpic = withCards[0].epic!;
    const other = withCards[withCards.length - 1];
    target = other.cards[other.cards.length - 1];
    targetEpic = other.epic!;
    console.log(`  focus ${focusEpic}; target ${target} in ${targetEpic}`);
  });

  suiteTeardown(async function () {
    await view?.switchBack();
  });

  test('from the list, focused on another epic: the graph opens on the bead\'s epic with its card selected, in view and focused; no Peek, no record', async function () {
    await (await view.findWebElement(By.css(`button.epic-open[aria-label="Open ${focusEpic} on its own"]`))).click();
    await sleep(SETTLE);
    await (await view.findWebElement(By.xpath(".//div[@class='views']//button[normalize-space(text())='Beads']"))).click();
    await sleep(SETTLE);
    assert.strictEqual((await view.findWebElements(By.css('main.graph'))).length, 0, 'the list is showing before the search');
    await screenshot('01-before-list-focused');

    await showBead(target);
    await screenshot('02-landed');
    assert.strictEqual((await view.findWebElements(By.css('main.graph'))).length, 1, 'the graph is showing');
    const selected = await view.findWebElement(By.css('.card.selected'));
    assert.strictEqual(await selected.getAttribute('data-id'), target, 'the searched bead is the selected card');
    assert.ok(within(await rectOf(selected), await visibleRect()), 'its card is on screen');
    assert.strictEqual(await driver().executeScript<string | undefined>('return document.activeElement && document.activeElement.dataset.id'), target, 'its card has focus');
    assert.strictEqual((await view.findWebElements(By.css('.peek'))).length, 0, 'Peek stays closed');
    const drawn = await driver().executeScript<string[]>(
      "return [...document.querySelectorAll('.lane-head[data-vscode-context]')].map((h) => JSON.parse(h.getAttribute('data-vscode-context')).id)",
    );
    assert.deepStrictEqual(drawn, [targetEpic], `the graph moved from ${focusEpic} to the bead's own epic`);

    await view.switchBack();
    const titles = await new EditorView().getOpenEditorTitles();
    assert.ok(!titles.some((t) => t.startsWith(target)), `no record tab opened (tabs: ${titles.join(' | ')})`);
    view = new WebView();
    await view.switchToFrame(20_000);
  });

  test('zoomed in and scrolled away, showing the already-selected bead again scrolls back to it', async function () {
    const viewport = await view.findWebElement(By.css('.tree-viewport'));
    const card = await view.findWebElement(By.css(`.card[data-id="${target}"]`));
    // The pane scrolls only as far as the graph reaches (bw-gptn), and one epic's lane may fit on screen whole: zoom in
    // at the top-left of what is on screen (Ctrl+wheel) so there is room to leave, then scroll the graph box sideways and
    // the pane up or down, each to the end farther from the card.
    const shown = await visibleRect();
    await driver().executeScript(
      `for (let n = 0; n < 4; n++) arguments[0].dispatchEvent(new WheelEvent('wheel', { deltaY: -400, ctrlKey: true, clientX: arguments[1], clientY: arguments[2], bubbles: true, cancelable: true }));`,
      viewport,
      shown.x + 4,
      shown.y + 4,
    );
    await sleep(SETTLE);
    await driver().executeScript(
      `const vp = arguments[0], card = arguments[1], pane = document.querySelector('.page-scroll');
       const c = card.getBoundingClientRect(), v = vp.getBoundingClientRect(), p = pane.getBoundingClientRect();
       vp.scrollLeft = c.left + c.width / 2 - v.left + vp.scrollLeft < vp.scrollWidth / 2 ? vp.scrollWidth : 0;
       pane.scrollTop = c.top + c.height / 2 - p.top + pane.scrollTop < pane.scrollHeight / 2 ? pane.scrollHeight : 0;`,
      viewport,
      card,
    );
    await sleep(SETTLE);
    assert.ok(!within(await rectOf(card), await visibleRect()), 'zooming in and scrolling away moved the card off screen');
    await screenshot('03-panned-away');

    await showBead(target);
    await screenshot('04-back');
    const again = await view.findWebElement(By.css(`.card[data-id="${target}"]`));
    assert.strictEqual(await again.getAttribute('aria-pressed'), 'true', 'still the selection');
    assert.ok(within(await rectOf(again), await visibleRect()), 'scrolled back on screen');
    assert.strictEqual((await view.findWebElements(By.css('.peek'))).length, 0, 'Peek stays closed');
  });
});
