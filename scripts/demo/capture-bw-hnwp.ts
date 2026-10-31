/**
 * Screenshot evidence for bw-hnwp: the ⋯ "More Actions…" button on a Dispatch graph card opens the SAME native
 * webview/context menu as right-clicking that card. One bead (`demo-eng4`): hover shows the button, a real click on
 * it opens the native menu (a `.monaco-menu` in the outer workbench document), and its labels must equal the
 * right-click menu's.
 *
 * Run via: npm run demo:capture-bw-hnwp
 * Output:  docs/demos/bw-hnwp/screenshots/*.png and menus.json
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { By, Key, VSBrowser, WebElement, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-hnwp');
const SHOTS = path.join(OUT, 'screenshots');
const BEAD = 'demo-eng4';
const SETTLE = 2000;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const driver = () => VSBrowser.instance.driver;

async function shot(name: string): Promise<void> {
  await sleep(600);
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
  console.log(`  Captured: ${name}.png`);
}

suite('The ⋯ More Actions button opens the card\'s native menu (bw-hnwp)', function () {
  this.timeout(5 * 60_000);

  test('hover shows ⋯; clicking it opens the same menu as a right-click', async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(4000);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(4000);
    const webview = new WebView();
    await webview.switchToFrame(20_000);
    await (await driver().wait(until.elementLocated(By.xpath(".//div[@role='tablist']/button[normalize-space(text())='Dispatch']")), 20_000)).click();
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    await sleep(SETTLE);
    const card = async (): Promise<WebElement> => {
      for (const c of await webview.findWebElements(By.css('.card'))) {
        if ((await c.getAttribute('data-id')) === BEAD) return c;
      }
      throw new Error(`no .card with data-id="${BEAD}"`);
    };
    const more = async (): Promise<WebElement> => (await card()).findElement(By.xpath('following-sibling::button[contains(@class,"more-actions")][1]'));
    await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", await card());
    await sleep(500);

    const labels = async (): Promise<string[]> => {
      await driver().wait(until.elementsLocated(By.css('.monaco-menu')), 10_000, 'a native menu opens in the outer workbench document');
      await sleep(500);
      const spans = await driver().findElements(By.css('.monaco-menu .action-label'));
      return (await Promise.all(spans.map((s) => s.getText()))).map((t) => t.trim()).filter((t) => t !== '');
    };

    /** Escape until no native menu is left (a stale one would swallow the next click). */
    const closeMenu = async (): Promise<void> => {
      for (let i = 0; i < 5 && (await driver().findElements(By.css('.monaco-menu'))).length > 0; i++) {
        await driver().actions().sendKeys(Key.ESCAPE).perform();
        await sleep(600);
      }
      // Escape does not always reach a menu opened from a webview: a real click on the editor tab dismisses it.
      if ((await driver().findElements(By.css('.monaco-menu'))).length > 0) {
        await driver().actions().move({ origin: await driver().findElement(By.css('.tabs-container .tab')) }).click().perform();
        await sleep(800);
      }
      assert.strictEqual((await driver().findElements(By.css('.monaco-menu'))).length, 0, 'the menu closed');
    };
    // Select the card first (as sidebarParityMenus.ts does), then Escape the Peek it opens.
    await driver().executeScript('arguments[0].click()', await card());
    await sleep(SETTLE);
    await driver().actions().sendKeys(Key.ESCAPE).perform();
    await sleep(500);
    // The reference: a real right-click on the card.
    await driver().actions().contextClick(await card()).perform();
    await sleep(SETTLE);
    await webview.switchBack();
    const rightClick = await labels();
    await closeMenu();
    await webview.switchToFrame(20_000);

    // Hover: the button appears.
    await driver().actions().move({ origin: await card() }).perform();
    await sleep(800);
    assert.strictEqual(await (await more()).getAttribute('aria-haspopup'), 'menu');
    assert.strictEqual(await (await more()).getAttribute('aria-label'), 'More Actions…');
    await webview.switchBack();
    await shot('01-more-button-on-hover');
    await webview.switchToFrame(20_000);

    // A real click on ⋯ opens the menu, and does not select the card.
    await driver().actions().move({ origin: await more() }).click().perform();
    await sleep(SETTLE);
    await webview.switchBack();
    const fromButton = await labels();
    await shot('02-menu-opened-from-button');
    await driver().actions().sendKeys(Key.ESCAPE).perform();

    fs.writeFileSync(path.join(OUT, 'menus.json'), `${JSON.stringify({ bead: BEAD, rightClick, fromButton, equal: JSON.stringify(rightClick) === JSON.stringify(fromButton) }, null, 2)}\n`);
    assert.ok(fromButton.length > 5, JSON.stringify(fromButton));
    assert.deepStrictEqual(fromButton, rightClick, 'same items, same order');
  });
});
