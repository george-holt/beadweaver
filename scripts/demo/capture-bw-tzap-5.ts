/**
 * bw-tzap.5: the Dependencies view's epics level, with epic boxes twice as wide and one title line shorter,
 * the title on a single ellipsised line. Screenshots the level and records each box's rendered size.
 *
 * Run via: npm run demo:capture-bw-tzap-5
 * Output:  docs/demos/bw-tzap.5/screenshots/01-epics-level.png and box-sizes.json
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { By, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT = path.resolve(__dirname, '../../docs/demos/bw-tzap.5');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('bw-tzap.5: epic boxes at the Dependencies epics level', function () {
  this.timeout(5 * 60_000);
  const driver = () => VSBrowser.instance.driver;

  test('screenshot the epics level and record the box sizes', async function () {
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(6000);
    const view = new WebView();
    await view.switchToFrame(20_000);

    const tab = await driver().wait(until.elementLocated(By.xpath(`.//div[@role='tablist']//button[normalize-space(text())='Dispatch']`)), 20_000);
    await tab.click();
    await sleep(2000);
    try {
      const toggle = await driver().wait(until.elementLocated(By.xpath(`.//div[contains(@class,'views')]//button[normalize-space(text())='Dependencies']`)), 20_000);
      await toggle.click();
    } catch (e) {
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, 'debug.html'), String(await driver().executeScript('return JSON.stringify({ views: [...document.querySelectorAll("[class*=views]")].map((e) => e.outerHTML.slice(0, 400)), buttons: [...document.querySelectorAll("button")].map((b) => b.textContent.trim()).slice(0, 60) })')));
      throw e;
    }
    await sleep(3500);

    const boxes = await view.findWebElements(By.css('.dep-box'));
    assert.ok(boxes.length > 0, 'the epics level draws at least one epic box');
    const sizes = (await driver().executeScript(`
      return [...document.querySelectorAll('.dep-box')].map((b) => {
        const r = b.getBoundingClientRect();
        const t = b.querySelector('.title');
        return { width: Math.round(r.width), height: Math.round(r.height), title: t.textContent, titleTooltip: t.getAttribute('title'), titleLines: Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight)) };
      });
    `)) as { width: number; height: number }[];

    fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
    await sleep(500);
    fs.writeFileSync(path.join(OUT, 'screenshots', '01-epics-level.png'), Buffer.from(await driver().takeScreenshot(), 'base64'));
    fs.writeFileSync(path.join(OUT, 'box-sizes.json'), JSON.stringify(sizes, null, 2));
    await view.switchBack();
  });
});
