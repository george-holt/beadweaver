/**
 * Screenshot evidence for bw-byxb: the Dispatch panel's Now tab draws Needs You / Working / Done as the Graph's own
 * cards, and right-clicking a Now card opens the same native webview menu as right-clicking that bead's Graph card.
 *
 * Run via: npm run demo:capture-bw-byxb
 * Output:  docs/demos/bw-byxb/screenshots/*.png and menus.json (the two menus' labels, compared)
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, By, Key, VSBrowser, WebElement, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-byxb');
const SHOTS = path.join(OUT, 'screenshots');
const SETTLE = 2000;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const driver = () => VSBrowser.instance.driver;

async function shot(name: string): Promise<void> {
  await sleep(600);
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
  console.log(`  Captured: ${name}.png`);
}

suite('The Now tab draws Graph cards with the Graph card\'s menu (bw-byxb)', function () {
  this.timeout(5 * 60_000);

  test('Now cards, and a right-click menu equal to the Graph card\'s', async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(4000);
    const control = await new ActivityBar().getViewControl('Beadweaver');
    await control?.openView();
    await sleep(SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Refresh');
    await sleep(4000);
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(4000);
    const webview = new WebView();
    await webview.switchToFrame(20_000);
    const tab = async (name: string): Promise<void> => {
      await (await driver().wait(until.elementLocated(By.xpath(`.//div[@role='tablist']/button[normalize-space(text())='${name}']`)), 20_000)).click();
      await sleep(SETTLE);
    };
    await tab('Now');
    await driver().wait(until.elementLocated(By.css('section.now-col .card')), 20_000);
    const nowCard = async (): Promise<WebElement> => (await driver().findElements(By.css('section.now-col .card')))[0];
    const id = await (await nowCard()).getAttribute('data-id');
    assert.ok(id, 'a Now card with a bead id');
    await driver().executeScript("arguments[0].scrollIntoView({ block: 'center' })", await nowCard());
    await webview.switchBack();
    await shot('01-now-tab-cards');
    await webview.switchToFrame(20_000);

    const labels = async (): Promise<string[]> => {
      await driver().wait(until.elementsLocated(By.css('.monaco-menu')), 10_000, 'a native menu opens in the outer workbench document');
      await sleep(500);
      const spans = await driver().findElements(By.css('.monaco-menu .action-label'));
      return (await Promise.all(spans.map((s) => s.getText()))).map((t) => t.trim()).filter((t) => t !== '');
    };
    const closeMenu = async (): Promise<void> => {
      for (let i = 0; i < 5 && (await driver().findElements(By.css('.monaco-menu'))).length > 0; i++) {
        await driver().actions().sendKeys(Key.ESCAPE).perform();
        await sleep(600);
      }
      if ((await driver().findElements(By.css('.monaco-menu'))).length > 0) {
        await driver().actions().move({ origin: await driver().findElement(By.css('.tabs-container .tab')) }).click().perform();
        await sleep(800);
      }
    };

    // A real right-click on the Now card.
    await driver().actions().contextClick(await nowCard()).perform();
    await sleep(SETTLE);
    await webview.switchBack();
    const fromNow = await labels();
    await shot('02-now-card-right-click-menu');
    await closeMenu();

    // The same bead's card on the Graph.
    await webview.switchToFrame(20_000);
    await tab('Dispatch');
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    let graphCard: WebElement | undefined;
    for (const c of await driver().findElements(By.css('.card'))) {
      if ((await c.getAttribute('data-id')) === id) graphCard = c;
    }
    assert.ok(graphCard, `the Graph has a card for ${id}`);
    await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", graphCard);
    await sleep(500);
    await driver().actions().contextClick(graphCard).perform();
    await sleep(SETTLE);
    await webview.switchBack();
    const fromGraph = await labels();
    await closeMenu();

    fs.writeFileSync(path.join(OUT, 'menus.json'), `${JSON.stringify({ bead: id, fromNow, fromGraph, equal: JSON.stringify(fromNow) === JSON.stringify(fromGraph) }, null, 2)}\n`);
    assert.ok(fromNow.length > 2, JSON.stringify(fromNow));
    assert.deepStrictEqual(fromNow, fromGraph, 'same verbs, same order');
  });
});
